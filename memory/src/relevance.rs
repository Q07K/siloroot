//! Search hints are derived from live approvals only. They never seed enforcement.
use crate::model::*;
use std::collections::{BTreeMap, BTreeSet};

pub fn file_hints(prompt: &str) -> BTreeSet<String> {
    prompt
        .split(|c: char| !(c.is_alphanumeric() || "._-/\\@[]()".contains(c)))
        .map(|s| {
            s.trim_end_matches('.')
                .trim_start_matches("./")
                .replace('\\', "/")
        })
        .filter(|s| {
            project_path(s)
                && s.rsplit('/').next().is_some_and(|name| {
                    name.rsplit_once('.').is_some_and(|(base, ext)| {
                        !base.is_empty() && ext.starts_with(|c: char| c.is_ascii_alphabetic())
                    })
                })
        })
        .collect()
}
pub fn file_matches(path: &str, hint: &str) -> bool {
    let name = if hint.contains('/') {
        path
    } else {
        path.rsplit('/').next().unwrap_or("")
    };
    name == hint || cfg!(windows) && name.eq_ignore_ascii_case(hint)
}
fn stem(s: &str) -> &str {
    [
        "하려면",
        "하면",
        "할",
        "하는",
        "해도",
        "한다",
        "했던",
        "하려고",
        "한",
        "해",
    ]
    .into_iter()
    .find_map(|suffix| {
        s.strip_suffix(suffix)
            .filter(|word| word.chars().count() >= 2)
    })
    .unwrap_or_else(|| crate::intent::base(s))
}
fn words(s: &str) -> BTreeSet<&str> {
    s.split(|c: char| !c.is_alphanumeric())
        .map(stem)
        .filter(|w| {
            w.chars().count() >= 2
                && !matches!(
                    *w,
                    "api"
                        | "the"
                        | "and"
                        | "test"
                        | "테스트"
                        | "시작"
                        | "형식"
                        | "변경"
                        | "사용"
                        | "처리"
                        | "모듈"
                        | "기존"
                        | "공통"
                        | "확인"
                        | "만들어"
                        | "해줘"
                        | "작업"
                        | "코드"
                        | "프로젝트"
                        | "규칙"
                        | "검토"
                        | "알려줘"
                )
        })
        .collect()
}

// Generic transformations, deliberately independent of the project objects.
// A predicate alone can never select a rule. It has to agree with a distinct,
// literal entity in the same live statement, and identify a unique scope.
fn change(term: &str) -> Option<&'static str> {
    let families: &[(&str, &[&str])] = &[
        (
            "disable",
            &[
                "비활성",
                "중지",
                "중단",
                "휴면",
                "일시정지",
                "비가동",
                "deactivat",
                "suspend",
                "inactive",
                "dormant",
                "disable",
                "pause",
            ],
        ),
        (
            "enable",
            &[
                "활성화",
                "재개",
                "재가동",
                "활성",
                "enable",
                "reactivat",
                "resume",
                "unpause",
            ],
        ),
        (
            "recover",
            &[
                "복원", "복구", "되돌", "되살", "복귀", "rollback", "revert", "restore", "recover",
            ],
        ),
        (
            "discard",
            &[
                "삭제", "제거", "파기", "지우", "지워", "폐기", "말소", "delete", "purge",
                "remove", "erase",
            ],
        ),
        (
            "create",
            &[
                "신규",
                "생성",
                "만들",
                "개설",
                "신설",
                "create",
                "provision",
            ],
        ),
        (
            "prolong",
            &[
                "연장", "늘리", "늘려", "늦추", "늦춰", "미루", "미뤄", "extend", "prolong",
                "postpone",
            ],
        ),
        (
            "reduce",
            &[
                "단축", "축소", "앞당", "줄이", "줄여", "shorten", "decreas", "shrink", "reduce",
            ],
        ),
        (
            "delay",
            &[
                "지연",
                "느려",
                "느리",
                "느린",
                "오래걸",
                "latency",
                "slow",
                "delay",
            ],
        ),
        (
            "retain",
            &[
                "보관", "보존", "저장", "남겨", "남기", "retain", "store", "persist", "preserve",
            ],
        ),
        (
            "deny",
            &[
                "금지", "차단", "불허", "막아", "거부", "deny", "block", "reject", "prohibit",
            ],
        ),
        (
            "grant",
            &["허용", "승인", "permit", "grant", "approve", "allow"],
        ),
        ("rename", &["개명", "rename", "명칭변경"]),
        (
            "locate",
            &[
                "탐색", "검색", "찾아", "찾을", "조회", "찾는", "locate", "search", "find",
                "lookup",
            ],
        ),
        (
            "move",
            &[
                "이동", "이전", "옮기", "옮겨", "이관", "relocate", "move", "migrate",
            ],
        ),
        (
            "reissue",
            &[
                "재생성",
                "재발",
                "재출력",
                "재인쇄",
                "reissue",
                "regenerate",
                "reprint",
            ],
        ),
    ];
    families
        .iter()
        .find(|(_, verbs)| verbs.iter().any(|v| term.starts_with(v)))
        .map(|(id, _)| *id)
}

fn transitions(words: &BTreeSet<&str>) -> BTreeSet<&'static str> {
    words.iter().filter_map(|word| change(word)).collect()
}

/// A team's original observation can describe the problem better than its
/// current task label. Two clues must come from the same signed observation.
/// Review comments, proposed tasks and evidence from other tasks stay out.
pub fn from_observation(discovery: &crate::concepts::Discovery, observation: &str) -> bool {
    let request = &discovery.request;
    let q = request.positive.to_lowercase();
    let body = observation.to_lowercase();
    if !request.permits(&body) {
        return false;
    }
    let tokens = words(&q);
    let evidence = words(&body);
    tokens.intersection(&evidence).take(2).count() == 2
        || (discovery.query.len() >= 2
            && discovery
                .book
                .find(&body)
                .keys()
                .filter(|k| discovery.query.contains_key(*k))
                .take(2)
                .count()
                == 2)
}

// Very short questions may name a measure rather than another keyword.
// Keep one-syllable counters only in this grammatical position. Do not
// make every one-character overlap evidence for retrieval.
fn asked_unit(prompt: &str) -> Option<&str> {
    let mut words = prompt
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty());
    let mut found = None;
    while let Some(word) = words.next() {
        let Some(suffix) = word.strip_prefix('몇') else {
            continue;
        };
        let unit = if suffix.is_empty() {
            words.next()?
        } else {
            suffix
        };
        if found.is_some() || unit.starts_with('몇') {
            return None;
        }
        found = Some(stem(unit));
    }
    found
}

fn describes_measure(e: &Event, unit: &str) -> bool {
    if e.unit == unit {
        return true;
    }
    let mut numeral = false;
    for word in e
        .value
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
    {
        let suffix = word.trim_start_matches(|c: char| c.is_ascii_digit());
        if (numeral || suffix != word) && stem(suffix) == unit {
            return true;
        }
        numeral = suffix.is_empty()
            || matches!(
                word,
                "한" | "두" | "세" | "네" | "다섯" | "여섯" | "일곱" | "여덟" | "아홉" | "열"
            );
    }
    false
}

// One common noun in a longer request often modifies a different object.
// A bare topic, a marked subject, or ordered terms in the same statement
// gives the single-word fallback a boundary without a list of bad queries.
fn topic_boundary(q: &str, head: &str, source: &str) -> bool {
    let mut raw = q
        .split(|c: char| !c.is_alphanumeric())
        .filter(|s| !s.is_empty());
    let Some(first) = raw.next() else {
        return false;
    };
    if stem(first) != head {
        return false;
    }
    let Some(next) = raw.next() else {
        return true;
    };
    if crate::intent::base(first) == head && first != head {
        return true;
    }
    // A marked subject on the signed statement also establishes the
    // topic. An unmarked modifier in a longer noun phrase does not.
    let mut raw_source = source
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .peekable();
    if raw_source.peek().is_some_and(|word| {
        word.strip_prefix(head)
            .is_some_and(|tail| matches!(tail, "은" | "는" | "이" | "가" | "을" | "를"))
    }) {
        return true;
    }
    let mut words = raw_source.map(stem);
    // A qualifier in the approved wording can be absent from the query.
    let next = stem(next);
    next != head && words.any(|w| w == head) && words.any(|w| w == next)
}

// Include the signed rules for the matched task and file, plus both sides
// of explicit exception links. Don't expand a match to unrelated paths.
pub fn related<'a>(
    discovery: &crate::concepts::Discovery,
    facts: &'a [Fact],
    retired: &BTreeSet<&String>,
    required: &BTreeSet<&str>,
) -> (Vec<&'a Fact>, bool) {
    let request = &discovery.request;
    let prompt = &request.positive;
    if prompt.is_empty() {
        return (vec![], false);
    }
    let live: Vec<_> = facts
        .iter()
        .filter(|f| f.event.kind == "adopt" && !retired.contains(&f.event.id))
        .collect();
    let q = prompt.to_lowercase();
    let files = file_hints(prompt);
    let tokens = words(&q);
    let requested = transitions(&tokens);
    let mut equivalents = BTreeSet::new();
    let mut ids = required.clone();
    let mut topics = BTreeSet::new();
    let names = q
        .split(|c: char| !c.is_alphanumeric() && !"-_".contains(c))
        .collect::<BTreeSet<_>>();
    // Evidence stays local to one live statement. Do not join unrelated
    // fragments across a file to manufacture an extra supporting cue.
    let mut lexical = BTreeMap::<BTreeSet<&str>, BTreeSet<(&String, &String)>>::new();
    // One trailing word shared with an unrelated rule is a weak signal.
    // Prefer named targets, a declared phrase or multiple matching terms.
    // Only a unique topic may be selected by a single leading keyword.
    let ordered: Vec<_> = q
        .split(|c: char| !c.is_alphanumeric())
        .map(stem)
        .filter(|s| tokens.contains(s))
        .collect();
    // Match spacing in both directions. Only join adjacent Korean nouns
    // from the original phrase. Never skip an intervening word or clause.
    let mut joined = BTreeMap::new();
    for phrase in q.split(|c: char| !c.is_alphanumeric() && !c.is_whitespace()) {
        let mut prev = None;
        for word in phrase.split_whitespace().map(stem) {
            if !tokens.contains(word) || !word.chars().all(|c| ('가'..='힣').contains(&c)) {
                prev = None;
                continue;
            }
            if let Some(left) = prev {
                joined.insert(format!("{left}{word}"), [left, word]);
            }
            prev = Some(word);
        }
    }
    let measure = asked_unit(&q);
    let mut weak = BTreeSet::new();
    let mut anchored = false;
    let mut subjects = BTreeSet::new();
    for f in &live {
        let e = &f.event;
        let body = format!(
            "{} {} {} {}",
            e.target,
            e.claim,
            e.value,
            if e.work_state.is_empty() { "" } else { &e.next }
        )
        .to_lowercase();
        if files.is_empty() && !request.permits(&body) {
            continue;
        }
        let terms = words(&body);
        let scope = (&e.target, &e.path);
        let hit = if files.is_empty() {
            let mut overlap = tokens
                .iter()
                .copied()
                .filter(|w| terms.contains(w))
                .collect::<BTreeSet<_>>();
            for word in &terms {
                if let Some(pair) = joined.get(*word) {
                    overlap.extend(pair);
                }
            }
            if overlap.len() >= 2 {
                lexical.entry(overlap).or_default().insert(scope);
            }
            names.contains(e.target.to_lowercase().as_str())
                || discovery.aligned(e)
                || e.links.iter().filter(|l| l.relation == "alias").any(|l| {
                    let phrase = l.to.to_lowercase();
                    let parts = phrase
                        .split(|c: char| !c.is_alphanumeric())
                        .map(stem)
                        .filter(|s| !s.is_empty())
                        .collect::<Vec<_>>();
                    !parts.is_empty() && ordered.windows(parts.len()).any(|w| w == parts)
                })
                || tokens.iter().any(|q| {
                    q.chars().count() >= 4
                        && q.chars().all(|c| ('가'..='힣').contains(&c))
                        && q.char_indices()
                            .skip(2)
                            .any(|(i, _)| terms.contains(&q[..i]) && terms.contains(&q[i..]))
                })
        } else {
            files
                .iter()
                .any(|name| file_matches(&e.path, name) || crate::query::applies(e, name))
        };
        if hit {
            topics.insert((&e.target, &e.path));
            continue;
        }
        if files.is_empty()
            && !requested.is_empty()
            && tokens
                .intersection(&terms)
                .any(|token| change(token).is_none() && !token.chars().all(char::is_numeric))
            && !requested.is_disjoint(&transitions(&terms))
        {
            equivalents.insert((&e.target, &e.path));
        }
        if files.is_empty() && ordered.first().is_some_and(|s| terms.contains(s)) {
            if let Some(unit) = measure {
                // Both cues must occur in one signed statement. Keep the
                // whole family only if this pair identifies one scope.
                if ordered.first().is_some_and(|term| *term != unit) && describes_measure(e, unit) {
                    anchored = true;
                    weak.insert((&e.target, &e.path));
                }
                continue;
            }
            // A lone interior word often describes a symptom shared by unrelated tasks.
            // Count all matching scopes for ambiguity, but require a topic boundary.
            let value = e.value.to_lowercase();
            let mut span = value
                .split(|c: char| !c.is_alphanumeric())
                .filter(|s| !s.is_empty())
                .map(stem);
            let head = ordered[0];
            if span.next() == Some(head) || span.next_back() == Some(head) {
                // Independent live statements may name the same subject.
                // Exact duplicates, revoked versions and other scopes cannot
                // strengthen the fallback (weak.len() must be one below).
                subjects.insert(e.value.as_str());
                anchored |= tokens.len() == 1 || topic_boundary(&q, head, &value);
            }
            weak.insert((&e.target, &e.path));
        }
    }
    // Keep independent comparisons, but discard a weaker match whose
    // entire evidence is already explained by a more specific one. Equal
    // support for competing scopes is a question, never a tie-break by ID.
    let mut tied = Vec::new();
    for (clues, scopes) in &lexical {
        if lexical
            .keys()
            .any(|other| other.len() > clues.len() && other.is_superset(clues))
        {
            continue;
        }
        if scopes.len() == 1 {
            topics.extend(scopes);
        } else {
            tied.push(scopes);
        }
    }
    let ambiguous = tied.iter().any(|scopes| scopes.is_disjoint(&topics));
    if topics.is_empty() && !ambiguous {
        if equivalents.len() == 1 {
            topics = equivalents
        } else if equivalents.is_empty() && weak.len() == 1 && (anchored || subjects.len() > 1) {
            topics = weak;
        }
    }
    for f in &live {
        if topics.contains(&(&f.event.target, &f.event.path)) {
            ids.insert(&f.event.id);
        }
    }
    let active: BTreeSet<_> = live.iter().map(|f| f.event.id.as_str()).collect();
    loop {
        let n = ids.len();
        for f in &live {
            let e = &f.event;
            for edge in &e.links {
                if matches!(edge.relation.as_str(), "exception" | "governs")
                    && ids.contains(edge.to.as_str())
                {
                    ids.insert(&e.id);
                }
                if matches!(
                    edge.relation.as_str(),
                    "exception" | "depends" | "implements"
                ) && ids.contains(e.id.as_str())
                    && active.contains(edge.to.as_str())
                {
                    ids.insert(&edge.to);
                }
            }
        }
        if ids.len() == n {
            break;
        }
    }
    (
        live.into_iter()
            .filter(|f| {
                ids.contains(f.event.id.as_str()) && !required.contains(f.event.id.as_str())
            })
            .collect(),
        ambiguous,
    )
}
