use crate::tokens::{cjk, hash};

pub const DIM: usize = 384;
pub type Float = [f32; DIM];
pub type Quant = [i8; DIM];

pub fn project(vector: &mut Float, term: &str, weight: f32) {
    let key = hash(term);
    let weight = if term.chars().count() == 1 && term.starts_with(cjk) {
        weight * 0.3
    } else {
        weight
    };
    vector[(key % DIM as u64) as usize] += if key >> 63 == 0 { weight } else { -weight };
}

fn quantize(vector: &Float) -> (Quant, f32) {
    let max = vector.iter().fold(0.0_f32, |m, x| m.max(x.abs()));
    let mut q = [0; DIM];
    let mut squared = 0i32;
    if max > 0.0 {
        for (dest, v) in q.iter_mut().zip(vector) {
            *dest = (v / max * 127.0).round() as i8;
            squared += i32::from(*dest).pow(2);
        }
    }
    (q, 1.0 / (squared.max(1) as f32).sqrt())
}

fn dot(left: &Quant, right: &Quant) -> i32 {
    let mut sum = 0;
    for (x, y) in left.iter().zip(right) {
        sum += i32::from(*x) * i32::from(*y);
    }
    sum
}

#[derive(Default)]
pub struct Vectors {
    rows: Vec<Quant>,
    inverse: Vec<f32>,
    external: Vec<bool>,
}

impl Vectors {
    pub fn push(&mut self, input: &Float, external: bool) {
        let (q, inverse) = quantize(input);
        self.rows.push(q);
        self.inverse.push(inverse);
        self.external.push(external);
    }

    // Sparse hash queries skip zero coordinates. Dense embeddings use the same
    // contiguous rows without ever expanding the corpus back into floats.
    pub fn scan(&self, input: &Float, external: bool, mut emit: impl FnMut(usize, f32)) {
        let (q, inv) = quantize(input);
        let nonzero: Vec<_> = q
            .iter()
            .copied()
            .enumerate()
            .filter(|(_, x)| *x != 0)
            .collect();
        if nonzero.is_empty() {
            return;
        }
        for (i, row) in self.rows.iter().enumerate() {
            if self.external[i] != external {
                continue;
            }
            let sum = if nonzero.len() < DIM / 3 {
                nonzero
                    .iter()
                    .map(|&(j, x)| i32::from(x) * i32::from(row[j]))
                    .sum()
            } else {
                dot(&q, row)
            };
            emit(i, (sum as f32 * self.inverse[i] * inv).clamp(-1.0, 1.0));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn supports_dense_signed_embeddings_and_separates_spaces() {
        let mut index = Vectors::default();
        index.push(&[0.2; DIM], true);
        index.push(&[-0.5; DIM], true);
        index.push(&[1.0; DIM], false);
        let mut scores = Vec::new();
        index.scan(&[0.1; DIM], true, |_, v| scores.push(v));
        assert_eq!(scores.len(), 2);
        assert!(scores[0] > 0.999 && scores[1] < -0.999);
        assert_eq!(std::mem::size_of::<Quant>(), 384);
    }

    #[test]
    fn sparse_cosine_is_scale_invariant() {
        let mut query = [0.0; DIM];
        project(&mut query, "开发", 1.5);
        let mut index = Vectors::default();
        index.push(&query.map(|x| 2.0 * x), false);
        index.push(&[0.0; DIM], false);
        let mut scores = vec![];
        index.scan(&query, false, |_, s| scores.push(s));
        assert!(scores[0] > 0.999);
        assert_eq!(scores[1], 0.0);
    }
}
