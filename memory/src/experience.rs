use crate::{Args, model::*};
use anyhow::Result;
use rusqlite::Connection;
use serde_json::{Value, json};
pub fn suggestions(c: &Connection, a: &Args, facts: &[Fact]) -> Result<Vec<Value>> {
    let mut suggestions = Vec::new();
    for f in facts {
        let e = &f.event;
        if !matches!(e.kind.as_str(), "defer" | "experience")
            || e.conditions.is_empty()
            || facts.iter().any(|g| g.event.replaces == e.id)
        {
            continue;
        }
        if e.target != a.get("target")
            && !crate::query::applies(e, a.get("path"))
            && !a.get("query").contains(&e.target)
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

fn operations(e: &Event) -> Vec<&str> {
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
        .filter_map(|f| f["event"]["id"].as_str())
        .collect::<std::collections::BTreeSet<_>>();
    let live: Vec<_> = facts
        .iter()
        .map(|f| &f.event)
        .filter(|e| e.kind == "adopt" && !retired.contains(&e.id))
        .collect();
    let mut guards = std::collections::BTreeMap::<&str, Vec<&Event>>::new();
    for e in &live {
        if matches!(e.claim.as_str(), "dedup.window" | "idempotency.window") {
            for op in operations(e) {
                guards.entry(op).or_default().push(e);
            }
        }
    }
    let mut rows = vec![];
    for e in live
        .iter()
        .filter(|e| matches!(e.claim.as_str(), "retry.window" | "replay.window"))
    {
        for op in operations(e) {
            let Some(group) = guards.get(op) else {
                continue;
            };
            if !visible.contains(e.id.as_str())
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
            if sources.len() == 1 {
                continue;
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
            rows.push(json!({"id":id,"authority":"review-only","state":state,"operation":op,"sources":sources,
                "retry_seconds":window,"protection_seconds":protection,"gap_seconds":gap,"evaluated_at":at,
                "subject":e.id,"implementation":"unverified"}));
        }
    }
    Ok(rows)
}
