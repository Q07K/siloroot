//! A signed reason can outlive the environment in which it was true.
//! Never follow a replacement as authorization. Only an equally scoped,
//! independently signed reason can establish support in the new context.
use crate::model::*;
use anyhow::Result;
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};

fn links<'a>(e: &'a Event, relation: &'a str) -> impl Iterator<Item = &'a str> {
    e.links
        .iter()
        .filter(move |l| l.relation == relation)
        .map(|l| l.to.as_str())
}

fn same_field(a: &Event, b: &Event) -> bool {
    a.target == b.target && a.path == b.path && a.claim == b.claim && a.conditions == b.conditions
}

fn same_reason(a: &Event, b: &Event) -> bool {
    // Exact non-context links, including operation and direction.
    let scope = |e: &Event| {
        e.links
            .iter()
            .filter(|l| l.relation != "context")
            .map(|l| (l.relation.clone(), l.to.clone()))
            .collect::<BTreeSet<_>>()
    };
    same_field(a, b)
        && a.category == b.category
        && a.source == b.source
        && a.unit == b.unit
        && a.value == b.value
        && scope(a) == scope(b)
}

pub fn assess(
    facts: &[Fact],
    retired: &BTreeSet<&String>,
    visible: &BTreeSet<&str>,
    at: &str,
) -> Result<(BTreeSet<String>, Vec<Value>)> {
    if !facts
        .iter()
        .any(|f| f.event.kind == "adopt" && f.event.links.iter().any(|l| l.relation == "context"))
    {
        return Ok((BTreeSet::new(), Vec::new()));
    }
    let events: BTreeMap<_, _> = facts.iter().map(|f| (&f.event.id, f)).collect();
    let all: BTreeMap<_, _> = facts
        .iter()
        .filter(|f| f.event.kind == "adopt")
        .map(|f| (f.event.id.as_str(), &f.event))
        .collect();
    let live: Vec<_> = all
        .values()
        .copied()
        .filter(|e| !retired.contains(&e.id))
        .collect();
    let active = |id: &str| all.get(id).copied().filter(|e| !retired.contains(&e.id));
    let mut invalid = BTreeSet::new();
    let mut rows = vec![];
    // Index only actual, signed predecessor chains. Avoid treating an
    // unrelated value with a similar name as a successor.
    let mut successors: BTreeMap<&str, Vec<&Event>> = BTreeMap::new();
    for e in &live {
        let mut cursor = *e;
        let mut seen = BTreeSet::new();
        while let Some(prev) = all.get(cursor.replaces.as_str()) {
            if !seen.insert(&prev.id) || !same_field(prev, e) {
                break;
            }
            successors.entry(&prev.id).or_default().push(e);
            cursor = prev;
        }
    }
    for evidence in &live {
        let context = links(evidence, "context").collect::<BTreeSet<_>>();
        if context.is_empty() {
            continue;
        }
        let mut current = BTreeSet::new();
        let mut changes = vec![];
        let mut unique = true;
        let mut sources = vec![evidence.id.as_str()];
        for id in &context {
            let old = all.get(id).copied();
            let mut next = successors.get(id).cloned().unwrap_or_default();
            if let Some(ctx) = active(id) {
                next.push(ctx)
            }
            if let Some(old) = old {
                for other in &live {
                    if same_field(old, other) && !next.iter().any(|e| e.id == other.id) {
                        unique = false;
                        next.push(other);
                    }
                }
            }
            sources.push(id);
            if next.len() == 1 && next[0].id == *id {
                current.insert(*id);
                continue;
            }
            if next.len() != 1 {
                unique = false;
            }
            for n in &next {
                current.insert(&n.id);
                sources.push(&n.id);
            }
            changes.push(json!({"from":old.map(|o|&o.value),"to":next.iter().map(|n|&n.value).collect::<Vec<_>>(),"context":id}));
        }
        if changes.is_empty() {
            continue;
        }
        invalid.insert(evidence.id.clone());
        if unique
            && live.iter().any(|other| {
                same_reason(evidence, other)
                    && links(other, "context").collect::<BTreeSet<_>>() == current
            })
        {
            continue;
        }
        let mut supported = vec![];
        for link in &evidence.links {
            if matches!(link.relation.as_str(), "supports" | "refutes")
                && let Some(f) = events.get(&link.to)
                && matches!(f.event.kind.as_str(), "adopt" | "defer")
                && !retired.contains(&link.to)
            {
                supported.push((&f.event, link.relation.as_str()));
            }
        }
        let reaches_operation = matches!(
            evidence.claim.as_str(),
            "dedup.window" | "idempotency.window"
        ) && live.iter().any(|r| {
            visible.contains(r.id.as_str())
                && matches!(r.claim.as_str(), "retry.window" | "replay.window")
                && crate::experience::operations(evidence)
                    .iter()
                    .any(|op| crate::experience::operations(r).contains(op))
                && evidence.conditions.iter().all(|c| r.conditions.contains(c))
        });
        if supported.is_empty() {
            supported.push((*evidence, "context"));
        }
        for (subject, relation) in supported {
            if !reaches_operation
                && !visible.contains(subject.id.as_str())
                && !sources.iter().any(|id| visible.contains(id))
            {
                continue;
            }
            let mut origin = sources.clone();
            origin.push(&subject.id);
            origin.sort_unstable();
            origin.dedup();
            let id = hash(serde_json::to_vec(&(
                "context/v1",
                relation,
                &subject.id,
                &origin,
            ))?);
            rows.push(json!({"id":id,"state":"unknown","authority":"review-only","reason":"context-changed",
                "relation":relation,"operation":subject.target,"subject":subject.id,"claim":subject.claim,
                "value":subject.value,"deferred":subject.kind=="defer","premise":evidence.value,"changes":changes,
                "sources":origin,"evaluated_at":at,"implementation":"unverified"}));
        }
    }
    Ok((invalid, rows))
}
