//! Retrieval of supporting text only. Matching content is neither a policy
//! edge nor proof that the file or the assertion is correct.
use crate::{Args, intent::base, model::*, query::FileSnapshot};
use anyhow::Result;
use regex::Regex;
use rusqlite::{Connection, OptionalExtension};
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, BTreeSet},
    path::Path,
    sync::LazyLock,
};

static NUMBER: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
    r"[0-9]{4}[-./][0-9]{1,2}[-./][0-9]{1,2}|[+−-]?(?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)(?:\.[0-9]+)?"
).unwrap()
});

#[derive(PartialEq, Eq, Debug)]
struct Quantity {
    value: String,
    unit: String,
}

// Compare the whole unit first. A grammatical ending may be attached to
// either side, but a longer unit (mL vs m) is not a prefix match.
fn unit_matches(asked: &str, observed: &str) -> bool {
    fn attached(text: &str, unit: &str) -> bool {
        !unit.is_empty()
            && !matches!(text, "이상" | "이하" | "미만" | "초과")
            && text.strip_prefix(unit).is_some_and(|rest| {
                matches!(
                    rest,
                    "부터"
                        | "까지"
                        | "으로"
                        | "에서"
                        | "에는"
                        | "로서"
                        | "에만"
                        | "씩은"
                        | "로"
                        | "의"
                        | "와"
                        | "과"
                        | "나"
                        | "이나"
                        | "도"
                        | "당"
                        | "씩"
                        | "만"
                        | "은"
                        | "는"
                        | "을"
                        | "를"
                        | "에"
                        | "이"
                        | "가"
                )
            })
    }
    asked.is_empty() || asked == observed || attached(observed, asked) || attached(asked, observed)
}

fn measure_word(word: &str) -> bool {
    let term = base(word);
    (term.chars().count() > 1 && term.ends_with(['량', '액', '율', '률']))
        || matches!(
            term,
            "개수"
                | "횟수"
                | "인원"
                | "빈도"
                | "수치"
                | "무게"
                | "가격"
                | "비용"
                | "number"
                | "count"
                | "quantity"
                | "amount"
                | "volume"
                | "capacity"
                | "rate"
                | "price"
                | "cost"
                | "weight"
        )
}

// Keep a compact expression whole. A slash is a division operator only
// between symbols, so punctuation after a measurement does not extend it.
fn unit_prefix(text: &str) -> &str {
    fn symbol(c: char) -> bool {
        c.is_alphabetic() || matches!(c, '%' | '‰' | '°' | '℃' | '℉' | '㎡')
    }
    let mut chars = text.char_indices().peekable();
    while let Some((i, c)) = chars.next() {
        if symbol(c)
            || i > 0 && matches!(c, '²' | '³')
            || i > 0 && matches!(c, '/' | '·') && chars.peek().is_some_and(|&(_, x)| symbol(x))
        {
            continue;
        }
        return &text[..i];
    }
    text
}

fn quantities(text: &str, query: bool) -> Vec<Quantity> {
    let mut items = Vec::new();
    for m in NUMBER.find_iter(text) {
        // Identifiers are searchable as words, but never as amounts.
        if text[..m.start()].ends_with(|c: char| c.is_ascii_alphanumeric() || c == '_') {
            continue;
        }
        let mut value = m.as_str().replace(',', "").replace('−', "-");
        let tail = &text[m.end()..];
        let rest = tail.trim_start_matches([' ', '\t', '\u{a0}', '\u{2009}', '\u{202f}']);
        // A date followed by a word is still a date, even in a two-token
        // search. No other alternative in NUMBER contains two separators.
        let calendar = value
            .trim_start_matches('-')
            .matches(['-', '.', '/'])
            .count()
            == 2;
        let mut unit = if calendar { "" } else { unit_prefix(rest) };
        // For a literal "number unit" lookup there is no length limit on
        // the unit. In longer prose the word after a number can be a verb.
        if query
            && rest.len() != tail.len()
            && !(text[..m.start()].trim().is_empty() && rest.trim_end() == unit)
            && !unit.contains(['/', '·', '²', '³', '°'])
            && !(unit.is_ascii() && unit.len() <= 3)
            && unit.chars().count() != 1
        {
            unit = "";
        }
        if let Some(after) = unit.strip_prefix('천')
            && let Ok(n) = value.parse::<u32>()
        {
            value = (u64::from(n) * 1000).to_string();
            unit = after;
        }

        items.push(Quantity {
            value,
            unit: unit.to_owned(),
        });
        if query && items.len() == 24 {
            break;
        }
    }
    items
}

// Reuse only calendar expressions, never an application dictionary. A
// period is context for a topic. It cannot establish an unrelated subject.
fn period(term: &str) -> Option<&'static [&'static str]> {
    const GROUPS: &[&[&str]] = &[
        &["매일", "일일", "하루", "daily", "day"],
        &["매주", "주간", "일주일", "weekly", "week"],
        &["매월", "월간", "매달", "monthly", "month"],
        &["매년", "연간", "해마다", "yearly", "annual", "year"],
    ];
    GROUPS
        .iter()
        .copied()
        .find(|group| group.contains(&base(term)))
}

// Coverage is query-local. Document frequency counts one vote per source,
// never one per line with the same heading. Use only the selected snapshot.
#[derive(Clone, Copy, Default)]
pub(crate) struct Coverage {
    hits: usize,
    mask: u32,
    measured: bool,
    body: usize,
}

pub(crate) fn rank(mut rows: Vec<(Coverage, usize, &Fact)>, limit: usize) -> Vec<&Fact> {
    use std::cmp::Reverse;
    let mut docs = BTreeMap::new();
    for (c, _, f) in &rows {
        *docs.entry(f.event.target.as_str()).or_insert(0u32) |= c.mask;
    }
    let mut freq = [0usize; 32];
    for &mask in docs.values() {
        let mut bits = mask;
        while bits != 0 {
            freq[bits.trailing_zeros() as usize] += 1;
            bits &= bits - 1;
        }
    }
    let rarity =
        freq.map(|df| (100.0 * ((docs.len() + 1) as f64 / (df + 1) as f64).ln()).round() as usize);
    for (c, _, _) in &mut rows {
        c.hits *= 100;
        while c.mask != 0 {
            c.hits += rarity[c.mask.trailing_zeros() as usize];
            c.mask &= c.mask - 1;
        }
    }
    rows.sort_by_key(|(c, w, f)| {
        (
            Reverse(c.hits),
            Reverse(c.measured),
            Reverse(c.body),
            Reverse(*w),
            Reverse(&f.recorded),
        )
    });
    // Prefer another source only when relevance and direct coverage tie.
    let mut seen = BTreeSet::new();
    let mut ranked = rows
        .into_iter()
        .map(|(c, _, f)| {
            (
                Reverse(c.hits),
                Reverse((c.measured, c.body)),
                !seen.insert((c.hits, c.measured, c.body, &f.event.target)),
                f,
            )
        })
        .collect::<Vec<_>>();
    ranked.sort_by_key(|(hits, body, repeat, _)| (*hits, *body, *repeat));
    ranked
        .into_iter()
        .take(limit)
        .map(|(_, _, _, f)| f)
        .collect()
}

pub(crate) struct Search {
    terms: Vec<String>,
    periods: Vec<&'static [&'static str]>,
    amounts: Vec<Quantity>,
    how_many: bool,
}

fn contains(text: &str, t: &str) -> bool {
    if t.is_ascii() && t.bytes().all(|b| b.is_ascii_alphanumeric()) {
        text.split(|c: char| !c.is_ascii_alphanumeric())
            .any(|w| w == t)
    } else {
        text.contains(t)
    }
}

impl Search {
    pub fn new(prompt: &str, raw: &[String]) -> Self {
        let amounts = quantities(prompt, true);
        let lower = prompt.to_lowercase();
        let how_many = raw.iter().any(|w| measure_word(w))
            || lower.contains("how many")
            || lower.contains("how much")
            || lower
                .split_whitespace()
                .any(|s| s.starts_with("몇") || s.starts_with("얼마"));
        let mut periods = vec![];
        let mut terms = BTreeSet::new();
        for t in raw {
            if let Some(group) = period(t) {
                if !periods.contains(&group) {
                    periods.push(group)
                }
            } else if amounts.is_empty() || !t.starts_with(|c: char| c.is_ascii_digit()) {
                terms.insert(t.clone());
            }
        }
        Self {
            terms: terms.into_iter().collect(),
            periods,
            amounts,
            how_many,
        }
    }

    pub fn has_numbers(&self) -> bool {
        !self.amounts.is_empty()
    }

    pub fn expand(&self, filter: &mut Vec<String>) {
        for group in &self.periods {
            filter.extend(group.iter().map(|x| x.to_string()));
        }
        for amount in &self.amounts {
            let v = amount.value.trim_start_matches(['-', '+']);
            filter.push(v.into());
            let whole = v.split_once('.').map_or(v, |(n, _)| n);
            if whole.len() > 3 && whole.bytes().all(|b| b.is_ascii_digit()) {
                let mut grouped = String::with_capacity(v.len() + v.len() / 3);
                for (i, ch) in v.char_indices() {
                    if i != 0 && i < whole.len() && (whole.len() - i) % 3 == 0 {
                        grouped.push(',')
                    }
                    grouped.push(ch);
                }
                filter.push(grouped);
                if let Ok(n) = v.parse::<u64>()
                    && n >= 1000
                    && n % 1000 == 0
                {
                    filter.push(format!("{}천", n / 1000));
                }
            }
        }
        filter.sort_unstable();
        filter.dedup();
    }

    // Count independent matches. A copy of the title in every evidence
    // line is not another occurrence. Ignore generated IDs and line numbers.
    pub fn score(&self, e: &Event, imported: bool) -> (Coverage, usize) {
        if self.terms.is_empty() && self.periods.is_empty() && !self.has_numbers() {
            return Default::default();
        }
        let body = e.value.to_lowercase();
        let context = if imported {
            e.evidence
                .strip_suffix(&e.value)
                .unwrap_or(&e.evidence)
                .to_lowercase()
        } else {
            format!("{} {} {} {}", e.claim, e.target, e.evidence, e.path).to_lowercase()
        };
        let mut body_hits = 0;
        let mut heading_hits = 0;
        let mut mask = 0u32;
        for (i, word) in self.terms.iter().take(32).enumerate() {
            if contains(&body, word) {
                body_hits += 1
            } else if contains(&context, word) {
                heading_hits += 1
            } else {
                continue;
            }
            mask |= 1 << i;
        }
        let mut hits = body_hits + heading_hits;
        let mut points = body_hits * 30 + heading_hits * 12;
        if self.has_numbers() {
            // Never borrow a number from the title for an unrelated line.
            let actual = quantities(&e.value, false);
            let n = self
                .amounts
                .iter()
                .filter(|q| {
                    actual.iter().any(|v| {
                        v.value == q.value
                            && (unit_matches(&q.unit, &v.unit)
                                || (!imported
                                    && v.unit.is_empty()
                                    && e.value.trim() == v.value
                                    && unit_matches(&q.unit, &e.unit)))
                    })
                })
                .count();
            if n == 0 {
                return Default::default();
            }
            hits += n;
            points += n * 40;
        }
        let period_hits = self
            .periods
            .iter()
            .filter(|g| {
                g.iter()
                    .any(|t| contains(&body, t) || contains(&context, t))
            })
            .count();
        if hits == 0 && !self.terms.is_empty() {
            return Default::default();
        }
        hits += period_hits;
        points += period_hits * 20;
        if hits == 0 {
            return Default::default();
        }
        let mut measured_answer = false;
        if self.how_many && !self.has_numbers() {
            // A concrete measurement answers a quantitative intent, but
            // never creates a match on its own. Dates and identifiers do
            // not count as answers. A repeated measure name is weaker.
            let measured = quantities(&e.value, false)
                .iter()
                .any(|v| !v.unit.is_empty() && !matches!(v.unit.as_str(), "년" | "월" | "년도"));
            if measured && (body_hits > 0 || heading_hits > 0 && period_hits > 0) {
                measured_answer = true;
                hits += 1;
                points += 20;
            } else if body.split(|c: char| !c.is_alphanumeric()).any(measure_word) {
                points += 16;
            }
        }
        // Pure chapter matches are useful navigation, but should not
        // displace a line that actually answers the same query.
        if body_hits == 0 && heading_hits > 0 && !self.has_numbers() && period_hits == 0 {
            points = points.min(10);
        }
        (
            Coverage {
                hits,
                mask,
                measured: measured_answer,
                body: body_hits,
            },
            points,
        )
    }
}

#[derive(Default)]
pub(crate) struct Document {
    pub state: &'static str,
    pub name: Option<String>,
}
impl Document {
    pub fn describes(&self, f: &Fact) -> bool {
        f.actor == "import"
            && self.name.as_deref().is_some_and(|name| {
                f.event
                    .source
                    .rsplit_once("#L")
                    .is_some_and(|(p, _)| p == name)
            })
    }
    pub fn info(&self) -> Value {
        json!({"state":self.state,"source":self.name,"authority":"none","review":self.state!="same_content"})
    }
}

// An import ledger is already bound to its batch. Read it only for explicit,
// live Markdown files. Never infer a policy path or use a stale import.
pub(crate) fn document(c: &Connection, a: &Args, snapshot: &mut FileSnapshot) -> Result<Document> {
    let path = a.get("path");
    let skip = Document::default();
    if !(path.to_ascii_lowercase().ends_with(".md")
        || path.to_ascii_lowercase().ends_with(".markdown"))
        || path.split('/').any(|p| p.starts_with('.'))
        || a.has("known-at")
        || a.has("as-of")
        || a.has("revision")
        || a.has("audience")
        || !a.get("target").is_empty()
    {
        return Ok(skip);
    }
    let Some(report) = c
        .query_row("SELECT report FROM batches WHERE active=1", [], |row| {
            row.get::<_, String>(0)
        })
        .optional()?
    else {
        return Ok(skip);
    };
    let file = a.root.join(path);
    let mut current = || -> Option<String> {
        snapshot.load(a).ok()?;
        let FileSnapshot::Present { raw, .. } = snapshot else {
            return None;
        };
        let text = std::str::from_utf8(raw).ok()?;
        Some(hash(
            text.trim_start_matches('\u{feff}').replace("\r\n", "\n"),
        ))
    };
    let Some(rev) = current() else {
        return Ok(Document {
            state: "unavailable",
            name: None,
        });
    };
    let report: Value = serde_json::from_str(&report)?;
    let mut same = vec![];
    let mut named = vec![];
    for row in report["ledger"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|r| r["result"] == "converted")
    {
        let Some(name) = row["file"].as_str() else {
            continue;
        };
        if row["hash"] == rev {
            same.push(name)
        }
        if Path::new(name).file_name() == file.file_name() {
            named.push(name)
        }
    }
    let (state, name) = match (same.as_slice(), named.as_slice()) {
        ([one], _) => ("same_content", Some(*one)),
        ([], [one]) => ("different_content", Some(*one)),
        ([], []) => ("no_link", None),
        _ => ("ambiguous", None),
    };
    Ok(Document {
        state,
        name: name.map(str::to_owned),
    })
}

pub(crate) fn notice(view: &Value) -> Option<String> {
    let text = match view["document_link"]["state"].as_str()? {
        "different_content" => {
            "같은 이름의 이전 원문과 현재 내용이 다릅니다. 연결은 추정이며 적용 전에 대조하세요."
        }
        "same_content" => "현재 파일과 내용이 같은 이전 원문이 있습니다. 미승인 참고 자료입니다.",
        "ambiguous" => "이전 원문 후보가 여러 개라 연결을 보류했습니다.",
        "unavailable" => "현재 파일을 읽지 못해 이전 원문과 대조하지 못했습니다.",
        _ => return None,
    };
    Some(text.into())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn unit_and_sign_are_preserved_across_varying_magnitudes() {
        for n in [1, 7, 53, 659, 9701, 36254, 990832] {
            let input = format!("{n}mL");
            let search = Search::new(&input, &[input.to_lowercase()]);
            for wrong in [
                format!("7{n}mL"),
                format!("{n}0mL"),
                format!("-{n}mL"),
                format!("{n}.9mL"),
                format!("{n}ML"),
                format!("{n}m"),
            ] {
                let e = Event {
                    value: wrong,
                    ..Default::default()
                };
                assert_eq!(search.score(&e, true).1, 0, "{n} {:?}", e.value);
            }
            let native = Event {
                value: n.to_string(),
                unit: "mL".into(),
                ..Default::default()
            };
            assert!(search.score(&native, false).1 > 0);
            let spaced = Event {
                value: format!("{n} mL"),
                ..Default::default()
            };
            assert!(search.score(&spaced, true).1 > 0);
        }
    }
    #[test]
    fn suffixes_are_checked_without_changing_units() {
        for u in ["석", "권", "건", "kg", "시간", "%"] {
            for p in ["의", "로", "를", "당", "까지", "으로", "씩", "에만"] {
                let term = format!("37{u}");
                let search = Search::new(&term, &[term.to_lowercase()]);
                let e = Event {
                    value: format!("{term}{p} 집계"),
                    ..Default::default()
                };
                assert!(search.score(&e, true).1 > 0);
            }
        }
        for (short, long) in [
            ("m", "mm"),
            ("초", "초과"),
            ("분", "분기"),
            ("K", "KB"),
            ("회", "회선"),
        ] {
            assert!(!unit_matches(short, long));
        }
    }

    #[test]
    fn normalized_decimal_has_a_matching_prefilter() {
        let search = Search::new("8240001.39%", &[]);
        let mut terms = Vec::new();
        search.expand(&mut terms);
        assert!(terms.contains(&"8,240,001.39".to_string()));
        let e = Event {
            value: "8,240,001.39%".into(),
            ..Default::default()
        };
        assert!(search.score(&e, true).1 > 0);
    }
}
