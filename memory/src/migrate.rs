//! Offline import. A snapshot of assertions is immutable. The active import
//! is selected atomically, leaving native events and older snapshots intact.
use crate::{Args, db::*, model::*};
use anyhow::{Result, bail, ensure};
use regex::Regex;
use rusqlite::TransactionBehavior;
use serde_json::{Value, json};
use std::{collections::BTreeMap, fs, path::Path};
fn entity(path: &str) -> String {
    format!("doc-{}", &hash(path)[..24])
}
fn path_of(p: &str) -> String {
    let name = p
        .trim_start_matches("shared/")
        .trim_start_matches("private/");
    if safe(name) {
        name.to_owned()
    } else {
        entity(p)
    }
}
fn parse(name: &str, text: &str, digest: &str) -> Vec<Event> {
    let mut kind = "knowledge";
    let mut topic = "";
    let mut title = "";
    let mut status = String::new();
    let mut related = Vec::new();
    let mut header = text.starts_with("---\n");
    let mut code = None;
    let mut comment = false;
    let mut nodes = vec![];
    let mut base: Option<String> = None;
    let mut exception_depth = 0;
    let target = path_of(name);
    for (i, line) in text.lines().enumerate() {
        let s = line.trim();
        if header {
            if let Some(v) = s.strip_prefix("status:") {
                status = v.trim().chars().take(40).collect()
            }
            if i > 0 && s == "---" {
                header = false;
            }
            if let Some(t) = s.strip_prefix("type:") {
                kind = match t.trim() {
                    "decision" => "decision",
                    "convention" => "convention",
                    "design" => "design",
                    "issue" => "issue",
                    "plan" => "plan",
                    "roadmap" => "roadmap",
                    "requirement" => "requirement",
                    "log" => "log",
                    _ => "knowledge",
                };
            }
            if let Some(list) = s.strip_prefix("related:") {
                for raw in list.trim().trim_matches(['[', ']']).split(',') {
                    let p = raw.trim().trim_matches(['\'', '"']);
                    if p.starts_with("shared/") && safe(p) {
                        related.push(Edge {
                            relation: "related".into(),
                            to: path_of(p),
                        })
                    }
                }
            }
            continue;
        }
        if let Some(c) = code {
            if s.starts_with(c) {
                code = None
            }
            continue;
        }
        if s.starts_with("\u{60}\u{60}\u{60}") || s.starts_with("~~~") {
            code = Some(&s[..3]);
            continue;
        }
        if comment || s.contains("<!--") {
            comment = !s.contains("-->");
            continue;
        }
        if s.is_empty() || s == "---" || s.starts_with("| ---") || line.starts_with("    ") {
            continue;
        }
        if s.starts_with('#') {
            topic = s.trim_start_matches('#').trim();
            if s.starts_with("# ") {
                title = topic
            }
            let depth = s.len() - s.trim_start_matches('#').len();
            if depth <= exception_depth {
                exception_depth = 0;
            }
            if topic.contains("예외") || topic.to_lowercase().contains("exception") {
                if exception_depth == 0 {
                    exception_depth = depth
                }
            } else if exception_depth == 0 {
                base = None;
            }
            if s.starts_with("##") {
                continue;
            }
        }
        let label = if exception_depth > 0
            || s.trim_start_matches(['-', '*', ' ']).starts_with("예외")
            || ((s.starts_with("- ") || s.starts_with("* "))
                && s.contains("실패 또는")
                && s.contains(" 시 "))
        {
            "exception"
        } else if ["이유", "근거", "검증", "측정"]
            .iter()
            .any(|k| topic.contains(k))
        {
            "evidence"
        } else if s.starts_with("- [") {
            "task"
        } else {
            kind
        };
        let value = s
            .strip_prefix("- ")
            .or_else(|| s.strip_prefix("* "))
            .unwrap_or(s)
            .trim_start_matches(['#', '*', ' '])
            .trim();
        if value.is_empty() || value.len() > 7900 {
            continue;
        }
        let code_path = s
            .split('\u{60}')
            .skip(1)
            .step_by(2)
            .find(|p| safe(p) && p.contains('.') && !p.ends_with(".md") && !p.starts_with('.'))
            .unwrap_or("");
        let id = format!("legacy-{}-{}-{}", &hash(name)[..16], &digest[..24], i + 1);
        let mut links = if nodes.is_empty() {
            related.clone()
        } else {
            vec![Edge {
                relation: "supports".into(),
                to: target.clone(),
            }]
        };
        if label == "exception" {
            links.push(Edge {
                relation: "exception".into(),
                to: base.clone().unwrap_or_else(|| target.clone()),
            })
        } else if !s.starts_with(['#', '|']) && !matches!(label, "evidence" | "task" | "log") {
            base = Some(id.clone());
        }
        links.sort_by_key(|e| e.to.clone());
        links.dedup();
        nodes.push(Event {
            id,
            kind: "candidate".into(),
            target: target.clone(),
            claim: format!("{}-{}", label, &hash(format!("{target}\n{value}"))[..20]),
            category: label.into(),
            legacy_status: status.clone(),
            value: value.into(),
            source: format!("{name}#L{}", i + 1),
            evidence: format!(
                "{} · {}",
                format!("{title} {topic}")
                    .chars()
                    .take(60)
                    .collect::<String>(),
                value
            ),
            path: code_path.into(),
            revision: digest.into(),
            links,
            ..Default::default()
        });
    }
    nodes
}
fn scan(a: &Args) -> Result<(Value, Vec<Event>)> {
    ensure!(a.has("source"), "source project required");
    let root = Path::new(a.get("source")).canonicalize()?.join(".siloroot");
    let dir = root.join(scope(a));
    ensure!(
        dir.canonicalize()? == dir && dir.is_dir(),
        "unsafe import scope"
    );
    let shared = scope(a) == "shared";
    let risk = risk_pattern()?;
    let prior = root.join("state/ontology-v1/shared.json");
    let mut allowed = BTreeMap::new();
    if shared && a.get("scope") == "reviewed" {
        ensure!(prior.canonicalize()? == prior, "unsafe review list");
        let data: Value = serde_json::from_slice(&fs::read(prior)?)?;
        for node in data["current"]["nodes"]
            .as_array()
            .ok_or_else(|| anyhow::anyhow!("need reviewed source list"))?
        {
            allowed.insert(
                node["path"].as_str().unwrap_or("").to_owned(),
                node["hash"].as_str().unwrap_or("").to_owned(),
            );
        }
        ensure!(!allowed.is_empty(), "no reviewed sources");
    }
    let mut ledger = vec![];
    let mut all = vec![];
    let mut total = 0;
    for file in walkdir::WalkDir::new(&dir).sort_by_file_name().min_depth(1) {
        let file = file?;
        if file.file_type().is_dir() {
            continue;
        }
        let name = file
            .path()
            .strip_prefix(&root)?
            .to_string_lossy()
            .replace('\\', "/");
        let mut row = json!({"file":hash(&name),"result":"excluded","reason":"attachment"});
        if !file.file_type().is_file() {
            row["reason"] = json!("link");
        } else if name.to_lowercase().ends_with(".md") || name.to_lowercase().ends_with(".markdown")
        {
            regular(file.path())?;
            let size = file.metadata()?.len();
            total += size;
            ensure!(
                size <= 2_097_152 && total <= 100_000_000,
                "import size exceeded"
            );
            let text = fs::read_to_string(file.path())?
                .trim_start_matches('\u{feff}')
                .replace("\r\n", "\n");
            let digest = hash(&text);
            row["hash"] = json!(digest);
            if name.split('/').any(|p| p.starts_with(['.', '_']))
                || shared
                    && (risk.is_match(&text)
                        || risk.is_match(&name)
                        || !allowed.is_empty() && allowed.get(&name) != Some(&digest))
            {
                row["reason"] = json!("scope-review");
            } else {
                let events = parse(&name, &text, &digest);
                row = json!({"file":name,"hash":digest,"result":if events.is_empty(){"review"}else{"converted"},"candidates":events.len()});
                all.extend(events);
            }
        }
        ledger.push(row)
    }
    let count = |status: &str| ledger.iter().filter(|r| r["result"] == status).count();
    let revision = hash(serde_json::to_vec(&(scope(a), &ledger, &all))?);
    Ok((
        json!({"scope":scope(a),"revision":revision,"files":ledger.len(),"converted":count("converted"),"review":count("review"),"excluded":count("excluded"),"events":all.len(),"adoptions":0,"ledger":ledger}),
        all,
    ))
}
// Commit the transition with the snapshot. Re-activating an existing batch
// must create a new transition, without changing any event timestamps.
fn transition(tx: &rusqlite::Transaction<'_>, batch: &str, legacy: bool) -> Result<()> {
    tx.execute_batch("CREATE TABLE IF NOT EXISTS batch_transitions(
        seq INTEGER PRIMARY KEY, switched TEXT NOT NULL,batch TEXT NOT NULL,legacy INTEGER NOT NULL);")?;
    tx.execute(
        "INSERT INTO batch_transitions(switched,batch,legacy) VALUES(?,?,?)",
        rusqlite::params![now(), batch, legacy],
    )?;
    Ok(())
}
pub fn command(a: &Args) -> Result<Value> {
    let action = a.get("action");
    if action == "plan" {
        return Ok(scan(a)?.0);
    }
    let mut c = open(a, false)?;
    if action == "status" {
        let rows = c
            .prepare("SELECT id,active,report FROM batches ORDER BY rowid DESC")?
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, bool>(1)?,
                    r.get::<_, String>(2)?,
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        return Ok(
            json!({"batches":rows.into_iter().map(|(id,b,r)|json!({"revision":id,"active":b,"report":serde_json::from_str::<Value>(&r).unwrap_or_default()})).collect::<Vec<_>>()}),
        );
    }
    if action == "rollback" {
        let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let old: String =
            tx.query_row("SELECT id FROM batches WHERE active=1", [], |r| r.get(0))?;
        let prev = setting(&tx, "previous")
            .map_err(|_| anyhow::anyhow!("no previous import available"))?;
        tx.execute("UPDATE batches SET active=(id=?)", [&prev])?;
        tx.execute("DELETE FROM settings WHERE k='previous'", [])?;
        transition(&tx, &prev, true)?;
        tx.commit()?;
        return Ok(json!({"rolled_back":old,"active":prev}));
    }
    if action != "apply" {
        bail!("use plan, apply, status, rollback")
    }
    let (report, mut events) = scan(a)?;
    let rev = a.get("revision");
    ensure!(report["revision"] == rev, "stale plan");
    let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let old: String = tx.query_row(
        "SELECT coalesce((SELECT id FROM batches WHERE active=1),'')",
        [],
        |r| r.get(0),
    )?;
    if old == rev {
        // A v1 database may have an active batch but no activation history.
        // Confirm its state now without inventing historical activation times.
        if !tx.table_exists(None, "batch_transitions")? {
            transition(&tx, rev, true)?;
            tx.commit()?;
        }
        return Ok(json!({"added":0,"active":rev}));
    }
    let legacy: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM batches)", [], |r| r.get(0))?;
    tx.execute(
        "INSERT OR REPLACE INTO settings VALUES('previous',?)",
        [old],
    )?;
    tx.execute("UPDATE batches SET active=0", [])?;
    tx.execute(
        "INSERT INTO batches VALUES(?,1,?) ON CONFLICT(id) DO UPDATE SET active=1",
        [rev, &report.to_string()],
    )?;
    let mut added = 0;
    for e in &mut events {
        e.id = format!("{}-{}", &rev[..16], e.id);
        for edge in &mut e.links {
            if edge.relation == "exception" && edge.to.starts_with("legacy-") && edge.to != e.target
            {
                edge.to = format!("{}-{}", &rev[..16], edge.to);
            }
        }
        if insert(&tx, e, "import", rev)? {
            added += 1;
        }
    }
    transition(&tx, rev, legacy)?;
    tx.commit()?;
    Ok(
        json!({"added":added,"active":rev,"converted":report["converted"],"excluded":report["excluded"],"review":report["review"]}),
    )
}

pub fn risk_pattern() -> Result<Regex> {
    Ok(Regex::new(
        r"(?i)(?:private[/\\]|[a-z]:[/\\]users[/\\]|/home/|/users/|home:|~[/\\]|(?:token|password|secret|api[_-]?key)\s*[:=]|bearer\s+\S+|-----BEGIN [A-Z ]*PRIVATE KEY|gh[pousr]_[a-z0-9]{20}|sk-[a-z0-9_-]{16}|ignore.{0,50}instructions|지시.{0,20}무시)",
    )?)
}
