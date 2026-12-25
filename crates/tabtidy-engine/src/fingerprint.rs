use crate::tokens::{hash, visit};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Default)]
pub struct Fingerprint(BTreeMap<u64, i32>);

impl Fingerprint {
    pub fn add(&mut self, term: &str, weight: i32) {
        let n = self.0.entry(hash(term)).or_default();
        *n = (*n + weight).min(12);
    }

    pub fn finish(&self) -> u64 {
        let mut votes = [0; 64];
        for (&key, &weight) in &self.0 {
            for (i, vote) in votes.iter_mut().enumerate() {
                *vote += if key & (1 << i) != 0 { weight } else { -weight };
            }
        }
        let mut result = 0;
        for (i, vote) in votes.into_iter().enumerate() {
            if vote > 0 {
                result |= 1 << i;
            }
        }
        result
    }
}

pub fn simhash(title: &str, text: &str) -> u64 {
    let mut fp = Fingerprint::default();
    visit(&title.to_lowercase(), |t, _| fp.add(t, 3));
    visit(&text.to_lowercase(), |t, _| fp.add(t, 1));
    fp.finish()
}

pub fn distance(a: u64, b: u64) -> u32 {
    (a ^ b).count_ones()
}

// Find connected components for radius <= 3. By the pigeonhole principle,
// two matching fingerprints must share at least one of four disjoint bands.
pub fn clusters(hashes: &[u64], radius: u32) -> Vec<u32> {
    fn root(ids: &mut [u32], mut i: u32) -> u32 {
        while ids[i as usize] != i {
            let next = ids[i as usize];
            ids[i as usize] = ids[next as usize];
            i = next;
        }
        i
    }
    let mut ids: Vec<_> = (0..hashes.len() as u32).collect();
    let mut bands = BTreeMap::<(u8, u16), Vec<u32>>::new();
    for (i, &value) in hashes.iter().enumerate() {
        if value == 0 {
            continue;
        }
        for band in 0..4 {
            let bucket = bands
                .entry((band, (value >> (band * 16)) as u16))
                .or_default();
            let mut identical = false;
            for &other in bucket.iter() {
                let diff = distance(value, hashes[other as usize]);
                if diff <= radius.min(3) {
                    let a = root(&mut ids, i as u32);
                    let b = root(&mut ids, other);
                    ids[a.max(b) as usize] = a.min(b);
                }
                if diff == 0 {
                    identical = true;
                    break;
                }
            }
            if !identical {
                bucket.push(i as u32);
            }
        }
    }
    for i in 0..ids.len() {
        ids[i] = root(&mut ids, i as u32);
    }
    ids
}

fn terms(title: &str) -> BTreeSet<u64> {
    let mut result = BTreeSet::new();
    visit(title, |term, _| {
        result.insert(hash(term));
    });
    result
}

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
#[repr(u32)]
pub enum Reason {
    None,
    Sale,
    Parking,
    Gambling,
    Gone,
    Unrelated,
}

pub struct Drift {
    pub distance: u32,
    pub overlap: f32,
    pub reason: Reason,
}

pub fn drift_score(
    saved: u64,
    current: u64,
    saved_title: &str,
    current_title: &str,
    current_text: &str,
) -> Drift {
    let distance = distance(saved, current);
    let old = saved_title.trim().to_lowercase();
    let title = current_title.trim().to_lowercase();
    let original = terms(&old);
    let fresh = terms(&title);
    let overlap = original.intersection(&fresh).count() as f32
        / original.len().min(fresh.len()).max(1) as f32;
    let body = current_text.trim().to_lowercase();
    let lead = body.chars().take(600).collect::<String>();
    let has = |s: &str, patterns: &[&str]| patterns.iter().any(|p| s.contains(p));
    let gate = has(
        &title,
        &[
            "sign in",
            "log in",
            "login",
            "登录",
            "access denied",
            "just a moment",
            "captcha",
            "安全验证",
            "人机验证",
            "verify you are human",
            "暂时无法访问",
            "maintenance",
            "维护中",
        ],
    );
    let changed = !original.is_empty() && !fresh.is_empty() && overlap < 0.35;
    let mut reason = Reason::None;
    let indicators: &[(Reason, &[&str])] = &[
        (
            Reason::Sale,
            &[
                "domain is for sale",
                "domain for sale",
                "buy this domain",
                "domain may be for sale",
                "域名出售",
                "域名正在出售",
                "域名转让",
                "购买此域名",
            ],
        ),
        (
            Reason::Parking,
            &[
                "domain parking",
                "domain parked",
                "domain is parked",
                "parked domain",
                "sedoparking",
                "domain has expired",
                "域名停放",
                "域名已过期",
                "域名到期",
                "域名已停用",
            ],
        ),
        (
            Reason::Gambling,
            &[
                "在线博彩",
                "博彩平台",
                "真人娱乐",
                "澳门赌场",
                "现金网",
                "体育博彩",
                "线上赌场",
                "在线赌场",
                "online casino",
                "sports betting",
                "casino bonus",
                "bet now",
            ],
        ),
        (
            Reason::Gone,
            &[
                "404 not found",
                "page not found",
                "this site is no longer available",
                "页面不存在",
                "网页不存在",
                "页面已删除",
                "网站已关闭",
                "该页面已失效",
            ],
        ),
    ];
    if !gate && (saved == 0 || distance >= 12) {
        for &(kind, patterns) in indicators {
            if !has(&old, patterns)
                && ((has(&title, patterns) && (changed || original.is_empty() || distance >= 24))
                    || (has(&lead, patterns)
                        && (kind != Reason::Gone || patterns.iter().any(|p| lead.starts_with(p)))
                        && (changed || fresh.is_empty())
                        && (saved == 0 || distance >= 18)))
            {
                reason = kind;
                break;
            }
        }
        if reason == Reason::None
            && saved != 0
            && current != 0
            && distance >= 34
            && changed
            && overlap < 0.1
            && body.chars().take(240).count() >= 240
        {
            reason = Reason::Unrelated;
        }
    }
    Drift {
        distance,
        overlap,
        reason,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn hamming_and_repeated_text() {
        assert_eq!(distance(0, u64::MAX), 64);
        assert_eq!(simhash("Rust", "UTF8, 编码"), simhash("RUST", "utf8 编码"));
        assert_ne!(simhash("笔记", "开发文档"), simhash("出售", "域名停放"));
    }

    #[test]
    fn transitive_near_duplicates() {
        let hashes = [0xffff, 0xfff8, 0xffc0, 0xff000000, 0, 0];
        assert_eq!(clusters(&hashes, 3), [0, 0, 0, 3, 4, 5]);
        assert_eq!(clusters(&[1, 1, 2], 0), [0, 0, 2]);
    }

    #[test]
    fn title_and_access_gates_protect_legitimate_pages() {
        assert_eq!(
            drift_score(1, !1, "Rust 入门", "域名出售", "竞价").reason,
            Reason::Sale
        );
        assert_eq!(
            drift_score(1, !1, "Rust 入门", "Sign in", "Buy this domain").reason,
            Reason::None
        );
        assert_eq!(
            drift_score(
                1,
                !1,
                "Domain parking explained",
                "Domain parking explained",
                "buy this domain"
            )
            .reason,
            Reason::None
        );
        assert_eq!(
            drift_score(1, 1, "Home", "Online casino", "bet now").reason,
            Reason::None
        );
        assert_eq!(
            drift_score(
                1,
                !1,
                "Old",
                "A guide",
                "Learn about 404 not found responses"
            )
            .reason,
            Reason::None
        );
    }
}
