use crate::fingerprint::Fingerprint;
use crate::tokens::{cjk, fuzzy, visit};
use crate::vector::{project, Float, Vectors, DIM};
use std::collections::BTreeMap;

// title, tags, intent, summary, excerpts, body, URL, folder, note
const WEIGHTS: [f32; 9] = [9., 7., 8., 5., 10., 4., 3., 3., 4.];
const FIELDS: usize = WEIGHTS.len();

#[derive(Default)]
struct Postings {
    last: u32,
    docs: u32,
    data: Vec<u8>,
}

fn write(mut v: u32, data: &mut Vec<u8>) {
    while v >= 128 {
        data.push(v as u8 | 0x80);
        v >>= 7;
    }
    data.push(v as u8);
}

fn read(data: &[u8], cursor: &mut usize) -> u32 {
    let mut value = 0;
    let mut shift = 0;
    loop {
        let b = data[*cursor];
        *cursor += 1;
        value |= u32::from(b & 127) << shift;
        if b < 128 {
            return value;
        }
        shift += 7;
    }
}

impl Postings {
    fn append(&mut self, row: u32, field: u32, tf: u32, offset: u32) {
        if self.docs == 0 || row != self.last {
            self.docs += 1;
        }
        write(row - self.last, &mut self.data);
        write(((tf - 1) << 4) | field, &mut self.data);
        write(offset, &mut self.data);
        self.last = row;
    }
}

#[derive(Default)]
struct Doc {
    title: String,
    lengths: [u32; FIELDS],
}

#[derive(Default)]
pub struct Index {
    dict: BTreeMap<String, Postings>,
    docs: Vec<Doc>,
    lengths: [u64; FIELDS],
    populated: [u32; FIELDS],
    vectors: Vectors,
    pub hashes: Vec<u64>,
}

#[derive(Default, Clone, Copy)]
pub struct Hit {
    pub row: u32,
    pub score: f32,
    pub bm25: f32,
    pub cosine: f32,
    pub field: u32,
    pub offset: u32,
    pub length: u32,
    best: f32,
    matched: u64,
    vector_scanned: bool,
}

#[derive(Clone, Copy, PartialEq, Eq)]
#[repr(u32)]
pub enum Mode {
    Hybrid,
    Lexical,
    Vector,
}

fn rank(values: &mut [(usize, f32)], take: usize) {
    let cmp = |a: &(usize, f32), b: &(usize, f32)| b.1.total_cmp(&a.1).then(a.0.cmp(&b.0));
    if values.len() > take {
        values.select_nth_unstable_by(take, cmp);
    }
    let count = take.min(values.len());
    values[..count].sort_unstable_by(cmp);
}

impl Index {
    pub fn add(&mut self, fields: [&str; FIELDS], embedding: Option<&Float>) {
        let row = self.docs.len() as u32;
        let mut doc = Doc {
            title: fields[0].to_lowercase(),
            ..Doc::default()
        };
        let mut projection = [0.0; DIM];
        let mut fp = Fingerprint::default();
        for (field, source) in fields.into_iter().enumerate() {
            let mut frequencies = BTreeMap::<String, (u32, u32)>::new();
            visit(source, |term, pos| {
                if term.len() > 256 {
                    return;
                }
                let key = term.to_lowercase();
                frequencies.entry(key).or_insert((0, pos)).0 += 1;
                doc.lengths[field] += 1;
            });
            self.lengths[field] += u64::from(doc.lengths[field]);
            self.populated[field] += u32::from(doc.lengths[field] > 0);
            for (term, (tf, offset)) in frequencies {
                if embedding.is_none() {
                    // Avoid drowning title and intent terms in boilerplate.
                    let length = (doc.lengths[field] as f32 / 16.).max(1.).sqrt();
                    project(
                        &mut projection,
                        &term,
                        WEIGHTS[field] * (tf.min(4) as f32).sqrt() / length,
                    );
                }
                if field == 0 || field == 5 {
                    fp.add(&term, (tf as i32) * if field == 0 { 3 } else { 1 });
                }
                self.dict
                    .entry(term)
                    .or_default()
                    .append(row, field as u32, tf, offset);
            }
        }
        self.vectors
            .push(embedding.unwrap_or(&projection), embedding.is_some());
        self.hashes.push(fp.finish());
        self.docs.push(doc);
    }

    fn accumulate(&self, list: &Postings, weight: f32, length: u32, bit: u64, matches: &mut [Hit]) {
        let n = self.docs.len() as f32;
        let idf = ((n + 1.) / (list.docs as f32 + 0.5)).ln() * weight;
        // Missing snapshots should not drive the average article length to
        // zero. Each field has its own non-empty population.
        let normalization: [f32; FIELDS] = std::array::from_fn(|field| {
            0.75 * self.populated[field] as f32 / (self.lengths[field].max(1) as f32)
        });
        let mut cursor = 0;
        let mut row = 0;
        while cursor < list.data.len() {
            row += read(&list.data, &mut cursor) as usize;
            let packed = read(&list.data, &mut cursor);
            let offset = read(&list.data, &mut cursor);
            let f = (packed & 15) as usize;
            let tf = (1 + (packed >> 4)) as f32;
            let length_factor = 0.25 + normalization[f] * self.docs[row].lengths[f] as f32;
            let score = idf * WEIGHTS[f] * tf * 2.2 / (tf + 1.2 * length_factor);
            let hit = &mut matches[row];
            hit.bm25 += score;
            hit.matched |= bit;
            if score > hit.best {
                hit.best = score;
                hit.field = f as u32;
                hit.offset = offset;
                hit.length = length;
            }
        }
    }

    pub fn search(
        &self,
        query: &str,
        limit: usize,
        mode: Mode,
        embedding: Option<&Float>,
        mask: &[u8],
    ) -> Vec<Hit> {
        if limit == 0 || self.docs.is_empty() {
            return vec![];
        }
        let mut matches = vec![Hit::default(); self.docs.len()];
        let lower = query.trim().to_lowercase();
        let mut projection = [0.0; DIM];
        let mut terms = BTreeMap::new();
        visit(&lower, |s, _| {
            if terms.len() < 64 && s.len() <= 256 {
                terms.insert(s, s.encode_utf16().count() as u32);
            }
        });
        if terms.is_empty() && embedding.is_none() {
            return vec![];
        }
        for (position, (&term, &length)) in terms.iter().enumerate() {
            let bit = 1u64 << position;
            project(&mut projection, term, 1.);
            if mode == Mode::Vector {
                continue;
            }
            let ideograph = term.starts_with(cjk);
            // Keep single-character searches, but don't let one shared glyph
            // outrank a matching phrase in a long article.
            if ideograph
                && term.chars().count() == 1
                && terms
                    .keys()
                    .any(|pair| pair.len() > term.len() && pair.contains(term))
            {
                continue;
            }
            if let Some(list) = self.dict.get(term) {
                self.accumulate(list, 1.0, length, bit, &mut matches);
            }
            if !ideograph && length >= 2 && term.chars().any(char::is_alphabetic) {
                for (word, list) in self.dict.range(term.to_string()..).take(96) {
                    if !word.starts_with(term) {
                        break;
                    }
                    if word != term && !terms.contains_key(word.as_str()) {
                        self.accumulate(list, 0.35, length, bit, &mut matches);
                    }
                }
            }
        }
        if mode != Mode::Vector
            && (3..=30).contains(&lower.len())
            && lower.is_ascii()
            && !lower.contains(char::is_whitespace)
            && !matches
                .iter()
                .enumerate()
                .any(|(i, m)| m.bm25 > 0. && (mask.is_empty() || mask.get(i) == Some(&1)))
        {
            for (doc, hit) in self.docs.iter().zip(&mut matches) {
                if fuzzy(&doc.title, &lower) {
                    hit.bm25 = 0.01;
                }
            }
        }
        if mode != Mode::Lexical {
            self.vectors.scan(
                embedding.unwrap_or(&projection),
                embedding.is_some(),
                |i, score| {
                    matches[i].cosine = score;
                    matches[i].vector_scanned = true;
                },
            );
        }
        let mut lexical = Vec::new();
        let mut vector = Vec::new();
        let mut coverage = 0;
        for (i, hit) in matches.iter_mut().enumerate() {
            if !mask.is_empty() && mask.get(i) != Some(&1) {
                continue;
            }
            hit.row = i as u32;
            if hit.bm25 > 0. {
                if self.docs[i].title == lower {
                    hit.bm25 *= 2.;
                    // An exact title takes precedence over partial matches
                    // when deciding who receives a hash-projection vote.
                    hit.matched = u64::MAX;
                    hit.field = 0;
                    hit.offset = 0;
                    hit.length = lower.encode_utf16().count() as u32;
                }
                coverage = coverage.max(hit.matched.count_ones());
                lexical.push((i, hit.bm25));
            }
            // A hash collision alone must not introduce an unrelated result.
            if (mode == Mode::Vector && hit.vector_scanned)
                || (hit.cosine > 0. && (hit.bm25 > 0. || embedding.is_some()))
            {
                vector.push((i, hit.cosine));
            }
        }
        // A second vote from a lossy hash projection is only useful among
        // documents covering the most distinct query terms. Real embeddings
        // can retrieve a document without any lexical overlap.
        if mode == Mode::Hybrid && embedding.is_none() {
            vector.retain(|(i, _)| matches[*i].matched.count_ones() == coverage);
        }
        let depth = limit.saturating_mul(4).max(100);
        let mut candidates = Vec::new();
        for list in [&mut lexical, &mut vector] {
            rank(list, depth);
            for (pos, &(row, value)) in list.iter().take(depth).enumerate() {
                let hit = &mut matches[row];
                if hit.score == 0. {
                    candidates.push(row);
                }
                hit.score += if mode == Mode::Hybrid {
                    1. / (61 + pos) as f32
                } else {
                    value
                };
            }
        }
        let mut fused: Vec<_> = candidates
            .into_iter()
            .map(|i| (i, matches[i].score))
            .collect();
        rank(&mut fused, limit);
        fused
            .into_iter()
            .take(limit)
            .map(|(i, _)| matches[i])
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compressed_deltas_preserve_large_values() {
        let values = [0, 1, 127, 128, 16383, 16384, u32::MAX];
        let mut bytes = vec![];
        for n in values {
            write(n, &mut bytes);
        }
        let mut pos = 0;
        for n in values {
            assert_eq!(read(&bytes, &mut pos), n);
        }
        assert_eq!(pos, bytes.len());
    }

    #[test]
    fn weighted_offsets_prefix_and_filter() {
        let mut index = Index::default();
        index.add(["首页", "", "", "", "", "📖 中文 Rust", "", "", ""], None);
        index.add(["Rust 手册", "", "", "", "", "", "", "", ""], None);
        assert_eq!(index.search("Rus", 1, Mode::Hybrid, None, &[])[0].row, 1);
        let hit = index.search("Rust", 1, Mode::Lexical, None, &[1, 0])[0];
        assert_eq!((hit.field, hit.offset, hit.length), (5, 6, 4));
        assert!(index
            .search("unrelated", 10, Mode::Hybrid, None, &[])
            .is_empty());
        assert_eq!(
            index.search("中文", 1, Mode::Hybrid, None, &[])[0].offset,
            3
        );
    }
}
