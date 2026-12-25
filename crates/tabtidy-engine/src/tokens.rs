// Offsets are UTF-16 code units, matching JS String.slice even after emoji.
pub fn cjk(c: char) -> bool {
    matches!(c as u32, 0x3400..=0x9fff | 0xf900..=0xfaff | 0x20000..=0x323af |
        0x3040..=0x30ff | 0xac00..=0xd7af)
}

pub fn visit<'a>(text: &'a str, mut emit: impl FnMut(&'a str, u32)) {
    let mut word = None;
    let mut previous = None;
    let mut pos = 0;
    for (byte, c) in text.char_indices() {
        let ideograph = cjk(c);
        if !ideograph
            && (c.is_alphanumeric() || c == '_' || ((c == '+' || c == '#') && word.is_some()))
        {
            word.get_or_insert((byte, pos));
        } else if let Some((start, offset)) = word.take() {
            emit(&text[start..byte], offset);
        }
        if ideograph {
            let end = byte + c.len_utf8();
            if let Some((start, offset)) = previous {
                emit(&text[start..end], offset);
            }
            emit(&text[byte..end], pos);
            previous = Some((byte, pos));
        } else {
            previous = None;
        }
        pos += c.len_utf16() as u32;
    }
    if let Some((start, offset)) = word {
        emit(&text[start..], offset);
    }
}

pub fn hash(term: &str) -> u64 {
    let mut value = 0xcbf29ce484222325_u64;
    for &b in term.as_bytes() {
        value = (value ^ u64::from(b)).wrapping_mul(0x100000001b3);
    }
    // Mix the high and low bits before projecting short tokens.
    value ^= value >> 33;
    value = value.wrapping_mul(0xff51afd7ed558ccd);
    value ^= value >> 33;
    value = value.wrapping_mul(0xc4ceb9fe1a85ec53);
    value ^ (value >> 33)
}

pub fn fuzzy(title: &str, term: &str) -> bool {
    let mut rest = title;
    for (index, c) in term.chars().enumerate() {
        let Some(offset) = rest.find(c) else {
            return false;
        };
        if index != 0 && offset > 3 {
            return false;
        }
        rest = &rest[offset + c.len_utf8()..];
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn mixed_offsets() {
        let mut got = vec![];
        visit("📖Rust 中文书", |t, p| got.push((t, p)));
        assert_eq!(
            got,
            [
                ("Rust", 2),
                ("中", 7),
                ("中文", 7),
                ("文", 8),
                ("文书", 8),
                ("书", 9)
            ]
        );
    }
}
