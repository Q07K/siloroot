use crate::{Args, model::*};
use anyhow::Result;
use rusqlite::Connection;
use serde_json::{Value, json};
pub fn suggestions(c: &Connection, a: &Args, facts: &[Fact]) -> Result<Vec<Value>> {
    let request = crate::intent::Request::parse(a.get("query"));
    let retired = crate::db::retired_ids(facts);
    let mut suggestions = Vec::new();
    for f in facts {
        let e = &f.event;
        if !matches!(e.kind.as_str(), "defer" | "experience")
            || e.conditions.is_empty()
            || retired.contains(&e.id)
        {
            continue;
        }
        if e.target != a.get("target")
            && !crate::query::applies(e, a.get("path"))
            && !(request.positive.contains(&e.target)
                && request.permits(&format!("{} {}", e.target, e.value).to_lowercase()))
        {
            continue;
        }
        let mut changed = vec![];
        let mut remaining = vec![];
        let mut sources = vec![];
        for key in &e.conditions {
            let latest = facts.iter().rev().find(|x| {
                x.event.kind == "condition"
                    && x.event.target == e.target
                    && x.event.claim == *key
                    && x.recorded > f.recorded
            });
            match latest {
                Some(x) if x.event.value == "changed" || x.event.value == "resolved" => {
                    changed.push(key);
                    sources.push(&x.event.id);
                    if x.event.value != "resolved" {
                        remaining.push(key)
                    }
                }
                _ => remaining.push(key),
            }
        }
        if changed.is_empty() {
            continue;
        }
        let token = hash(serde_json::to_vec(&(
            &a.cmd,
            a.get("session"),
            &e.id,
            &sources,
        ))?);
        if a.cmd.ends_with("/UserPromptSubmit")
            && c.query_row(
                "SELECT EXISTS(SELECT 1 FROM receipts WHERE id=?)",
                [&token],
                |r| r.get::<_, bool>(0),
            )?
        {
            continue;
        }
        let mut item = json!({"subject":e.id,"alternative":e.value,"changed":changed,"remaining":remaining,"sources":sources,"state":"review-only","next":e.next});
        if a.cmd.ends_with("/UserPromptSubmit") {
            item["receipt"] = json!(token);
            // An older exposure only affects order. It never tells another
            // agent or session to suppress this suggestion.
            let exposure = hash(serde_json::to_vec(&("exposure", &e.id, &sources))?);
            let rank = c.query_row(
                "SELECT coalesce(max(rowid),0) FROM receipts WHERE id=?",
                [&exposure],
                |r| r.get::<_, i64>(0),
            )?;
            item["exposure"] = json!(exposure);
            item["last_shown"] = json!(rank);
        }
        suggestions.push(item);
    }
    suggestions.sort_by_key(|x| x["last_shown"].as_i64().unwrap_or(0));
    Ok(suggestions)
}

// A duration is comparable only with an explicit unit and operation. No
// inference may add a dependency, a receipt, a decision, or an edit blocker.
fn seconds(e: &Event) -> Option<u64> {
    let multiplier = match e.unit.to_ascii_lowercase().as_str() {
        "second" | "seconds" | "s" | "초" => 1,
        "minute" | "minutes" | "min" | "분" => 60,
        "hour" | "hours" | "h" | "시간" => 3600,
        "day" | "days" | "d" | "일" => 86400,
        _ => return None,
    };
    e.value.parse::<u64>().ok()?.checked_mul(multiplier)
}

pub fn operations(e: &Event) -> Vec<&str> {
    let mut names = e
        .links
        .iter()
        .filter(|l| l.relation == "affects")
        .map(|l| l.to.as_str())
        .collect::<Vec<_>>();
    if names.is_empty() {
        names.push(&e.target);
    }
    names
}
// Compare only matching families within one scoped operation. Custom
// families let a project define its own requirement and resource labels.
pub fn window(e: &Event, required: bool) -> Option<&str> {
    match (e.claim.as_str(), required) {
        ("retry.window" | "replay.window", true)
        | ("dedup.window" | "idempotency.window", false) => Some("replay"),
        ("appeal.window" | "review.window", true)
        | ("evidence.retention" | "record.retention", false) => Some("evidence"),
        (key, _) => key
            .strip_prefix("span.")?
            .strip_suffix(if required { ".required" } else { ".available" })
            .filter(|s| !s.is_empty() && !matches!(*s, "replay" | "evidence")),
    }
}
pub fn reviews(
    facts: &[Fact],
    retired: &std::collections::BTreeSet<&String>,
    view: &Value,
    at: &str,
) -> Result<Vec<Value>> {
    let visible = view["decisions"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|d| &d["decision"])
        .chain(view["related_decisions"].as_array().into_iter().flatten())
        .chain(view["deferred"].as_array().into_iter().flatten())
        .filter_map(|f| f["event"]["id"].as_str())
        .collect::<std::collections::BTreeSet<_>>();
    let (invalid, mut rows) = crate::premise::assess(facts, retired, &visible, at)?;
    rows.extend(windows(facts, retired, &invalid, Some(&visible), at)?);
    Ok(rows)
}

pub fn windows(
    facts: &[Fact],
    retired: &std::collections::BTreeSet<&String>,
    invalid: &std::collections::BTreeSet<String>,
    visible: Option<&std::collections::BTreeSet<&str>>,
    at: &str,
) -> Result<Vec<Value>> {
    let mut rows = vec![];
    let live: Vec<_> = facts
        .iter()
        .map(|f| &f.event)
        .filter(|e| e.kind == "adopt" && !retired.contains(&e.id) && !invalid.contains(&e.id))
        .collect();
    let mut guards = std::collections::BTreeMap::<(&str, &str), Vec<&Event>>::new();
    for e in &live {
        if let Some(family) = window(e, false) {
            for op in operations(e) {
                guards.entry((op, family)).or_default().push(e);
            }
        }
    }
    // Only report a lost premise when the history has a matching signed
    // withdrawal. An unrelated protection or a never-approved proposal
    // supplies no evidence about this operation.
    let by_id = facts
        .iter()
        .map(|f| (&f.event.id, f))
        .collect::<std::collections::BTreeMap<_, _>>();
    let removed: Vec<_> = facts
        .iter()
        .filter(|w| w.event.kind == "withdraw")
        .filter_map(|w| {
            by_id
                .get(&w.event.replaces)
                .filter(|g| {
                    g.event.kind == "adopt"
                        && window(&g.event, false).is_some()
                        && g.effective < w.effective
                })
                .map(|g| (*g, w))
        })
        .collect();
    for e in &live {
        let Some(family) = window(e, true) else {
            continue;
        };
        for op in operations(e) {
            let group = guards.get(&(op, family)).map(Vec::as_slice).unwrap_or(&[]);
            if let Some(visible) = visible
                && !visible.contains(e.id.as_str())
                && !group.iter().any(|g| visible.contains(g.id.as_str()))
            {
                continue;
            }
            let mut sources = vec![e.id.as_str()];
            let mut protection = None;
            let mut contradictory = false;
            for g in group {
                if !g.conditions.iter().all(|c| e.conditions.contains(c)) {
                    continue;
                }
                sources.push(&g.id);
                if let Some(n) = seconds(g) {
                    if group.iter().any(|other| {
                        other.id != g.id
                            && other.target == g.target
                            && other.path == g.path
                            && other.claim == g.claim
                            && other.conditions == g.conditions
                            && seconds(other) != Some(n)
                    }) {
                        contradictory = true;
                    }
                    protection = Some(protection.map_or(n, |v: u64| v.max(n)));
                }
            }
            let lost = sources.len() == 1;
            let mut withdrawn = Value::Null;
            if lost {
                let Some((g, w)) = removed.iter().rev().find(|(g, w)| {
                    window(&g.event, false) == Some(family)
                        && by_id[&e.id].effective < w.effective
                        && operations(&g.event).contains(&op)
                        && g.event.conditions.iter().all(|c| e.conditions.contains(c))
                }) else {
                    continue;
                };
                sources.extend([g.event.id.as_str(), w.event.id.as_str()]);
                withdrawn = json!({
                    "previous":{"id":g.event.id,"value":g.event.value,"unit":g.event.unit,"evidence":g.event.evidence,"effective":g.effective},
                    "withdrawal":{"id":w.event.id,"evidence":w.event.evidence,"effective":w.effective}
                });
            }
            sources.sort_unstable();
            let window = seconds(e);
            let gap = if contradictory {
                None
            } else {
                window.zip(protection).map(|(w, p)| w.saturating_sub(p))
            };
            let state = match gap {
                Some(0) => "covered",
                Some(_) => "gap",
                None => "unknown",
            };
            let id = hash(serde_json::to_vec(&("retry-coverage/v1", op, &sources))?);
            let replay = family == "replay";
            rows.push(json!({"id":id,"authority":"review-only","state":state,"operation":op,"sources":sources,
                "family":family,"required_seconds":window,"available_seconds":protection,
                "retry_seconds":if replay{window}else{None},"protection_seconds":if replay{protection}else{None},"gap_seconds":gap,"evaluated_at":at,
                "reason":if lost{"protection-withdrawn"}else if gap.is_none(){"incomparable"}else{"duration-comparison"},
                "withdrawn":withdrawn,"subject":e.id,"implementation":"unverified"}));
        }
    }
    Ok(rows)
}
