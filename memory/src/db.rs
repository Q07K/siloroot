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
// Only imported candidates are narrowed by text. SQLite holds the compiled
// literal search for this statement's constant parameter, never for a later
// request. Matching operates on the same serialized bytes as the prior
// instr(lower(body), term), including punctuation and comma variants.
fn register_import_search(c: &Connection) -> rusqlite::Result<()> {
    use rusqlite::functions::FunctionFlags;
    type BuildError = Box<dyn std::error::Error + Send + Sync>;
    c.create_scalar_function(
        "sr_import_match",
        2,
        FunctionFlags::SQLITE_UTF8
            | FunctionFlags::SQLITE_DETERMINISTIC
            | FunctionFlags::SQLITE_DIRECTONLY,
        |ctx| {
            let matcher =
                ctx.get_or_create_aux(0, |raw| -> std::result::Result<_, BuildError> {
                    let needles: Vec<String> = serde_json::from_str(raw.as_str()?)?;
                    // SQLite lower() folds ASCII only. An uppercase ASCII needle
                    // could never match a folded body. Callers normally fold first.
                    let patterns = needles
                        .iter()
                        .filter(|s| !s.bytes().any(|b| b.is_ascii_uppercase()));
                    Ok(aho_corasick::AhoCorasick::builder()
                        .ascii_case_insensitive(true)
                        .build(patterns)?)
                })?;
            let body = ctx
                .get_raw(1)
                .as_str()
                .map_err(|e| rusqlite::Error::UserFunctionError(e.into()))?;
            Ok(matcher.is_match(body.as_bytes()))
        },
    )
}

#[test]
fn imported_search_agrees_with_literal_sql_and_changes_with_the_query() {
    let c = Connection::open_in_memory().unwrap();
    register_import_search(&c).unwrap();
    let mut s=c.prepare("SELECT sr_import_match(?1,?2), EXISTS(SELECT 1 FROM json_each(?1) AS term WHERE instr(lower(?2),term.value)>0)").unwrap();
    for terms in [
        json!([]),
        json!([""]),
        json!(["권한", "search", "3,000"]),
        json!(["+", ".*", "[id]"]),
        json!(["요청", "Á", "aB"]),
        json!(["ä", "β", "긴 문장"]),
        json!(["search", "other"]),
    ] {
        for body in [
            "",
            "요청과 권한",
            "SEaRCH",
            "3,000",
            "src/[id].json",
            "a+b",
            "aB",
            "Á",
            "Ä",
            "Β",
            "긴 문장",
            "other",
        ] {
            let (new, old): (bool, bool) = s
                .query_row(params![terms.to_string(), body], |row| {
                    Ok((row.get(0)?, row.get(1)?))
                })
                .unwrap();
            assert_eq!(new, old, "{terms} in {body}");
        }
    }
}

fn checked_path(dir: &Path, name: &str, create: bool) -> Result<std::path::PathBuf> {
    let file = dir.join(format!("{name}.sqlite3"));
    ensure!(
        dir.symlink_metadata()
            .is_ok_and(|s| s.is_dir() && !s.is_symlink())
            && dir.canonicalize()? == dir,
        "uninitialized or unsafe workspace"
    );
    if file.symlink_metadata().is_ok() {
        regular(&file)?
    } else {
        ensure!(create, "run init first");
    }
    for suffix in ["-journal", "-wal", "-shm"] {
        let f = dir.join(format!("{name}.sqlite3{suffix}"));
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
    Ok(file)
}

fn connect(dir: &Path, name: &str, create: bool) -> Result<Connection> {
    let file = checked_path(dir, name, create)?;
    let mut flags = rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE;
    if create {
        flags |= rusqlite::OpenFlags::SQLITE_OPEN_CREATE;
    }
    Ok(Connection::open_with_flags(file, flags)?)
}

// Read the existing diagnostic tail without initializing a database or
// treating an invocation as proof that a host is configured or still active.
pub(crate) fn hook_activity(a: &Args) -> Result<Value> {
    let path = checked_path(&a.root.join(".siloroot-memory"), "shared", false)?;
    let db = Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    db.busy_timeout(Duration::ZERO)?;
    db.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON;")?;
    ensure!(setting(&db, "scope")? == "shared", "invalid trace");
    let mut stmt = db.prepare("SELECT seq,detail FROM trace ORDER BY seq DESC LIMIT 500")?;
    let mut rows = stmt.query([])?;
    let mut hosts = serde_json::Map::new();
    while let Some(row) = rows.next()? {
        let v: Value = serde_json::from_str(&row.get::<_, String>(1)?)?;
        let Some((host, event)) = v["command"].as_str().and_then(|s| s.split_once('/')) else {
            continue;
        };
        if !matches!(host, "codex" | "claude" | "novifex")
            || !matches!(
                event,
                "UserPromptSubmit" | "PreToolUse" | "PostToolUse" | "SessionStart"
            )
            || hosts.contains_key(host)
        {
            continue;
        }
        hosts.insert(host.into(),json!({"event":event,"sequence":row.get::<_,i64>(0)?,"same_build":v["build"]==crate::BUILD}));
    }
    Ok(
        json!({"status":if hosts.is_empty(){"not_observed"}else{"observed"},"recent":hosts,"window":500}),
    )
}

// Transient display hints must not force a sync of the shared log or
// compete with another agent's approvals. Never change durability for the
// actual workspace. If this file is missing or damaged, show the full text.
pub(crate) fn read_hints(a: &Args, create: bool) -> Result<Connection> {
    let c = connect(&a.root.join(".siloroot-memory"), "read-hints", create)?;
    c.busy_timeout(Duration::ZERO)?;
    c.execute_batch("PRAGMA trusted_schema=OFF;")?;
    let tag: i64 = c.query_row("PRAGMA application_id", [], |r| r.get(0))?;
    if tag == 0 && create {
        ensure!(
            !c.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_schema)", [], |r| r
                .get::<_, bool>(0))?,
            "unexpected hint database"
        );
    } else {
        ensure!(tag == 0x53524831, "unknown hint database");
    }
    c.execute_batch("PRAGMA journal_mode=MEMORY; PRAGMA synchronous=OFF;")?;
    if tag == 0 {
        c.execute_batch("BEGIN IMMEDIATE; CREATE TABLE read_hints(slot TEXT PRIMARY KEY, digest TEXT NOT NULL, sent INTEGER NOT NULL); PRAGMA application_id=0x53524831; COMMIT")?;
    }
    Ok(c)
}

pub fn open(a: &Args, init: bool) -> Result<Connection> {
    let dir = a.root.join(".siloroot-memory");

    if init && !dir.exists() {
        fs::create_dir(&dir)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&dir, fs::Permissions::from_mode(0o700))?;
        }
        fs::write(dir.join(".gitignore"), "*\n")?;
    }
    let c = connect(&dir, scope(a), init)?;
    register_import_search(&c)?;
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
    let mut s = c.prepare(
        "SELECT body,actor,recorded,effective FROM events WHERE recorded<=? AND effective<=?
        AND (batch='' OR (batch=coalesce(?4,(SELECT id FROM batches WHERE active=1))
        AND (?3 IS NULL OR (?3!='[]' AND sr_import_match(?3,body)))))
        ORDER BY effective,recorded,id",
    )?;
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
