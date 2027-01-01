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
