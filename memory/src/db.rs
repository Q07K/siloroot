use crate::{Args, model::*};
use anyhow::{Result, ensure};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde_json::{Value, json};
use std::{fs, io::Read, path::Path, time::Duration};
pub fn input() -> Result<Value> {
    let mut buf = Vec::new();
    std::io::stdin().take(16_777_217).read_to_end(&mut buf)?;
    ensure!(buf.len() <= 16_777_216, "input limit");
    Ok(serde_json::from_slice(&buf)?)
}
pub fn scope(a: &Args) -> &'static str {
    if a.has("private") {
        "private"
    } else {
        "shared"
    }
}
pub fn regular(p: &Path) -> Result<()> {
    regular_metadata(p.symlink_metadata()?)
}
fn regular_metadata(m: fs::Metadata) -> Result<()> {
    ensure!(m.is_file() && !m.is_symlink(), "unsafe file");
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        ensure!(m.nlink() == 1, "linked file");
    }
    Ok(())
}
pub fn open(a: &Args, init: bool) -> Result<Connection> {
    let dir = a.root.join(".siloroot-memory");
    let file = dir.join(format!("{}.sqlite3", scope(a)));
    if init && !dir.exists() {
        fs::create_dir(&dir)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&dir, fs::Permissions::from_mode(0o700))?;
        }
        fs::write(dir.join(".gitignore"), "*\n")?;
    }
    ensure!(
        dir.symlink_metadata()
            .is_ok_and(|s| s.is_dir() && !s.is_symlink())
            && dir.canonicalize()? == dir,
        "uninitialized or unsafe workspace"
    );
    if file.symlink_metadata().is_ok() {
        regular(&file)?
    } else {
        ensure!(init, "run init first");
    }
    for suffix in ["-journal", "-wal", "-shm"] {
        let f = dir.join(format!("{}.sqlite3{suffix}", scope(a)));
        // SQLite unlinks its journal during commit. Validate a single
        // metadata snapshot and allow Windows a short delete-pending window.
        for attempt in 0..=5 {
            match f.symlink_metadata() {
                Ok(m) => {
                    regular_metadata(m)?;
                    break;
                }
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => break,
                Err(e)
                    if cfg!(windows)
                        && e.kind() == std::io::ErrorKind::PermissionDenied
                        && attempt < 5 =>
                {
                    std::thread::sleep(Duration::from_millis(10))
                }
                Err(e) => return Err(e.into()),
            }
        }
    }
    let c = Connection::open(file)?;
    c.busy_timeout(Duration::from_secs(8))?;
    c.execute_batch("PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL;")?;
    let mut v: i64 = c.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    if init && v == 0 {
        // Two hosts may lazily initialize the first private preference together.
        // Another process can finish schema creation while we wait for this lock.
        c.execute_batch("BEGIN IMMEDIATE")?;
        v = c.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        if v != 0 {
            c.execute_batch("ROLLBACK")?;
        }
    }
    if init && v == 0 {
        let owner = a.get("owner");
        ensure!(
            owner.is_empty() || owner.len() == 64 && owner.bytes().all(|x| x.is_ascii_hexdigit()),
            "bad owner key"
        );
        c.execute_batch("CREATE TABLE settings(k TEXT PRIMARY KEY,v TEXT NOT NULL);
 CREATE TABLE events(id TEXT PRIMARY KEY,body TEXT NOT NULL,actor TEXT NOT NULL,recorded TEXT NOT NULL,effective TEXT NOT NULL,batch TEXT NOT NULL DEFAULT '');
 CREATE TABLE batches(id TEXT PRIMARY KEY,active INTEGER NOT NULL,report TEXT NOT NULL);
 CREATE TABLE edges(id TEXT,relation TEXT,dest TEXT,PRIMARY KEY(id,relation,dest));
 CREATE INDEX incoming ON edges(dest);
 CREATE INDEX targets ON events(json_extract(body,'$.target'));
 CREATE TABLE trace(seq INTEGER PRIMARY KEY,detail TEXT NOT NULL);
 CREATE TABLE receipts(id TEXT PRIMARY KEY);
 PRAGMA user_version=1;")?;
        for (k, v) in [
            ("scope", scope(a)),
            ("owner", owner),
            ("team", a.get("team")),
        ] {
            c.execute("INSERT INTO settings VALUES(?,?)", params![k, v])?;
        }
        c.execute_batch("COMMIT;")?;
    } else {
        ensure!(v == 1, "unsupported storage schema");
    }
    ensure!(setting(&c, "scope")? == scope(a), "scope mismatch");
    if init && a.has("owner") {
        ensure!(
            setting(&c, "owner")? == a.get("owner"),
            "owner already pinned"
        )
    }
    Ok(c)
}
// Hook traces and repeat-suppression receipts are best effort. Never use
// this for user records, approvals, audit reports or reading decisions.
pub fn hook_metadata(
    mut c: Connection,
    write: impl FnOnce(&rusqlite::Transaction<'_>) -> rusqlite::Result<()>,
) -> Result<()> {
    c.busy_timeout(Duration::ZERO)?;
    let attempt = || -> rusqlite::Result<()> {
        let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
        write(&tx)?;
        tx.commit()
    };
    match attempt() {
        Ok(()) => Ok(()),
        Err(err)
            if matches!(
                err.sqlite_error_code(),
                Some(rusqlite::ErrorCode::DatabaseBusy | rusqlite::ErrorCode::DatabaseLocked)
            ) =>
        {
            Ok(())
        }
        Err(err) => Err(err.into()),
    }
}
pub fn setting(c: &Connection, k: &str) -> Result<String> {
    Ok(c.query_row("SELECT v FROM settings WHERE k=?", [k], |r| r.get(0))?)
}
// A recipient may never have stored the proposal as a local event. Resolve
// its evidence from the exact approved payload, never a local ID lookup.
pub fn proposal_evidence(c: &Connection, id: &str) -> Result<String> {
    let proof: Value = serde_json::from_str(&setting(c, &format!("proof/{id}"))?)?;
    proof["payload"]["data"]["proposal"]["evidence"]
        .as_str()
        .map(str::to_owned)
        .ok_or_else(|| anyhow::anyhow!("missing proposal evidence"))
}
pub fn insert(c: &Connection, e: &Event, actor: &str, batch: &str) -> Result<bool> {
    e.validate()?;
    let body = serde_json::to_string(e)?;
    let duplicate: Option<(String, String, String)> = c
        .query_row(
            "SELECT body,actor,batch FROM events WHERE id=?",
            [&e.id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    if let Some(old) = duplicate {
        ensure!(
            old == (body, actor.into(), batch.into()),
            "event id collision"
        );
        return Ok(false);
    }
    let at = now();
    let effective = if e.effective.is_empty() {
        at.clone()
    } else {
        time(&e.effective)?
    };
    c.execute(
        "INSERT INTO events VALUES(?,?,?,?,?,?)",
        params![e.id, body, actor, at, effective, batch],
    )?;
    for l in &e.links {
        c.execute(
            "INSERT INTO edges VALUES(?,?,?)",
            params![e.id, l.relation, l.to],
        )?;
    }
    Ok(true)
}
// A cancelled scheduled successor never takes its predecessor out of force.
// Withdrawing a successor after it took effect does not revive the old rule.
pub fn retired_ids(facts: &[Fact]) -> std::collections::BTreeSet<&String> {
    let mut withdrawn = std::collections::BTreeMap::new();
    for f in facts.iter().filter(|f| f.event.kind == "withdraw") {
        withdrawn.entry(&f.event.replaces).or_insert(&f.effective);
    }
    facts
        .iter()
        .filter(|f| {
            !f.event.replaces.is_empty()
                && !withdrawn
                    .get(&f.event.id)
                    .is_some_and(|t| **t <= f.effective)
        })
        .map(|f| &f.event.replaces)
        .collect()
}
pub fn facts(c: &Connection, known: &str, asof: &str) -> Result<Vec<Fact>> {
    filtered(c, known, asof, None)
}
// Native claims and authority are never narrowed by a text search.
pub fn filtered(
    c: &Connection,
    known: &str,
    asof: &str,
    terms: Option<&[String]>,
) -> Result<Vec<Fact>> {
    filtered_batch(c, known, asof, terms, None)
}
// None uses the live pointer. An explicit empty batch selects only native events.
pub fn filtered_batch(
    c: &Connection,
    known: &str,
    asof: &str,
    terms: Option<&[String]>,
    batch: Option<&str>,
) -> Result<Vec<Fact>> {
    let mut s=c.prepare("SELECT body,actor,recorded,effective FROM events WHERE recorded<=? AND effective<=?
        AND (batch='' OR (batch=coalesce(?4,(SELECT id FROM batches WHERE active=1))
        AND (?3 IS NULL OR EXISTS (SELECT 1 FROM json_each(?3) AS term WHERE instr(lower(events.body), term.value)>0))))
        ORDER BY effective,recorded,id")?;
    let scope = setting(c, "scope")?;
    let mut list = Vec::new();
    let mut rows = s.query(params![
        known,
        asof,
        terms.map(serde_json::to_string).transpose()?,
        batch
    ])?;
    while let Some(r) = rows.next()? {
        list.push(Fact {
            event: serde_json::from_str(&r.get::<_, String>(0)?)?,
            actor: r.get(1)?,
            recorded: r.get(2)?,
            effective: r.get(3)?,
            scope: scope.clone(),
        })
    }
    Ok(list)
}
pub fn historical_batch(c: &Connection, cutoff: &str) -> Result<(String, &'static str)> {
    if !c.table_exists(None, "batch_transitions")? {
        let any: bool = c.query_row("SELECT EXISTS(SELECT 1 FROM batches)", [], |r| r.get(0))?;
        return Ok((String::new(), if any { "unavailable" } else { "none" }));
    }
    let at:Option<String>=c.query_row("SELECT batch FROM batch_transitions WHERE switched<=? ORDER BY switched DESC,seq DESC LIMIT 1",[cutoff],|r|r.get(0)).optional()?;
    if let Some(id) = at {
        let status = if id.is_empty() { "none" } else { "replayed" };
        return Ok((id, status));
    }
    let legacy: bool = c.query_row(
        "SELECT legacy FROM batch_transitions ORDER BY seq LIMIT 1",
        [],
        |r| r.get(0),
    )?;
    Ok((String::new(), if legacy { "unavailable" } else { "none" }))
}
pub fn record(c: &mut Connection, data: Value) -> Result<Value> {
    let rows = if data.is_array() {
        serde_json::from_value::<Vec<Event>>(data)?
    } else {
        vec![serde_json::from_value::<Event>(data)?]
    };
    ensure!(!rows.is_empty(), "empty input");
    let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let mut n = 0;
    for e in &rows {
        ensure!(
            matches!(
                e.kind.as_str(),
                "proposal"
                    | "question"
                    | "observation"
                    | "example"
                    | "inference"
                    | "explanation"
                    | "handoff"
                    | "experience"
                    | "condition"
                    | "report"
            ),
            "unsigned event cannot decide"
        );
        ensure!(
            e.replaces.is_empty() && e.effective.is_empty() && e.legacy_status.is_empty(),
            "reserved decision fields"
        );
        if e.kind == "observation" {
            ensure!(
                !e.revision.is_empty() && !e.subject.is_empty(),
                "observation needs revision and subject"
            );
        }
        if insert(&tx, e, "ai", "")? {
            n += 1;
        }
    }
    tx.commit()?;
    Ok(
        json!({"added":n,"duplicates":rows.len()-n,"ids":rows.iter().map(|e|&e.id).collect::<Vec<_>>() }),
    )
}
pub fn command(a: &Args) -> Result<Value> {
    let mut c = open(a, a.cmd == "init")?;
    match a.cmd.as_str() {
        "record" => record(&mut c, input()?),
        "history" => {
            let all = facts(&c, &now(), "9999")?;
            Ok(json!({"events":all}))
        }
        "rebuild" => {
            c.execute_batch("BEGIN IMMEDIATE; DELETE FROM edges;
 INSERT INTO edges SELECT e.id,json_extract(l.value,'$.relation'),json_extract(l.value,'$.to') FROM events e, json_each(e.body,'$.links') l;
 REINDEX; COMMIT;")?;
            Ok(json!({"rebuilt":true}))
        }
        _ => Ok(json!({"scope":scope(a),"storage":1,"owner":setting(&c,"owner")?})),
    }
}
