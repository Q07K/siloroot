use anyhow::{Result, ensure};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Actor {
    Human,
    Ai,
    System,
}

// No local event can grant, supersede or revoke policy authority.
#[derive(Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Kind {
    Proposal,
    Question,
    Deferred,
    Observation,
    Example,
    Inference,
    Explanation,
    Withdrawal,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(deny_unknown_fields)]
struct Metric {
    phase: String,
    metric: String,
    unit: String,
    environment: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Condition {
    key: Metric,
    max: f64,
}
#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Measurement {
    key: Metric,
    value: f64,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Event {
    pub target: String,
    claim: String,
    version: u32,
    kind: Kind,
    actor: Actor,
    source: String,
    pub occurred_at: DateTime<Utc>,
    text: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    conditions: Vec<Condition>,
    #[serde(skip_serializing_if = "Option::is_none")]
    measurement: Option<Measurement>,
    // Omit empty references to keep every existing v1 event ID byte-compatible.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub replaces: Vec<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Entry {
    pub id: String,
    pub recorded_at: DateTime<Utc>,
    pub event: Event,
}

fn field(s: &str) -> bool {
    !s.trim().is_empty() && s.len() <= 512 && !s.chars().any(char::is_control)
}
impl Metric {
    fn valid(&self) -> bool {
        [&self.phase, &self.metric, &self.unit, &self.environment]
            .into_iter()
            .all(|s| field(s))
    }
}
impl Event {
    pub fn matches_claim(&self, claim: &str) -> bool {
        self.claim == claim
    }
    pub fn validate(&self, target: &str) -> Result<()> {
        ensure!(
            self.target == target
                && field(&self.claim)
                && self.version > 0
                && field(&self.source)
                && !self.text.trim().is_empty()
                && self.text.len() <= 4096,
            "event"
        );
        ensure!(
            self.conditions.len() <= 16
                && (self.kind == Kind::Deferred) == !self.conditions.is_empty(),
            "conditions"
        );
        let mut unique = BTreeSet::new();
        for item in &self.conditions {
            ensure!(
                item.key.valid() && unique.insert(&item.key) && item.max.is_finite(),
                "metric"
            );
        }
        if let Some(m) = &self.measurement {
            ensure!(
                self.kind == Kind::Observation && m.key.valid() && m.value.is_finite(),
                "observation"
            );
        }
        let ids: BTreeSet<_> = self.replaces.iter().collect();
        ensure!(
            ids.len() == self.replaces.len()
                && ids.len() <= 64
                && ids
                    .iter()
                    .all(|id| id.len() == 64 && id.bytes().all(|c| c.is_ascii_hexdigit()))
                && (self.kind != Kind::Withdrawal || !ids.is_empty()),
            "references"
        );
        Ok(())
    }
}

// Cross-project context is deliberately separate from local checks and claims.
pub fn reference(entries: &[Entry]) -> Result<Value> {
    let view = recall(entries, Utc::now())?;
    let examples: Vec<_> = view["recent"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|item| {
            let event = &item["event"];
            if !matches!(
                event["kind"].as_str(),
                Some("observation" | "inference" | "explanation")
            ) {
                return None;
            }
            Some(
                json!({"id":item["id"],"version":event["version"],"actor":event["actor"],
            "source":event["source"],"kind":event["kind"],"text":event["text"],
            "occurredAt":event["occurredAt"],"measurement":event["measurement"]}),
            )
        })
        .collect();
    Ok(
        json!({"scope":"local","role":"analogy","authority":"none","applicability":"unverified",
        "reviews":view["reviews"],"examples":examples,"conflicts":view["conflicts"],"truncated":view["truncated"]}),
    )
}

// Build a causal order independently of wall clock order. A merge may only
// join branches of the same original event. A question cannot become a fact.
pub fn ordered<'a>(
    rows: impl IntoIterator<Item = &'a Entry>,
) -> Result<Vec<(&'a Entry, &'a Entry)>> {
    let mut children: BTreeMap<&str, Vec<&Entry>> = BTreeMap::new();
    let mut pending = BTreeMap::new();
    let mut ready = Vec::new();
    for row in rows {
        if pending.contains_key(&row.id) {
            continue;
        }
        pending.insert(&row.id, row.event.replaces.len());
        if row.event.replaces.is_empty() {
            ready.push(row)
        }
        for parent in &row.event.replaces {
            children.entry(parent).or_default().push(row)
        }
    }
    let mut order = Vec::new();
    let mut roots = BTreeMap::new();
    while let Some(row) = ready.pop() {
        let event = &row.event;
        let root = event.replaces.first().map_or(row, |id| roots[id]);
        ensure!(
            event.claim == root.event.claim
                && event.version == root.event.version
                && (event.kind == root.event.kind || event.kind == Kind::Withdrawal)
                && event.replaces.iter().all(|id| roots[id].id == root.id),
            "unrelated-correction"
        );
        roots.insert(&row.id, root);
        order.push((row, root));
        if let Some(next) = children.get(row.id.as_str()) {
            for &child in next {
                let left = pending.get_mut(&child.id).unwrap();
                *left -= 1;
                if *left == 0 {
                    ready.push(child)
                }
            }
        }
    }
    ensure!(order.len() == pending.len(), "unresolved-reference");
    Ok(order)
}

fn assess(hold: &Entry, rows: &[&Entry], environment: Option<&str>) -> Value {
    let mut pending = vec![];
    let mut met = vec![];
    for check in &hold.event.conditions {
        let mut check = check.clone();
        if let Some(name) = environment {
            check.key.environment = name.to_owned();
        }
        let mut matches = BTreeSet::new();
        let mut misses = BTreeSet::new();
        for row in rows {
            let e = &row.event;
            if e.occurred_at <= hold.event.occurred_at {
                continue;
            }
            let Some(m) = &e.measurement else { continue };
            if m.key != check.key {
                continue;
            }
            if m.value <= check.max {
                matches.insert(&e.source);
            } else {
                misses.insert(&e.source);
            }
        }
        let state = match (matches.is_empty(), misses.is_empty()) {
            (true, true) => "unknown",
            (false, true) => "reported-met",
            (true, false) => "reported-failed",
            (false, false) => "conflict",
        };
        let result = json!({"condition":check,"state":state,"metSources":matches.iter().take(3).collect::<Vec<_>>(),"failedSources":misses.iter().take(3).collect::<Vec<_>>()});
        if state == "reported-met" {
            met.push(result)
        } else {
            pending.push(result)
        }
    }
    json!({"id":hold.id,"claim":hold.event.claim,"version":hold.event.version,
        "reason":hold.event.text,"source":hold.event.source,
        "next":if pending.is_empty() {"review-with-owner"} else if met.is_empty() {"keep-deferred"} else {"check-remaining"},
        "met":met,"pending":pending})
}

fn can_revisit(review: &Value) -> bool {
    review["next"] != "keep-deferred"
        && review["pending"]
            .as_array()
            .unwrap()
            .iter()
            .all(|c| c["state"] == "unknown")
}

// A report can justify a recheck, never a change in the current rule.
// Multiple reports about one observation share a source. Opposing evidence
// remains visible regardless of ingestion order.
pub fn recall(entries: &[Entry], as_of: DateTime<Utc>) -> Result<Value> {
    let mut active = BTreeSet::new();
    let mut heads: BTreeMap<&str, BTreeSet<&str>> = BTreeMap::new();
    for (row, root) in ordered(entries)? {
        if row.recorded_at > as_of
            || row
                .event
                .replaces
                .iter()
                .any(|id| !active.contains(id.as_str()))
        {
            continue;
        }
        active.insert(row.id.as_str());
        let branch = heads.entry(&root.id).or_default();
        for p in &row.event.replaces {
            branch.remove(p.as_str());
        }
        branch.insert(&row.id);
    }
    let current: BTreeSet<_> = heads
        .values()
        .filter(|ids| ids.len() == 1)
        .flatten()
        .copied()
        .collect();
    let conflicts: Vec<_> = heads
        .iter()
        .filter(|(_, ids)| ids.len() > 1)
        .map(|(root, ids)| json!({"root":root,"heads":ids}))
        .collect();
    let visible: Vec<_> = entries
        .iter()
        .filter(|row| current.contains(row.id.as_str()) && row.event.kind != Kind::Withdrawal)
        .collect();
    let withdrawn: Vec<_> = entries
        .iter()
        .rev()
        .filter(|row| current.contains(row.id.as_str()) && row.event.kind == Kind::Withdrawal)
        .collect();
    let mut groups = BTreeMap::new();
    let mut sources = BTreeSet::new();
    for row in &visible {
        let e = &row.event;
        groups
            .entry((&e.claim, e.version))
            .or_insert_with(Vec::new)
            .push(*row);
        if e.kind == Kind::Observation {
            sources.insert(&e.source);
        }
    }
    // A new observation can make an old deferral relevant again.
    let mut holds: Vec<_> = visible
        .iter()
        .rev()
        .copied()
        .filter(|r| r.event.kind == Kind::Deferred)
        .collect();
    holds.sort_by_key(|h| {
        std::cmp::Reverse(
            groups[&(&h.event.claim, h.event.version)]
                .last()
                .unwrap()
                .recorded_at,
        )
    });
    let mut reviews = vec![];
    let mut alternatives = vec![];
    for hold in holds.iter().take(4) {
        let rows = &groups[&(&hold.event.claim, hold.event.version)];
        let review = assess(hold, rows, None);
        let conditions = &hold.event.conditions;
        let original = &conditions[0].key.environment;
        // Moving a multi-environment requirement to one machine changes its meaning.
        if conditions.iter().all(|c| c.key.environment == *original) {
            let mut trials: BTreeMap<&str, Vec<&Entry>> = BTreeMap::new();
            for row in rows {
                let Some(m) = &row.event.measurement else {
                    continue;
                };
                if row.event.occurred_at > hold.event.occurred_at {
                    trials.entry(&m.key.environment).or_default().push(row);
                }
            }
            let mut trials: Vec<_> = trials.into_iter().collect();
            trials
                .sort_by_key(|(_, samples)| std::cmp::Reverse(samples.last().unwrap().recorded_at));
            for (name, samples) in trials {
                if alternatives.len() >= 5 {
                    break;
                }
                let mut candidate = if name == original {
                    review.clone()
                } else {
                    assess(hold, &samples, Some(name))
                };
                if can_revisit(&candidate) {
                    candidate["previousEnvironment"] = json!(original);
                    candidate["environment"] = json!(name);
                    candidate["status"] = json!("deferred");
                    alternatives.push(candidate);
                }
            }
        }
        reviews.push(review);
    }
    let latest: Vec<_> = visible.iter().rev().take(8).collect();
    let truncated = visible.len() > latest.len()
        || holds.len() > 4
        || alternatives.len() > 4
        || conflicts.len() > 8
        || withdrawn.len() > 4;
    Ok(
        json!({"scope":"local","asOf":as_of,"authority":"none","observationSources":sources.len(),
        "conflicts":conflicts.iter().take(8).collect::<Vec<_>>(),"withdrawn":withdrawn.iter().take(4).collect::<Vec<_>>(),
        "reviews":reviews,"alternatives":alternatives.iter().take(4).collect::<Vec<_>>(),"recent":latest,"truncated":truncated}),
    )
}
