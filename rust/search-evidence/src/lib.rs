#[cfg(any(test, target_arch = "wasm32"))]
mod cache;
#[cfg(any(test, target_arch = "wasm32"))]
mod intent;
#[cfg(any(test, target_arch = "wasm32"))]
mod query;
#[cfg(any(test, target_arch = "wasm32"))]
mod search;

// The caller normalizes case and whitespace and removes Markdown block markers.
// Compare UTF-8 byte slices without allocating or depending on a tokenizer.
pub(crate) fn defines(query: &[u8], line: &[u8]) -> bool {
    let Some(term) = query.strip_suffix(" 정의".as_bytes()) else {
        return false;
    };
    let term = term.strip_suffix("의".as_bytes()).unwrap_or(term);
    if term.is_empty() {
        return false;
    }
    let Some(rest) = line.strip_prefix(term) else {
        return false;
    };
    let Some(body) = ["은 ", "는 ", "이란 ", "란 "]
        .iter()
        .find_map(|p| rest.strip_prefix(p.as_bytes()))
    else {
        return false;
    };
    let body = body.strip_suffix(b".").unwrap_or(body);
    [
        "이다",
        "을 뜻한다",
        "를 뜻한다",
        "을 말한다",
        "를 말한다",
        "로 정의한다",
    ]
    .iter()
    .any(|ending| body.len() > ending.len() && body.ends_with(ending.as_bytes()))
}

#[cfg(target_arch = "wasm32")]
mod wasm {
    use super::search;
    use core::ptr::addr_of_mut;
    use std::cell::RefCell;

    const CAPACITY: usize = 8192;
    static mut INPUT: [u8; CAPACITY] = [0; CAPACITY];

    // The host owns one synchronous instance. It copies input before running a
    // kernel and consumes the output before the next call can resize a vector.
    thread_local! {
        static SCRATCH: RefCell<(Vec<u8>,Vec<u32>)> = const {RefCell::new((Vec::new(),Vec::new()))};
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn reserve(len: usize) -> *mut u8 {
        if len > 64 * 1024 * 1024 {
            return core::ptr::null_mut();
        }
        SCRATCH.with_borrow_mut(|(input, _)| {
            if input.len() < len {
                input.resize(len, 0);
            }
            input.as_mut_ptr()
        })
    }

    fn run(len: usize, f: impl FnOnce(&str, &mut Vec<u32>)) -> usize {
        SCRATCH.with_borrow_mut(|(input, out)| {
            out.clear();
            if let Some(text) = input
                .get(..len)
                .and_then(|bytes| std::str::from_utf8(bytes).ok())
            {
                f(text, out);
            }
            out.len()
        })
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn output() -> *const u32 {
        SCRATCH.with_borrow(|(_, out)| out.as_ptr())
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn document_intent(len: usize) -> usize {
        run(len, |text, out| {
            out.extend(super::intent::document(text).chars().map(u32::from))
        })
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn conditions(len: usize) -> usize {
        run(len, |text, out| {
            out.extend(super::intent::conditions(text).chars().map(u32::from))
        })
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn cache_valid(format: u32, checked: f64, now: f64, verified: bool) -> bool {
        super::cache::disk_valid(format, checked, now, verified)
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn resident_valid(checked: f64, now: f64, max_age: f64, invalid: bool) -> bool {
        super::cache::resident_valid(checked, now, max_age, invalid)
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn cache_layout(len: usize, project: bool, previous: u32) -> usize {
        run(len, |paths, out| {
            super::cache::layout(paths, project, previous, out)
        })
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn cache_change(len: usize, rename: bool, scope: u32, pending: usize) -> usize {
        run(len, |path, out| {
            out.push(super::cache::change(path, rename, scope, pending))
        })
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn cache_plan(len: usize, old: usize, shared: bool) -> usize {
        run(len, |text, out| {
            if let Some(plan) = super::cache::plan(text, old, shared) {
                out.extend(plan);
            }
        })
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn index_keys(len: usize) -> usize {
        run(len, search::index)
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn score(
        len: usize,
        tags: usize,
        headings: usize,
        phrase: bool,
        linked: bool,
    ) -> usize {
        run(len, |text, out| {
            search::score(text, tags, headings, phrase, linked, out)
        })
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn frequencies(len: usize) -> usize {
        run(len, search::frequencies)
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn bm_term(idf: f64, n: f64, length: f64, avg: f64) -> f64 {
        search::bm_term(idf, n, length, avg)
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn compare(
        a: f64,
        b: f64,
        c: f64,
        d: f64,
        e: f64,
        f: f64,
        g: f64,
        h: f64,
    ) -> i32 {
        search::compare([a, b, c, d], [e, f, g, h])
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn nominal(len: usize) -> usize {
        run(len, |word, out| out.push(super::query::nominal(word)))
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn purpose(len: usize) -> usize {
        run(len, |q, out| {
            out.extend(super::query::purpose(q).chars().map(u32::from))
        })
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn expand(len: usize) -> usize {
        run(len, |q, out| {
            out.extend(super::query::expand(q).chars().map(u32::from))
        })
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn reformulate(len: usize) -> usize {
        run(len, |q, out| {
            out.extend(search::reformulate(q).chars().map(u32::from))
        })
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn input() -> *mut u8 {
        addr_of_mut!(INPUT).cast()
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn capacity() -> usize {
        CAPACITY
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn defines(query_len: usize, total: usize) -> bool {
        if query_len > total || total > CAPACITY {
            return false;
        }
        // SAFETY: synchronous, single-threaded instance with no imports. The host
        // finishes writing before this call. Both slices stay inside INPUT.
        let bytes = unsafe { core::slice::from_raw_parts(input(), total) };
        let (query, line) = bytes.split_at(query_len);
        super::defines(query, line)
    }
}

#[cfg(test)]
mod tests {
    use super::defines;

    #[test]
    fn matches_the_whole_subject() {
        let matches = |q: &str, line: &str| defines(q.as_bytes(), line.as_bytes());
        assert!(matches("기억의 정의", "기억은 현재에 활용하는 지식이다."));
        assert!(matches(
            "공유 범위 정의",
            "공유 범위란 공개할 대상을 뜻한다."
        ));
        assert!(!matches("기억의 정의", "기억력은 별개의 개념이다."));
        assert!(!matches("기억의 정의", "확정 범위는 위 정의 한 문장임"));
        assert!(!matches(
            "기억의 정의 변경",
            "기억은 현재에 활용하는 지식이다."
        ));
        assert!(!matches("의 정의", "은 예시이다."));
    }
}
