//! The wasm instance owns every buffer. The host borrows offsets only until
//! the next call. No foreign allocation, raw-pointer dereference or JS import.
#![deny(unsafe_op_in_unsafe_fn)]
pub mod fingerprint;
pub mod index;
mod tokens;
pub mod vector;

#[cfg(target_arch = "wasm32")]
mod abi {
    use crate::fingerprint;
    use crate::index::{Index, Mode};
    use crate::vector::{Float, DIM};
    use std::cell::RefCell;

    struct Runtime {
        index: Index,
        input: Vec<u8>,
        mask: Vec<u8>,
        vector: Float,
        output: Vec<u32>,
    }

    thread_local! {
        static ENGINE: RefCell<Runtime> = RefCell::new(Runtime {
            index: Index::default(), input: vec![], mask: vec![],
            vector: [0.; DIM], output: vec![],
        });
    }

    fn run<T>(action: impl FnOnce(&mut Runtime) -> T) -> T {
        ENGINE.with(|engine| action(&mut engine.borrow_mut()))
    }

    impl Runtime {
        fn parts<const N: usize>(&self) -> [&str; N] {
            let mut parts = std::str::from_utf8(&self.input)
                .unwrap_or_default()
                .split('\0');
            std::array::from_fn(|_| parts.next().unwrap_or_default())
        }
    }

    #[no_mangle]
    pub extern "C" fn reset() {
        run(|s| {
            s.index = Index::default();
            s.mask.clear();
            s.output.clear();
        });
    }

    #[no_mangle]
    pub extern "C" fn input(size: usize) -> *mut u8 {
        run(|s| {
            s.input.resize(size, 0);
            s.input.as_mut_ptr()
        })
    }

    #[no_mangle]
    pub extern "C" fn mask(size: usize) -> *mut u8 {
        run(|s| {
            s.mask.resize(size, 0);
            s.mask.as_mut_ptr()
        })
    }

    #[no_mangle]
    pub extern "C" fn vector() -> *mut f32 {
        run(|s| s.vector.as_mut_ptr())
    }

    #[no_mangle]
    pub extern "C" fn add(external: bool) {
        run(|s| {
            let mut parts = std::str::from_utf8(&s.input)
                .unwrap_or_default()
                .split('\0');
            let fields = std::array::from_fn(|_| parts.next().unwrap_or_default());
            s.index.add(fields, external.then_some(&s.vector));
        });
    }

    #[no_mangle]
    pub extern "C" fn search(limit: usize, mode: u32, external: bool) -> usize {
        run(|s| {
            let [query] = s.parts();
            let mode = match mode {
                1 => Mode::Lexical,
                2 => Mode::Vector,
                _ => Mode::Hybrid,
            };
            let hits = s
                .index
                .search(query, limit, mode, external.then_some(&s.vector), &s.mask);
            s.output.clear();
            for h in &hits {
                s.output.extend([
                    h.row,
                    h.field,
                    h.offset,
                    h.length,
                    h.score.to_bits(),
                    h.bm25.to_bits(),
                    h.cosine.to_bits(),
                ]);
            }
            hits.len()
        })
    }

    #[no_mangle]
    pub extern "C" fn output() -> *const u32 {
        run(|s| s.output.as_ptr())
    }

    #[no_mangle]
    pub extern "C" fn clusters(radius: u32) -> *const u32 {
        run(|s| {
            s.output = fingerprint::clusters(&s.index.hashes, radius);
            s.output.as_ptr()
        })
    }

    #[no_mangle]
    pub extern "C" fn simhash() -> u64 {
        run(|s| {
            let [title, text] = s.parts();
            fingerprint::simhash(title, text)
        })
    }

    #[no_mangle]
    pub extern "C" fn hamming(a: u64, b: u64) -> u32 {
        fingerprint::distance(a, b)
    }

    #[no_mangle]
    pub extern "C" fn drift_score(saved: u64, current: u64) -> *const u32 {
        run(|s| {
            let [old, title, body] = s.parts();
            let d = fingerprint::drift_score(saved, current, old, title, body);
            s.output.clear();
            s.output
                .extend([d.distance, d.overlap.to_bits(), d.reason as u32]);
            s.output.as_ptr()
        })
    }
}
