// Input fields have already been NFC-normalized and folded in the host.
// Newlines separate fields and never contribute to a two-character key.
use std::collections::HashSet;

pub fn index(parts: &str, out: &mut Vec<u32>) {
    let mut seen = HashSet::new();
    for part in parts.split('\n') {
        let mut chars = part.chars();
        let Some(mut prev) = chars.next() else {
            continue;
        };
        for ch in chars {
            if seen.insert((prev, ch)) {
                out.extend([prev as u32, ch as u32]);
            }
            prev = ch;
        }
    }
}

fn numbered(body: &str, query: &str) -> bool {
    body.find(&format!("번 {query}")).is_some_and(|i| {
        i > 0
            && body.as_bytes()[i - 1].is_ascii_digit()
            && ["문항", "오답", "정답률"].iter().any(|s| body.contains(s))
    })
}

// The first two rows are the original query and its distinct search terms.
// Return tier, points, listing and the matching field IDs in first-match order.
pub fn score(
    input: &str,
    tags: usize,
    headings: usize,
    phrase: bool,
    linked: bool,
    out: &mut Vec<u32>,
) {
    let Some((query, rest)) = input.split_once('\n') else {
        return;
    };
    let Some((words, fields)) = rest.split_once('\n') else {
        return;
    };
    let fields: Vec<_> = fields.split('\n').collect();
    if fields.len() != tags.saturating_add(headings).saturating_add(3) {
        return;
    }
    let title = fields[0];
    let path = fields[fields.len() - 2];
    let body = fields[fields.len() - 1];
    let multi = words.contains(' ');
    if title.contains(query) {
        let tier = if title == query || path == query {
            3
        } else {
            2
        };
        out.extend([
            tier,
            8 * words.split(' ').count() as u32 + if multi { 2 } else { 0 },
            0,
            0,
        ]);
        return;
    }
    let bounds = [
        0,
        1,
        1 + tags,
        1 + tags + headings,
        2 + tags + headings,
        fields.len(),
    ];
    let mut matched = [false; 5];
    let mut order = [0u32; 5];
    let mut count = 0;
    let mut points = 0;
    let mut all_title = true;
    for word in words.split(' ') {
        let Some(i) = bounds
            .windows(2)
            .position(|r| fields[r[0]..r[1]].iter().any(|v| v.contains(word)))
        else {
            return;
        };
        if !matched[i] {
            matched[i] = true;
            order[count] = i as u32;
            count += 1;
        }
        all_title &= i == 0;
        points += [8, 6, 4, 3, 1][i];
    }
    let exact = (phrase || multi) && fields.iter().any(|v| v.contains(query));
    if phrase && !exact {
        return;
    }
    if multi && exact {
        points += 2;
    }
    let tier = if path == query {
        3
    } else {
        u32::from(all_title)
    };
    let listing = linked
        && matched[4]
        && (count == 1 || count == 2 && matched[2])
        && (body.contains(&format!("| {query} |")) || multi && numbered(body, query));
    out.extend([tier, points, u32::from(listing)]);
    out.extend_from_slice(&order[..count]);
}

pub fn frequencies(input: &str, out: &mut Vec<u32>) {
    let Some((words, text)) = input.split_once('\n') else {
        return;
    };
    out.push(text.encode_utf16().count() as u32);
    out.extend(
        words
            .split(' ')
            .map(|word| text.matches(word).count() as u32),
    );
}

pub fn bm_term(idf: f64, n: f64, length: f64, avg: f64) -> f64 {
    let k = 1.2 * (0.25 + 0.75 * length / avg);
    idf * n * 2.2 / (n + k)
}

// Lower expansion levels win before exactness, optional BM25, and field weights.
// The host breaks remaining ties by JS path order (UTF-16 code units).
pub fn compare(a: [f64; 4], b: [f64; 4]) -> i32 {
    a[0].total_cmp(&b[0])
        .then_with(|| b[1].total_cmp(&a[1]))
        .then_with(|| b[2].total_cmp(&a[2]))
        .then_with(|| b[3].total_cmp(&a[3])) as i32
}

pub fn reformulate(query: &str) -> String {
    const FILLER: &[&str] = &[
        "왜",
        "어떻게",
        "어디서",
        "어디에",
        "어떤",
        "좀",
        "관련해서",
        "대해서",
        "알려줘",
        "알려주세요",
        "찾아줘",
        "찾아주세요",
        "보여줘",
        "보여주세요",
        "설명해줘",
        "있나요",
        "있어",
        "있는데",
        "있어요",
        "했어",
        "하나요",
        "하는지",
    ];
    const SUFFIX: &[&str] = &[
        "에서는",
        "으로는",
        "에서",
        "으로",
        "에게",
        "까지",
        "부터",
        "처럼",
        "하고",
        "했나요",
        "했어",
        "나요",
        "인가요",
        "의",
        "을",
        "를",
        "은",
        "는",
        "과",
        "와",
        "에",
        "가",
    ];
    query
        .trim_end_matches(['?', '？', '!', '。'])
        .split(' ')
        .filter(|s| !s.is_empty() && !FILLER.contains(s))
        .map(|word| {
            if !word
                .chars()
                .all(|c| matches!(c,'가'..='힣'|'a'..='z'|'0'..='9'))
            {
                return word;
            }
            // JS scans the leftmost eligible suffix first, including overlapping endings.
            SUFFIX
                .iter()
                .filter_map(|suffix| word.strip_suffix(suffix))
                .filter(|stem| stem.chars().nth(1).is_some())
                .min_by_key(|s| s.len())
                .unwrap_or(word)
        })
        .collect::<Vec<_>>()
        .join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn index_keeps_scalar_boundaries_and_field_order() {
        let mut ids = vec![];
        index("주문주문\n🚚출고", &mut ids);
        assert_eq!(
            ids,
            "주문문주🚚출출고"
                .chars()
                .map(u32::from)
                .collect::<Vec<_>>()
        );
    }
    #[test]
    fn keep_filters_and_field_priority() {
        let mut hit = vec![];
        let input = "결제 취소\n결제 취소\n취소\n결제\npath\n본문";
        score(input, 1, 0, true, false, &mut hit);
        assert!(hit.is_empty());
        score(input, 1, 0, false, false, &mut hit);
        assert_eq!(hit, [0, 14, 0, 1, 0]);
        assert_eq!(
            reformulate("결제에서는 api/v1을 어떻게 하나요？"),
            "결제 api/v1을"
        );
    }
    #[test]
    fn matches_do_not_overlap() {
        assert_eq!(compare([0., 1., 0., 8.], [1., 3., 1., 20.]), -1);
        assert_eq!(compare([0., 2., 1., 9.], [0., 2., 2., 8.]), 1);
        let mut tf = vec![];
        frequencies("aa 🚚\naaa🚚", &mut tf);
        assert_eq!(tf, [5, 1, 1]);
        assert_eq!(bm_term(2., 1., 5., 5.), 2.);
    }
}
