//! A request's positive scope is shared by discovery, analogy and resumption.
//! It never changes rules attached to an explicit file or a signed dependency.
use std::collections::BTreeSet;

#[derive(Default)]
pub struct Request {
    pub positive: String,
    pub excluded: String,
    // A restricted object can be part of a larger topic ("only the spacing").
    only: BTreeSet<String>,
    // Exclude a distinct object but keep common topic words in both clauses.
    protected_objects: BTreeSet<String>,
}

fn push(text: &mut String, span: &str) {
    let span = span.trim();
    if !span.is_empty() {
        if !text.is_empty() {
            text.push(' ');
        }
        text.push_str(span);
    }
}

// Keep file names, punctuation within numbers and qualified identifiers intact.
fn clauses(s: &str) -> Vec<&str> {
    let mut start = 0;
    let mut out = Vec::new();
    for (i, c) in s.char_indices() {
        let end = i + c.len_utf8();
        if matches!(c, '\n' | ';' | '。' | '!' | '?')
            || matches!(c, ',' | '.')
                && (end == s.len() || s[end..].starts_with(char::is_whitespace))
        {
            out.push(&s[start..i]);
            start = end;
        }
    }
    out.push(&s[start..]);
    out
}

fn protected(s: &str) -> bool {
    let compact = s.split_whitespace().collect::<String>();
    [
        "지마",
        "지마라",
        "지마세요",
        "지말아줘",
        "지말아주세요",
        "지는마",
        "지말자",
        "그대로둬",
        "그대로두세요",
        "그대로놔둬",
        "그대로유지해",
        "제외해",
        "제외해줘",
        "제외하세요",
        "제외",
        "빼줘",
        "제외할것",
        "은유지",
        "는유지",
    ]
    .iter()
    .any(|end| compact.ends_with(end))
        || [
            "don't ",
            "do not ",
            "without ",
            "except ",
            "excluding ",
            "leave out ",
            "not ",
        ]
        .iter()
        .any(|prefix| s.starts_with(prefix))
}

impl Request {
    pub fn parse(q: &str) -> Self {
        let mut result = Self::default();
        let mut unrestricted = false;
        for part in clauses(q) {
            let mut part = part.trim().trim_end_matches(|c: char| {
                c.is_whitespace() || ".,;:…。！？!?~\"'’”\u{0060}".contains(c)
            });
            // Korean contrast particles bind to the material on their left.
            // Do not erase an independent preceding sentence.
            for sep in [
                "말고",
                "말구",
                "제외하고",
                "빼고",
                "아니고",
                "대신",
                "제외한",
                "빼고는",
            ] {
                if let Some((before, after)) = part.rsplit_once(sep)
                    && (after.is_empty() || after.starts_with(char::is_whitespace))
                    && !before.trim().is_empty()
                    && (sep != "대신" || before.ends_with(char::is_whitespace))
                {
                    push(&mut result.excluded, before);
                    part = after.trim();
                }
            }
            let lower = part.to_lowercase();
            if protected(&lower)
                || lower
                    .split_whitespace()
                    .next_back()
                    .is_some_and(|w| matches!(w, "취소야" | "취소할게" | "보류할게"))
            {
                push(&mut result.excluded, part);
                continue;
            }
            let mut restricted = false;
            let mut previous_only = false;
            let mut qualified = false;
            for raw in lower.split_whitespace() {
                let token = raw.trim_matches(|c: char| !c.is_alphanumeric());
                // "X의 Y를 ..." identifies Y as the requested field. X may
                // locate a screen or document without changing its rules.
                if qualified
                    && let Some(noun) = token.strip_suffix(['을', '를'])
                    && noun.chars().count() >= 2
                {
                    result.only.insert(noun.to_string());
                    restricted = true;
                    qualified = false;
                }
                qualified |= token.ends_with('의') && token.chars().count() >= 3;
                if let Some(base) = token.strip_suffix("만")
                    && base.chars().count() >= 2
                    && !token.ends_with("지만")
                    && base.chars().any(char::is_alphabetic)
                {
                    result.only.insert(base.to_string());
                    restricted = true;
                }
                if previous_only && token.chars().count() >= 2 {
                    result.only.insert(token.to_string());
                    restricted = true;
                }
                previous_only = token == "only";
            }
            unrestricted |= !restricted && !part.is_empty();
            push(&mut result.positive, part);
        }
        if unrestricted {
            result.only.clear()
        }
        let words = |s: &str| {
            s.split(|c: char| !c.is_alphanumeric())
                .map(base)
                .filter(|x| x.chars().count() >= 2)
                .map(str::to_lowercase)
                .collect::<BTreeSet<_>>()
        };
        let positive = words(&result.positive);
        result.protected_objects = words(&result.excluded)
            .difference(&positive)
            .cloned()
            .collect();
        result
    }

    pub fn permits(&self, text: &str) -> bool {
        (self.only.is_empty() || self.only.iter().any(|k| text.contains(k)))
            && (self.protected_objects.is_empty()
                || !text
                    .split(|c: char| !c.is_alphanumeric())
                    .any(|t| self.protected_objects.contains(base(t))))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn punctuation_does_not_reopen_an_excluded_clause() {
        for end in ["", ".", "!", "?", "…", "。", "?!", "...", "!!\n"] {
            let q = Request::parse(&format!("엔진 점검. 구동축 교체는 하지 마{end}"));
            assert_eq!(q.positive, "엔진 점검");
            assert!(q.excluded.contains("구동축"));
            assert!(!q.permits("구동축 교체"));
        }
        let q = Request::parse("docs/a.v2.rs 변경. index.md 그대로 둬.");
        assert_eq!(q.positive, "docs/a.v2.rs 변경");
    }
}

// Particles are productive. Match an unmodified identifier first at call sites
// where the raw token is available (e.g. a target whose last syllable is 이).
pub fn base(word: &str) -> &str {
    [
        "에서는",
        "으로는",
        "에게서",
        "하고",
        "이랑",
        "에서",
        "으로",
        "에도",
        "까지",
        "부터",
        "이나",
        "의",
        "랑",
        "은",
        "는",
        "을",
        "를",
        "와",
        "과",
        "에",
        "만",
        "이",
        "가",
        "도",
    ]
    .into_iter()
    .find_map(|x| word.strip_suffix(x).filter(|p| p.chars().count() >= 2))
    .unwrap_or(word)
}
