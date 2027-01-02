//! Search hints are derived from live approvals only. They never seed enforcement.
use crate::model::*;
use std::collections::BTreeSet;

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

// Include the signed rules for the matched task and file, plus both sides
// of explicit exception links. Don't expand a match to unrelated paths.
pub fn related<'a>(
    request: &crate::intent::Request,
    facts: &'a [Fact],
    retired: &BTreeSet<&String>,
    required: &BTreeSet<&str>,
) -> Vec<&'a Fact> {
    let prompt = &request.positive;
    if prompt.is_empty() {
        return vec![];
    }
    let live: Vec<_> = facts
        .iter()
        .filter(|f| f.event.kind == "adopt" && !retired.contains(&f.event.id))
        .collect();
    let q = prompt.to_lowercase();
    let files = file_hints(prompt);
    let tokens = words(&q);
    let mut ids = required.clone();
    let mut topics = BTreeSet::new();
    // One trailing word shared with an unrelated rule is a weak signal.
    // Prefer named targets, a declared phrase or multiple matching terms.
    // Only a unique topic may be selected by a single leading keyword.
    let ordered: Vec<_> = q
        .split(|c: char| !c.is_alphanumeric())
        .map(stem)
        .filter(|s| tokens.contains(s))
        .collect();
    let mut weak = BTreeSet::new();
    let mut anchored = false;
    for f in &live {
        let e = &f.event;
        let body = format!("{} {} {}", e.target, e.claim, e.value).to_lowercase();
        if files.is_empty() && !request.permits(&body) {
            continue;
        }
        let terms = words(&body);
        let hit = if files.is_empty() {
            q.split(|c: char| !c.is_alphanumeric() && !"-_".contains(c))
                .any(|word| word == e.target.to_lowercase())
                || tokens.intersection(&terms).take(2).count() >= 2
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
        } else if files.is_empty() && ordered.first().is_some_and(|s| terms.contains(s)) {
            // A lone interior word often describes a symptom shared by unrelated tasks.
            // Count all matching scopes for ambiguity, but require a topic boundary.
            let value = e.value.to_lowercase();
            let mut span = value
                .split(|c: char| !c.is_alphanumeric())
                .filter(|s| !s.is_empty())
                .map(stem);
            anchored |= span.next() == ordered.first().copied()
                || span.next_back() == ordered.first().copied();
            weak.insert((&e.target, &e.path));
        }
    }
    if topics.is_empty() && weak.len() == 1 && anchored {
        topics = weak;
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
    live.into_iter()
        .filter(|f| ids.contains(f.event.id.as_str()) && !required.contains(f.event.id.as_str()))
        .collect()
}
