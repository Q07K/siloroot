//! Short project handoffs. Authority always comes from the live decision engine.
use crate::{Args, BUILD, db::*, model::*, query};
use anyhow::{Result, ensure};
use serde::Deserialize;
use serde_json::{Value, json};
use std::fs;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Checkpoint {
    target: String,
    summary: String,
    next: String,
    evidence: String,
    #[serde(default)]
    path: String,
    #[serde(default)]
    notes: Vec<Note>,
    #[serde(default)]
    refs: Vec<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Note {
    kind: String,
    claim: String,
    value: String,
    reason: String,
}

pub fn fingerprint(a: &Args, path: &str) -> Result<String> {
    ensure!(
        safe(path) && !path.split('/').any(|x| x.starts_with('.')),
        "invalid project path"
    );
    let file = a.root.join(path);
    if !file.try_exists()? {
        return Ok("missing".into());
    }
    regular(&file)?;
    ensure!(
        file.canonicalize()? == file && file.metadata()?.len() <= 8_388_608,
        "unsafe or large file"
    );
    Ok(hash(fs::read(file)?))
}
pub fn save(a: &Args, data: Value) -> Result<Value> {
    if !a.has("private") {
        let risk = crate::migrate::risk_pattern()?;
        ensure!(
            !risk.is_match(&data.to_string())
                && !risk.is_match(&data.to_string().replace("\\\"", "").replace('"', "")),
            "sensitive project handoff"
        );
    }
    let x: Checkpoint = serde_json::from_value(data.clone())?;
    ensure!(
        x.notes.len() <= 12
            && x.refs.len() <= 4
            && !x.next.trim().is_empty()
            && data.to_string().len() <= 8192,
        "short handoff and next step required"
    );
    let revision = if x.path.is_empty() {
        String::new()
    } else {
        fingerprint(a, &x.path)?
    };
    let mut c = open(a, false)?;
    let tx = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    for key in &x.refs {
        ensure!(
            reference(&tx, key)?.is_some(),
            "inactive or missing import reference"
        );
    }
    let prior = latest(&tx, &x.target, "", "")?;
    let key = hash(serde_json::to_vec(&(&data, &revision))?);
    if let Some(f) = prior
        .as_ref()
        .filter(|f| f.event.source == format!("checkpoint/{key}"))
    {
        return Ok(json!({"id":f.event.id,"added":0}));
    }
    let id = hash(format!(
        "{}:{key}",
        prior.as_ref().map_or("", |f| f.event.id.as_str())
    ));
    let mut e = Event {
        id: id.clone(),
        kind: "handoff".into(),
        claim: "work.progress".into(),
        target: x.target,
        path: x.path,
        revision,
        value: x.summary,
        next: x.next,
        evidence: x.evidence,
        source: format!("checkpoint/{key}"),
        ..Default::default()
    };
    if let Some(p) = prior {
        e.links.push(Edge {
            relation: "related".into(),
            to: p.event.id,
        });
    }
    for to in x.refs {
        e.links.push(Edge {
            relation: "supports".into(),
            to,
        });
    }
    for (i, n) in x.notes.into_iter().enumerate() {
        ensure!(
            matches!(
                n.kind.as_str(),
                "question" | "proposal" | "inference" | "experience"
            ),
            "notes cannot authorize decisions"
        );
        let child = Event {
            id: format!("{id}-{i}"),
            kind: n.kind,
            target: e.target.clone(),
            claim: n.claim,
            value: n.value,
            evidence: n.reason,
            path: e.path.clone(),
            subject: id.clone(),
            ..Default::default()
        };
        insert(&tx, &child, "ai", "")?;
        e.links.push(Edge {
            relation: "explains".into(),
            to: child.id,
        });
    }
    insert(&tx, &e, "ai", "")?;
    tx.commit()?;
    Ok(json!({"id":id,"added":1,"revision":e.revision,"approval":false}))
}
fn latest(
    c: &rusqlite::Connection,
    target: &str,
    path: &str,
    prompt: &str,
) -> Result<Option<Fact>> {
    let mut stmt=c.prepare("SELECT body,actor,recorded,effective FROM events
    WHERE batch='' AND json_extract(body,'$.kind') IN ('handoff','report','adopt','defer')
    AND effective<=?1 AND (?2='' OR json_extract(body,'$.target')=?2)
    AND (?3='' OR json_extract(body,'$.path')=?3)
    AND id NOT IN (SELECT json_extract(body,'$.replaces') FROM events WHERE batch='' AND effective<=?1 AND json_extract(body,'$.replaces')!='')
    ORDER BY json_extract(body,'$.kind')='handoff' DESC, rowid DESC")?;
    let mut rows = stmt.query(rusqlite::params![now(), target, path])?;
    let scope = setting(c, "scope")?;
    let q = prompt.to_lowercase();
    let terms = q
        .split(|c: char| !c.is_alphanumeric())
        .filter(|s| {
            s.chars().count() > 1
                && !matches!(
                    *s,
                    "이어서"
                        | "계속"
                        | "이전"
                        | "저번에"
                        | "작업"
                        | "어디까지"
                        | "지난번"
                        | "하던"
                        | "어제"
                        | "해줘"
                        | "하자"
                        | "the"
                        | "resume"
                        | "continue"
                        | "task"
                        | "work"
                )
        })
        .take(16)
        .collect::<Vec<_>>();
    let mut best = None;
    let mut seen = std::collections::BTreeSet::new();
    let mut high = 0;
    while let Some(row) = rows.next()? {
        let e: Event = serde_json::from_str(&row.get::<_, String>(0)?)?;
        if !seen.insert(e.target.clone()) {
            continue;
        }
        let text = format!("{} {} {}", e.target, e.value, e.path).to_lowercase();
        let score = terms.iter().filter(|t| text.contains(**t)).count();
        if best.is_none() || score > high {
            high = score;
            best = Some(Fact {
                event: e,
                actor: row.get(1)?,
                recorded: row.get(2)?,
                effective: row.get(3)?,
                scope: scope.clone(),
            });
        }
        if high == terms.len() {
            break;
        }
    }
    Ok(best)
}
fn reference(c: &rusqlite::Connection, id: &str) -> Result<Option<Event>> {
    use rusqlite::OptionalExtension;
    let body:Option<String>=c.query_row("SELECT e.body FROM events e JOIN batches b ON b.id=e.batch AND b.active=1 WHERE e.id=? AND e.actor='import'",[id],|r|r.get(0)).optional()?;
    Ok(body.map(|s| serde_json::from_str(&s)).transpose()?)
}
pub fn read(a: &Args) -> Result<Value> {
    ensure!(
        !a.has("audience") && !a.has("as-of") && !a.has("known-at") && !a.has("revision"),
        "resume is current project context only"
    );
    let c = open(a, false)?;
    let tx = c.unchecked_transaction()?;
    let Some(f) = latest(&tx, a.get("target"), a.get("path"), a.get("query"))? else {
        return Ok(json!({"build":BUILD,"state":"empty","scope":scope(a)}));
    };
    let e = &f.event;
    let mut args = Args {
        root: a.root.clone(),
        cmd: "resume".into(),
        ..Default::default()
    };
    if a.has("private") {
        args.opts.insert("private".into(), "true".into());
    }
    args.opts.insert("target".into(), e.target.clone());
    args.opts.insert("path".into(), e.path.clone());
    let mut view = query::view(&tx, &args)?;
    let mut refs = vec![];
    let mut stale = false;
    for link in e.links.iter().filter(|l| l.relation == "supports").take(4) {
        let source = reference(&tx, &link.to)?;
        stale |= source.is_none();
        refs.push(json!({"id":link.to,"status":if source.is_some(){"unverified"}else{"inactive"},"event":source}));
    }
    view["references"] = json!(refs);
    let mut notes = vec![];
    for link in e.links.iter().filter(|l| l.relation == "explains") {
        let mut st =
            tx.prepare("SELECT body FROM events WHERE id=? AND batch='' AND actor='ai'")?;
        let mut rs = st.query([&link.to])?;
        if let Some(r) = rs.next()? {
            let n: Event = serde_json::from_str(&r.get::<_, String>(0)?)?;
            if n.subject == e.id && n.target == e.target {
                notes.push(n)
            }
        }
    }
    let baseline = match e.kind.as_str() {
        "handoff" if e.source.starts_with("checkpoint/") => e.revision.as_str(),
        "report" if f.actor == "system" => e.value.as_str(),
        _ => "",
    };
    let revision = if e.path.is_empty() {
        None
    } else {
        fingerprint(a, &e.path).ok()
    };
    let change = match revision.as_deref() {
        Some("missing") => "missing",
        Some(r) if !baseline.is_empty() => {
            if r == baseline {
                "unchanged"
            } else {
                "changed"
            }
        }
        _ => "unknown",
    };
    let action = if view["blockers"].as_array().is_some_and(|b| !b.is_empty()) {
        "resolve"
    } else if view["decisions"]
        .as_array()
        .unwrap()
        .iter()
        .any(|d| d["implementation"] == "mismatch")
    {
        "reconcile"
    } else if stale || matches!(change, "changed" | "missing" | "unknown") {
        "inspect"
    } else {
        "continue"
    };
    view.as_object_mut().unwrap().remove("work");
    view.as_object_mut().unwrap().remove("candidates");
    view["state"] = json!(action);
    view["file"] = json!({"change":change,"revision":revision});
    view["checkpoint"] = json!(f);
    view["notes"] = json!(notes);
    tx.commit()?;
    let detail = json!({"build":BUILD,"command":a.cmd,"decision":view["decision_id"],"checkpoint":e.id,"state":action});
    c.execute("INSERT INTO trace(detail) VALUES(?)", [detail.to_string()])?;
    Ok(view)
}
