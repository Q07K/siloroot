use anyhow::{Result, ensure};
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::BTreeSet;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Input {
    protocol: u8,
    pub(crate) target: String,
    feature: Option<String>,
    as_of: String,
    decisions: Vec<Decision>,
    graph: Option<crate::relations::Graph>,
    #[serde(default)]
    requirements: Vec<Requirement>,
    #[serde(default)]
    roadmap: String,
    query: Option<String>,
    #[serde(default)]
    checks: Vec<crate::policy::Check>,
    #[serde(default)]
    policy: crate::policy::Scope,
    #[serde(default)]
    work: Vec<Work>,
    #[serde(default)]
    blocked: bool,
}

#[derive(Deserialize)]
struct Decision {
    path: String,
    title: String,
    text: String,
    hash: String,
    #[serde(default)]
    related: Vec<String>,
    required: bool,
    search_line: Option<usize>,
    #[serde(skip)]
    signed: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Claim {
    id: String,
    version: u32,
    state: String,
}

// An explicit marker binds only the next single bullet. Neither a heading nor
// a signed file alone implies that every proposal in the file was adopted.
fn claim_at(doc: &Decision, marker: &str, line: usize, bullet: &str) -> Option<Value> {
    let claim = parse_claim(marker, bullet)?;
    let state = match claim.state.as_str() {
        "adopted" if doc.required && doc.signed => "adopted",
        "adopted" => "unverified",
        "proposed" => "proposed",
        _ => return None,
    };
    Some(
        json!({"id":claim.id,"version":claim.version,"state":state,"path":doc.path,"hash":doc.hash,"line":line,"text":bullet}),
    )
}

fn parse_claim(marker: &str, bullet: &str) -> Option<Claim> {
    let raw = marker
        .strip_prefix("<!-- siloroot:claim ")?
        .strip_suffix("-->")?;
    let claim: Claim = serde_json::from_str(raw).ok()?;
    if claim.version == 0
        || claim.id.is_empty()
        || claim.id.len() > 128
        || !claim
            .id
            .chars()
            .all(|c| c.is_alphanumeric() || "-_.".contains(c))
        || !bullet.starts_with("- ")
        || bullet.trim().len() < 3
        || bullet.len() > 2048
    {
        return None;
    }
    matches!(claim.state.as_str(), "adopted" | "proposed").then_some(claim)
}

pub(crate) fn declared_claim(marker: &str, bullet: &str) -> Option<Value> {
    let c = parse_claim(marker, bullet)?;
    Some(json!({"id":c.id,"version":c.version,"declared":c.state}))
}
#[derive(Deserialize)]
struct Requirement {
    path: String,
    title: String,
    status: Option<String>,
    #[serde(default)]
    related: Vec<String>,
    #[serde(default)]
    features: Vec<String>,
    text: String,
}
#[derive(Deserialize)]
struct Work {
    status: String,
    stale: bool,
    conflict: bool,
    failed: bool,
    remaining: bool,
    #[serde(default, rename = "missingNext")]
    missing_next: bool,
}

// Handovers are reported progress. They cannot prove that an implementation
// is correct, that the author was the active editor, or that it was deployed.
fn work_state(work: &[Work], blocked: bool, failed: usize, checked: usize, next: &str) -> Value {
    let reported_done = work.iter().filter(|w| w.status == "done").count();
    let follow_up = work
        .iter()
        .filter(|w| w.failed || w.remaining || w.missing_next)
        .count();
    let state = if blocked {
        "blocked"
    } else if failed > 0 {
        "mismatch"
    } else if work.iter().any(|w| w.stale || w.conflict) || follow_up > 0 {
        "review-handoff"
    } else if work.iter().any(|w| w.status == "paused") {
        "paused"
    } else if work.iter().any(|w| w.status == "review") {
        "review"
    } else if work.iter().any(|w| w.status == "active") {
        "active"
    } else if checked == 0 {
        "unverified"
    } else {
        "checked-target-only"
    };
    json!({"state":state,"reports":work.len(),"reportedDone":reported_done,"followUp":follow_up,
        "stale":work.iter().filter(|w|w.stale).count(),"conflicts":work.iter().filter(|w|w.conflict).count(),
        "next":next})
}

fn mention(text: &str, target: &str) -> Option<usize> {
    let needle = if cfg!(windows) {
        target.to_lowercase()
    } else {
        target.to_owned()
    };
    text.lines()
        .position(|s| {
            let lower;
            let line = if cfg!(windows) {
                lower = s.to_lowercase();
                lower.as_str()
            } else {
                s
            };
            line.match_indices(&needle).any(|(i, _)| {
                let left = line[..i].strip_suffix("./").unwrap_or(&line[..i]);
                let right = &line[i + needle.len()..];
                left.chars()
                    .next_back()
                    .is_none_or(|c| c.is_whitespace() || "\u{60}(,[".contains(c))
                    && (right
                        .chars()
                        .next()
                        .is_none_or(|c| c.is_whitespace() || "\u{60}),;]".contains(c))
                        || right
                            .strip_prefix('.')
                            .is_some_and(|r| r.trim_start().len() < r.len() || r.is_empty()))
            })
        })
        .map(|n| n + 1)
}

// Only quote whole source lines. Keep qualifications with the decision, including
// a later exception section. Incomplete selections always require the original.
fn evidence(
    doc: &Decision,
    query: &str,
    definitions: &mut Vec<Value>,
    claims: &mut Vec<Value>,
    invalid: &mut bool,
) -> (Vec<Value>, bool, usize) {
    let mut active = false;
    let mut exception_section = false;
    let mut omitted = false;
    let mut in_body = false;
    let mut definition_section = false;
    let mut fence = None;
    let mut rows = vec![];
    let mut marker = None;
    let terms: Vec<_> = query
        .split(|c: char| !c.is_alphanumeric())
        .map(|s| s.strip_suffix('만').unwrap_or(s))
        .filter(|s| s.chars().count() >= 2)
        .take(16)
        .collect();
    for (i, s) in doc.text.lines().enumerate() {
        let t = s.trim();
        if let Some(raw) = marker.take() {
            if let Some(claim) = claim_at(doc, raw, i + 1, s) {
                if doc.required {
                    claims.push(claim);
                }
                continue;
            }
            *invalid |= doc.required;
        }
        if let Some((c, n)) = fence {
            if t.len() >= n && t.chars().all(|a| a == c) {
                fence = None
            }
            continue;
        }
        if t.starts_with("\u{60}\u{60}\u{60}") || t.starts_with("~~~") {
            let c = t.chars().next().unwrap();
            fence = Some((c, t.chars().take_while(|a| *a == c).count()));
            continue;
        }
        if s.starts_with("<!-- siloroot:claim") {
            marker = Some(t);
            continue;
        }
        if t.starts_with('#') {
            in_body = true;
            let name = t
                .trim_start_matches('#')
                .split(" (")
                .next()
                .unwrap_or("")
                .trim();
            definition_section =
                t.starts_with("## ") && matches!(name, "결정" | "정한 것" | "정의");
            let level = t.bytes().take_while(|c| *c == b'#').count();
            exception_section = (2..=6).contains(&level)
                && matches!(
                    name,
                    "예외" | "예외 사항" | "예외사항" | "예외 조건" | "Exceptions" | "Exception"
                );
            active = exception_section
                || ((2..=6).contains(&level)
                    && matches!(
                        name,
                        "결정"
                            | "정한 것"
                            | "정의"
                            | "결정 사항"
                            | "결정 내용"
                            | "적용 조건"
                            | "Decision"
                    ));
            if level == 1 && doc.search_line.is_some() {
                active = true;
            }
            continue;
        }
        if in_body
            && (!active || s.starts_with("    ") || s.starts_with('\t'))
            && !t.is_empty()
            && !t.starts_with("<!--")
        {
            omitted = true;
        }
        if !active
            || t.is_empty()
            || t.starts_with("<!--")
            || s.starts_with("    ")
            || s.starts_with('\t')
        {
            continue;
        }
        if definition_section && query.ends_with(" 정의") && t.len() <= 2048 {
            let body = t
                .strip_prefix('>')
                .or_else(|| t.strip_prefix("- "))
                .or_else(|| t.strip_prefix("* "))
                .or_else(|| t.strip_prefix("+ "))
                .unwrap_or(t);
            let normalized = body
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ")
                .to_lowercase();
            if crate::search_evidence::defines(query.as_bytes(), normalized.as_bytes()) {
                definitions.push(json!({"path":doc.path,"hash":doc.hash,"line":i+1,"text":s}));
            }
        }
        let exception = exception_section
            || ["실패", "예외", "손실", "경우", "단,", "fallback", "unless"]
                .iter()
                .any(|k| t.contains(k));
        let hits = terms.iter().filter(|k| t.contains(**k)).count();
        rows.push((i + 1, s, exception, hits));
    }
    *invalid |= doc.required && marker.is_some();
    let score = rows.iter().map(|r| r.3).sum::<usize>() * 2 + usize::from(rows.iter().any(|r| r.2));
    let total = rows.len();
    // Keep the first condition, prioritize exceptions and query matches, restore source order.
    let first = rows.first().map(|r| r.0);
    rows.sort_by_key(|r| (Some(r.0) != first, !r.2, std::cmp::Reverse(r.3), r.0));
    let mut remaining = 360;
    let mut selected = vec![];
    for (n, s, _, _) in rows {
        let len = s.chars().count();
        if len > remaining || selected.len() == 4 {
            continue;
        }
        remaining -= len;
        selected.push((n, s));
    }
    selected.sort_by_key(|r| r.0);
    let partial = omitted || selected.len() != total || total == 0;
    (
        selected
            .into_iter()
            .map(|(line, text)| json!({"line":line,"text":text}))
            .collect(),
        partial,
        score,
    )
}

pub fn project(mut input: Input) -> Result<Value> {
    ensure!(input.protocol == 1 && !input.target.is_empty(), "protocol");
    let policy = input.policy.judge(&input.checks)?;
    let mut candidates = vec![];
    let mut definitions = vec![];
    let mut claims = vec![];
    let mut invalid = false;
    let query = input
        .query
        .as_deref()
        .unwrap_or("")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase();
    let mut applied = vec![];
    let mut paths = BTreeSet::new();
    let mut related = BTreeSet::new();
    for doc in &mut input.decisions {
        let inherited = doc
            .path
            .strip_prefix("@workspace/")
            .and_then(|v| v.split_once('/'))
            .is_some_and(|(id, rest)| {
                id.len() == 16
                    && id.bytes().all(|c| c.is_ascii_hexdigit())
                    && rest.starts_with("shared/decisions/")
            });
        ensure!(
            (doc.path.starts_with("shared/decisions/") || (doc.required && inherited))
                && !doc.path.contains('\\')
                && !doc.path.split('/').any(|p| matches!(p, "" | ".." | "."))
                && !(doc.required && doc.search_line.is_some()),
            "scope"
        );
        doc.signed = doc.required
            && policy.approved.get(doc.path.as_str()).copied() == Some(doc.hash.as_str());
        let line = mention(&doc.text, &input.target).or(doc.search_line);
        if !doc.required && line.is_none() && !query.ends_with(" 정의") {
            continue;
        }
        let (rows, partial, score) =
            evidence(doc, &query, &mut definitions, &mut claims, &mut invalid);
        if !doc.required && line.is_none() {
            continue;
        }
        if doc.search_line.is_none() && !inherited {
            paths.insert(&doc.path);
            related.extend(&doc.related);
        }
        let mut item = json!({"path":doc.path,"title":doc.title,"hash":doc.hash,"evidence":rows,"partial":partial});
        if doc.required {
            applied.push(item)
        } else {
            item["line"] = json!(line);
            if doc.search_line.is_some() {
                item["source"] = json!("search");
                item["approval"] = json!("unverified");
            }
            candidates.push((score, item));
        }
    }
    let mut ids = BTreeSet::new();
    let mut conflicts = BTreeSet::new();
    for claim in &claims {
        if claim["state"] == "adopted" && !ids.insert(claim["id"].as_str().unwrap().to_owned()) {
            conflicts.insert(claim["id"].as_str().unwrap().to_owned());
        }
    }
    for claim in &mut claims {
        if claim["state"] == "adopted" {
            if conflicts.contains(claim["id"].as_str().unwrap()) {
                claim["state"] = json!("conflict")
            } else if invalid {
                claim["state"] = json!("unverified")
            }
        }
    }
    let mut decision_blockers = Vec::new();
    if !conflicts.is_empty() {
        decision_blockers.push("claim-conflict");
    }
    if invalid {
        decision_blockers.push("invalid-claim");
    }
    if policy.mismatch {
        decision_blockers.push("unapproved-changes");
    }
    let blocked = input.blocked || !decision_blockers.is_empty();
    candidates.sort_by_key(|(score, _)| std::cmp::Reverse(*score));
    // Secondary candidates need a location for follow-up, not a second copy
    // of every decision. Keep all applicable evidence and the best match.
    for (_, item) in candidates.iter_mut().skip(1) {
        if let Some(rows) = item["evidence"].as_array_mut() {
            for row in rows {
                row.as_object_mut().unwrap().remove("text");
            }
        }
        item["partial"] = json!(true);
    }
    let trace = input
        .graph
        .as_ref()
        .map(|g| crate::relations::trace(g, &paths))
        .transpose()?;
    let mut plans = vec![];
    for req in &input.requirements {
        ensure!(req.path.starts_with("shared/requirements/"), "scope");
        let via = if related.contains(&req.path) || req.related.iter().any(|d| paths.contains(d)) {
            "decision"
        } else if mention(&req.text, &input.target).is_some() {
            "target"
        } else if input.feature.as_ref().is_some_and(|f| {
            req.features.contains(f)
                || req
                    .path
                    .rsplit('/')
                    .next()
                    .and_then(|s| s.strip_suffix(".md"))
                    == Some(f)
        }) {
            "feature"
        } else {
            continue;
        };
        let mut plan = json!({"path":req.path,"title":req.title,"status":req.status,"via":via});
        if let Some(i) = input
            .roadmap
            .lines()
            .position(|s| s.trim_start().starts_with('|') && mention(s, &req.path).is_some())
        {
            plan["roadmap"] = json!({"path":"shared/roadmap.md","line":i+1});
        }
        plans.push(plan)
    }
    let failed = input.checks.iter().filter(|c| !c.passed).count();
    let incomplete = input.work.iter().any(|w| {
        w.stale || w.conflict || w.failed || w.remaining || w.missing_next || w.status != "done"
    });
    let state = if failed > 0 {
        "mismatch"
    } else if blocked {
        "blocked"
    } else if input.checks.is_empty() {
        "unverified"
    } else {
        "checked-target-only"
    };
    let next = if blocked {
        "resolve-blockers"
    } else if failed > 0 {
        "fix-checks"
    } else if incomplete {
        "review-handoff"
    } else if !candidates.is_empty() {
        "review-decisions"
    } else if input.checks.is_empty() {
        "verify-target"
    } else {
        "verify-outside-target"
    };
    let truncated = candidates.len() > 6
        || plans.len() > 4
        || applied.len() > 6
        || definitions.len() > 4
        || claims.len() > 12;
    Ok(
        json!({"protocol":1,"asOf":input.as_of,"truncated":truncated,
            "rules":policy.rows,"unapprovedChanges":policy.mismatch,"decisionBlockers":decision_blockers,
            "candidates":candidates.into_iter().take(6).map(|(_,v)|v).collect::<Vec<_>>(),
            "appliedEvidence":&applied[..applied.len().min(6)],
            "definitions":&definitions[..definitions.len().min(4)],
            "claims":&claims[..claims.len().min(12)],"claimConflict":!conflicts.is_empty(),"invalidClaims":invalid,
            "plans":&plans[..plans.len().min(4)],
            "trace":trace,
            "workState":work_state(&input.work,blocked,failed,input.checks.len(),next),
            "verification":{"state":state,"failed":failed,"checked":input.checks.len(),"deployment":"unverified","next":next}
        }),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn no_implicit_winner_or_authority() {
        let decision = |signed: bool, text: &str| json!({"title":"Retry","path":"shared/decisions/retry.md","hash":"rev","text":text,"required":true,"signed":signed});
        let render = |docs: Value| {
            let mut request =
                json!({"protocol":1,"target":"api.rs","asOf":"2026-01-01","decisions":docs});
            if request["decisions"][0]["signed"] == true {
                let baseline = json!({"rules":{"shared/decisions/retry.md":"rev"}});
                request["policy"] = json!({"required":[{"path":"shared/decisions/retry.md","hash":"rev"}],
                    "authority":baseline,"current":baseline,"team":{},"incomplete":false});
            }
            project(serde_json::from_value(request).unwrap()).unwrap()
        };
        let first = r#"<!-- siloroot:claim {"id":"retry","version":1,"state":"adopted"} -->
- Retry three times"#;
        let second = r#"<!-- siloroot:claim {"id":"retry","version":2,"state":"adopted"} -->
- Retry once"#;
        let result = render(json!([decision(true, &format!("{first}\n{second}"))]));
        assert_eq!(result["claimConflict"], true);
        assert_eq!(result["claims"][0]["state"], "conflict");
        assert_eq!(result["claims"][1]["state"], "conflict");
        let plain = render(json!([decision(false, first)]));
        assert_eq!(plain["claims"][0]["state"], "unverified");
        let broken = render(json!([decision(
            true,
            &format!("{first}\n<!-- siloroot:claim -->")
        )]));
        assert_eq!(broken["invalidClaims"], true);
        assert_eq!(broken["claims"][0]["state"], "unverified");
    }
}
