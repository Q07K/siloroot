//! A checkpoint can introduce an open question. Later checkpoints cannot
//! implicitly resolve it. Only explicit, versioned transitions change state.
use crate::{Args, db::*, model::*};
use anyhow::{Result, ensure};
use rusqlite::{Connection, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::BTreeMap;

#[derive(Serialize)]
pub struct Entry {
    pub question: Event,
    pub state: &'static str,
    pub latest: Option<Event>,
    pub origin_evidence: String,
}
impl Entry {
    pub fn open(&self) -> bool {
        matches!(self.state, "open" | "proposed")
    }
    fn head(&self) -> &str {
        self.latest.as_ref().map_or(&self.question.id, |e| &e.id)
    }
}

pub fn identity(e: &Event) -> String {
    hash(
        serde_json::to_vec(&(
            &e.target,
            &e.path,
            &e.claim,
            e.value.split_whitespace().collect::<Vec<_>>(),
        ))
        .unwrap(),
    )
}

pub fn list(c: &Connection, target: &str) -> Result<Vec<Entry>> {
    ensure!(safe(target), "question target required");
    let mut stmt=c.prepare("SELECT q.body,h.body FROM events q LEFT JOIN events h ON h.id=json_extract(q.body,'$.subject')
        AND h.batch='' AND json_extract(h.body,'$.kind')='handoff' AND json_extract(h.body,'$.target')=?1
        WHERE q.batch='' AND q.actor='ai' AND json_extract(q.body,'$.target')=?1
        AND json_extract(q.body,'$.kind') IN ('question','question.answer','question.resolve','question.withdraw','question.reopen')
        ORDER BY q.rowid")?;
    let mut rows = stmt.query([target])?;
    let mut entries: Vec<Entry> = Vec::new();
    let mut by_id = BTreeMap::new();
    let mut checkpoints = BTreeMap::new();
    while let Some(row) = rows.next()? {
        let mut e: Event = serde_json::from_str(&row.get::<_, String>(0)?)?;
        if e.kind == "question" {
            let mut origin_evidence = String::new();
            if let Some(body) = row.get::<_, Option<String>>(1)? {
                let parent: Event = serde_json::from_str(&body)?;
                if parent
                    .links
                    .iter()
                    .any(|l| l.relation == "explains" && l.to == e.id)
                {
                    // Old hosts copied every open question on every handoff.
                    let key = identity(&e);
                    if let Some(&index) = checkpoints.get(&key) {
                        by_id.insert(e.id, index);
                        continue;
                    }
                    checkpoints.insert(key, entries.len());
                    if e.next.is_empty() {
                        e.next = parent.next;
                    }
                    origin_evidence = parent.evidence;
                }
            }
            by_id.insert(e.id.clone(), entries.len());
            entries.push(Entry {
                question: e,
                state: "open",
                latest: None,
                origin_evidence,
            });
        } else if let Some(&index) = by_id.get(&e.subject) {
            let entry = &mut entries[index];
            entry.state = match e.kind.as_str() {
                "question.answer" => "proposed",
                "question.resolve" => "resolved",
                "question.withdraw" => "withdrawn",
                _ => "open",
            };
            entry.latest = Some(e);
        }
    }
    Ok(entries)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Change {
    id: String,
    previous: String,
    value: String,
    evidence: String,
}

pub fn command(a: &Args) -> Result<Value> {
    let target = a.get("target");
    let mut c = open(a, false)?;
    if a.cmd == "questions" {
        return Ok(json!({"target":target,"scope":scope(a),"questions":list(&c,target)?}));
    }
    let data = input()?;
    crate::resume::check_sensitive(a, &data)?;
    let change: Change = serde_json::from_value(data)?;
    let action = a.get("action");
    let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let entry = list(&tx, target)?
        .into_iter()
        .find(|x| x.question.id == change.id)
        .ok_or_else(|| anyhow::anyhow!("unknown question in this scope and target"))?;
    let id = hash(serde_json::to_vec(&(
        "question",
        target,
        &change.id,
        &change.previous,
        action,
        &change.value,
        &change.evidence,
    ))?);
    if entry.head() == id {
        return Ok(json!({"id":id,"added":false}));
    }
    ensure!(entry.head() == change.previous, "stale question version");
    ensure!(
        match action {
            "answer" | "resolve" | "withdraw" => entry.open(),
            "reopen" => !entry.open(),
            _ => false,
        },
        "invalid question transition"
    );
    let event = Event {
        id: id.clone(),
        kind: format!("question.{action}"),
        target: target.into(),
        path: entry.question.path,
        subject: change.id,
        claim: entry.question.claim,
        value: change.value,
        evidence: change.evidence,
        links: vec![Edge {
            relation: "related".into(),
            to: change.previous,
        }],
        ..Default::default()
    };
    let added = insert(&tx, &event, "ai", "")?;
    tx.commit()?;
    Ok(json!({"id":id,"added":added,"approval":false}))
}
