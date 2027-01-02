//! Project-local private preferences and a read-only projection of one topic.
use crate::{Args, BUILD, db::*, model::*, query, questions};
use anyhow::{Result, ensure};
use rusqlite::TransactionBehavior;
use serde::Deserialize;
use serde_json::{Value, json};
use std::{fs::OpenOptions, io::Write, path::Path};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Personal {
    claim: String,
    value: String,
    source: String,
    evidence: String,
    #[serde(default)]
    previous: String,
}

pub const RESPONSE: &str = "assistant.response";

/// Only these fields are allowed to cross the boundary. The source event,
/// preview token and the link back to the preference stay on this machine.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Convention {
    preference: String,
    target: String,
    path: String,
    claim: String,
    value: String,
    evidence: String,
}

fn convention(a: &Args) -> Result<Value> {
    let submit = a.get("action") == "propose";
    ensure!(
        submit == a.has("revision"),
        "preview first, then propose with the reviewed revision"
    );
    let d: Convention = serde_json::from_value(input()?)?;
    ensure!(
        (d.target == RESPONSE) == d.path.is_empty(),
        "assistant.response requires an empty path; file conventions require a path"
    );
    let mut private = open(a, false)?;
    let lock = if submit {
        TransactionBehavior::Immediate
    } else {
        TransactionBehavior::Deferred
    };
    let local = private.transaction_with_behavior(lock)?;
    let body: String = local.query_row(
        "SELECT body FROM events WHERE id=?1 AND actor='local-report' AND batch=''
         AND json_extract(body,'$.kind')='preference' AND json_extract(body,'$.source')='user-stated'
         AND json_extract(body,'$.target')=?2 AND NOT EXISTS (
         SELECT 1 FROM events WHERE actor='local-report' AND json_extract(body,'$.replaces')=?1)",
        rusqlite::params![d.preference, a.get("target")],
        |r| r.get(0),
    ).map_err(|_| anyhow::anyhow!("select a current, directly stated preference"))?;
    let source: Event = serde_json::from_str(&body)?;
    let risk = crate::migrate::risk_pattern()?;
    let copies_private = |field: &str, original: &str| {
        let text = original.trim();
        field.trim() == text || (text.chars().count() >= 8 && field.contains(text))
    };
    for field in [&d.target, &d.path, &d.claim, &d.value, &d.evidence] {
        ensure!(
            !field.contains(&source.id)
                && !copies_private(field, &source.evidence)
                && !copies_private(field, &source.value)
                && !field.chars().any(char::is_control)
                && !risk.is_match(field),
            "rewrite the public draft without private references"
        );
    }

    let mut proposal = Event {
        kind: "proposal".into(),
        category: "convention".into(),
        target: d.target,
        claim: d.claim,
        path: d.path,
        value: d.value,
        evidence: d.evidence,
        ..Default::default()
    };
    proposal.id = hash(serde_json::to_vec(&("convention/v1", &proposal))?);
    proposal.validate()?;
    let mut shared = open(
        &Args {
            root: a.root.clone(),
            ..Default::default()
        },
        false,
    )?;
    let project = shared.transaction_with_behavior(lock)?;
    let team = setting(&project, "team")?;
    let owner = setting(&project, "owner")?;
    let revision = hash(serde_json::to_vec(&(
        "convention-review/v1",
        a.root.to_string_lossy(),
        &team,
        &owner,
        &source.id,
        &proposal.id,
    ))?);
    if !submit {
        return Ok(
            json!({"team":team,"proposal":proposal,"revision":revision,"scope":"preview","approval":false}),
        );
    }
    ensure!(
        a.get("revision") == revision,
        "reviewed proposal, source or destination changed"
    );
    let added = insert(&project, &proposal, "ai", "")?;
    // Commit the private sharing request first. It records intent only: if the
    // shared commit fails, retrying this revision reuses both immutable IDs.
    let request = Event {
        id: hash(serde_json::to_vec(&(
            "convention-request/v1",
            &source.id,
            &proposal.id,
        ))?),
        target: source.target,
        subject: source.id,
        kind: "proposal-request".into(),
        claim: "convention".into(),
        value: proposal.id.clone(),
        evidence: "Requested a shared proposal; check the shared event for status".into(),
        links: vec![Edge {
            relation: "related".into(),
            to: proposal.id.clone(),
        }],
        ..Default::default()
    };
    insert(&local, &request, "local-request", "")?;
    local.commit()?;
    project.commit()?;
    Ok(json!({"id":proposal.id,"added":added,"scope":"shared","kind":"proposal","approval":false}))
}

pub fn personal(a: &Args) -> Result<Value> {
    ensure!(a.has("private"), "explicit private target required");
    if a.get("action") == "capture" {
        return host_capture(a);
    }
    ensure!(
        a.opts.keys().all(|k| matches!(
            k.as_str(),
            "private" | "target" | "root" | "json" | "schema" | "revision" | "action"
        )),
        "unsupported personal option"
    );
    if matches!(a.get("action"), "pause" | "resume" | "status") {
        ensure!(
            !a.has("target") && !a.has("revision"),
            "capture setting is project-local"
        );
        if a.get("action") == "status" {
            let ready = a
                .root
                .join(".siloroot-memory/private.sqlite3")
                .try_exists()?;
            let enabled = !ready || automatic_enabled(&open(a, false)?)?;
            return Ok(json!({"scope":"private","automatic":enabled,"initialized":ready}));
        }
        ensure!(
            a.root.join(".siloroot-memory/shared.sqlite3").is_file(),
            "initialize the project first"
        );
        let mut c = open(a, true)?;
        let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
        tx.execute(
            "INSERT OR REPLACE INTO settings (k,v) VALUES ('auto-preferences',?)",
            [a.get("action")],
        )?;
        let automatic = automatic_enabled(&tx)?;
        tx.commit()?;
        return Ok(json!({"scope":"private","automatic":automatic}));
    }
    ensure!(safe(a.get("target")), "explicit private target required");
    match a.get("action") {
        "preview" | "propose" => return convention(a),
        "" if !a.has("revision") => (),
        _ => anyhow::bail!("unsupported personal action"),
    }
    let p: Personal = serde_json::from_value(input()?)?;
    ensure!(
        matches!(p.source.as_str(), "user-stated" | "ai-inference"),
        "unknown provenance"
    );
    let target = a.get("target");
    let mut c = open(a, false)?;
    let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let (id, added) = write_preference(&tx, target, p, false)?;
    tx.commit()?;
    Ok(json!({"id":id,"added":added,"scope":"private","approval":false}))
}

fn automatic_enabled(c: &rusqlite::Connection) -> Result<bool> {
    Ok(c.query_row(
        "SELECT coalesce((SELECT v FROM settings WHERE k='auto-preferences'),'resume')='resume'",
        [],
        |r| r.get(0),
    )?)
}

/// A host can recognize an explicit work preference beyond the fixed
/// vocabulary. Keep this interpretation on its own, unconfirmed branch.
fn host_capture(a: &Args) -> Result<Value> {
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Summary {
        claim: String,
        value: String,
    }
    let host = a.get("host");
    ensure!(
        matches!(host, "claude" | "codex")
            && a.opts.keys().all(|k| matches!(
                k.as_str(),
                "host" | "private" | "root" | "action" | "schema" | "json"
            )),
        "invalid capture options"
    );
    ensure!(
        a.root.join(".siloroot-memory/shared.sqlite3").is_file(),
        "initialize the project first"
    );
    let Summary { claim, value } = serde_json::from_value(input()?)?;
    let risk = crate::migrate::risk_pattern()?;
    ensure!(
        safe(&claim)
            && claim.len() <= 80
            && !claim.contains(['/', '@'])
            && !risk.is_match(&claim)
            && !value.trim().is_empty()
            && value.chars().count() <= 160
            && !value.chars().any(char::is_control)
            && !risk.is_match(&value)
            && !value.contains("://")
            && !value.contains('@'),
        "provide a short, non-sensitive work preference"
    );
    let mut c = open(a, true)?;
    let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
    if !automatic_enabled(&tx)? {
        return Ok(json!({"automatic":false,"scope":"private","added":false,"approval":false}));
    }
    let report = Personal {
        claim,
        value: value.trim().to_string(),
        source: "ai-inference".into(),
        evidence: format!("host report · {}", crate::plugin::reporting_host(host)),
        previous: String::new(),
    };
    let (_, added) = write_preference(&tx, "work-style", report, true)?;
    tx.commit()?;
    Ok(
        json!({"automatic":true,"added":added,"scope":"private","source":"ai-inference","approval":false}),
    )
}

/// The hook receives only counts. No previous statement, private ID or
/// conversation is passed to a host or written to a shared trace.
pub fn capture(root: &Path, host: &str, items: crate::preference::Items) -> Result<Option<usize>> {
    let mut private = Args {
        root: root.to_owned(),
        ..Default::default()
    };
    private.opts.insert("private".into(), "true".into());
    let mut c = open(&private, true)?;
    let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
    if !automatic_enabled(&tx)? {
        return Ok(None);
    }
    let mut added = 0;
    let reported = crate::plugin::reporting_host(host);
    for (claim, value) in items {
        let p = Personal {
            claim: claim.into(),
            value,
            source: "user-stated".into(),
            evidence: format!("explicit preference · {reported}/UserPromptSubmit"),
            previous: String::new(),
        };
        let (_, fresh) = write_preference(&tx, "response-style", p, true)?;
        added += usize::from(fresh);
    }
    tx.commit()?;
    Ok(Some(added))
}

// Compare and append under the same writer lock across hosts. Manual
// edits still need an exact predecessor ID and reject stale writes.
fn write_preference(
    tx: &rusqlite::Transaction<'_>,
    target: &str,
    mut p: Personal,
    automatic: bool,
) -> Result<(String, bool)> {
    use rusqlite::OptionalExtension;
    let current: Option<(String, bool)> = tx.query_row(
        "SELECT id,json_extract(body,'$.value')=?4 FROM events WHERE batch='' AND actor='local-report'
         AND json_extract(body,'$.target')=?1 AND json_extract(body,'$.claim')=?2
         AND json_extract(body,'$.source')=?3 ORDER BY rowid DESC LIMIT 1",
        rusqlite::params![target, p.claim, p.source, p.value],
        |r| Ok((r.get(0)?, r.get(1)?)),
    ).optional()?;
    let head = current.as_ref().map(|(id, _)| id.as_str());
    if automatic {
        if let Some((id, true)) = &current {
            return Ok((id.clone(), false));
        }
        p.previous = head.unwrap_or_default().to_owned();
    }
    let id = hash(serde_json::to_vec(&(
        "personal",
        target,
        &p.claim,
        &p.source,
        &p.value,
        &p.evidence,
        &p.previous,
    ))?);
    if head == Some(id.as_str()) {
        return Ok((id, false));
    }
    ensure!(
        head.unwrap_or("") == p.previous,
        "check the current preference and supply previous"
    );
    let e = Event {
        id: id.clone(),
        kind: "preference".into(),
        target: target.into(),
        claim: p.claim,
        source: p.source,
        value: p.value,
        evidence: p.evidence,
        replaces: p.previous,
        ..Default::default()
    };
    insert(tx, &e, "local-report", "")?;
    Ok((id, true))
}

// Data is always indented and line breaks are normalized. A copied remark
// cannot create another heading, HTML element, or active Markdown link.
fn field(md: &mut String, key: &str, value: &str) {
    if value.is_empty() {
        return;
    }
    md.push_str("    ");
    md.push_str(key);
    md.push_str(" · ");
    md.push_str(&value.split_whitespace().collect::<Vec<_>>().join(" "));
    md.push('\n');
}

pub fn export(a: &Args) -> Result<Value> {
    let target = a.get("target");
    ensure!(
        safe(target)
            && a.opts.keys().all(|k| matches!(
                k.as_str(),
                "root" | "target" | "out" | "private" | "json" | "schema"
            )),
        "export needs one current target"
    );
    let path = Path::new(a.get("out"));
    ensure!(
        path.extension().is_some_and(|x| x == "md"),
        "specify a new .md file"
    );
    let mut c = open(a, false)?;
    let tx = c.transaction()?;
    let view = query::view(&tx, a)?;
    let at = now();
    let list = facts(&tx, &at, &at)?;
    let mut md = format!(
        "# SiloRoot · {target}\n\n읽기 전용 사본 · {} · {BUILD} · {at}\n\n다시 가져온 사본은 자동 승인되지 않습니다. 미결과 구현 상태는 이후 변경될 수 있습니다.\n\n",
        scope(a)
    );
    field(&mut md, "판정", view["decision_id"].as_str().unwrap());
    field(&mut md, "차단 사유", &view["blockers"].to_string());
    let retired = crate::db::retired_ids(&list);
    let mut count = 0;
    for f in &list {
        let e = &f.event;
        let linked = view["decisions"]
            .as_array()
            .unwrap()
            .iter()
            .any(|d| d["decision"]["event"]["id"] == e.id);
        if e.target != target && !linked {
            continue;
        }
        let label = match e.kind.as_str() {
            "adopt" | "defer" if retired.contains(&e.id) => "효력이 끝난 이전 결정",
            "adopt" if !e.work_state.is_empty() => "팀 검토 업무 · 정책과 별도",
            "adopt" if e.advisory() => "팀 검토 경험·지식 · 적용 미확인",
            "adopt" => "팀 채택",
            "defer" => "팀 보류",
            "withdraw" => "팀 철회",
            "candidate" if e.category == "exception" => "원문 예외 후보 · 미승인",
            "candidate" => "원문 후보 · 미승인",
            "preference" if retired.contains(&e.id) => "이전 개인 기록",
            "preference" => "개인 기록 · 출처 미검증",
            "question" | "question.answer" | "question.resolve" | "question.withdraw"
            | "question.reopen" => continue,
            _ => "작업 기록 · 미승인",
        };
        count += 1;
        md.push_str(&format!("\n## {label}\n\n"));
        for (k, v) in [
            ("종류", &e.kind),
            ("대상", &e.target),
            ("명제", &e.claim),
            ("담당", &e.owner),
            ("업무 상태", &e.work_state),
            ("내용", &e.value),
            ("단위", &e.unit),
            ("근거", &e.evidence),
            ("출처", &e.source),
            ("당시 문서 상태", &e.legacy_status),
            ("파일", &e.path),
            ("버전", &e.revision),
            ("기록자", &f.actor),
            ("효력 시점", &f.effective),
            ("사건", &e.id),
            ("이전 사건", &e.replaces),
            ("관련 사건", &e.subject),
            ("다음 검사", &e.next),
        ] {
            field(&mut md, k, v);
        }
        if !e.conditions.is_empty() {
            field(&mut md, "조건", &e.conditions.join(", "));
        }
        for edge in &e.links {
            field(&mut md, &edge.relation, &edge.to);
        }
        if f.actor.starts_with("owner:") {
            let proof: Value = serde_json::from_str(&setting(&tx, &format!("proof/{}", e.id))?)?;
            if let Some(reason) = proof["payload"]["data"]["proposal"]["evidence"].as_str() {
                field(&mut md, "원래 제안 근거", reason);
            }
        }
    }
    for q in questions::list(&tx, target)? {
        count += 1;
        md.push_str(if q.open() {
            "\n## 미결 질문\n\n"
        } else {
            "\n## 종료된 질문 · AI 보고\n\n"
        });
        field(&mut md, "상태", q.state);
        field(&mut md, "질문 ID", &q.question.id);
        field(&mut md, "내용", &q.question.value);
        field(&mut md, "이유", &q.question.evidence);
        field(&mut md, "기록 근거", &q.origin_evidence);
        field(&mut md, "당시 검사 제안", &q.question.next);
        if let Some(change) = q.latest {
            field(&mut md, "최근 보고", &change.value);
            field(&mut md, "근거", &change.evidence);
        }
    }
    ensure!(count > 0, "unknown target");
    tx.commit()?;
    let mut opts = OpenOptions::new();
    opts.create_new(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut file = opts.open(path)?;
    file.write_all(md.as_bytes())?;
    file.sync_all()?;
    Ok(
        json!({"scope":scope(a),"target":target,"items":count,"approval":false,"decision_id":view["decision_id"],"sha256":hash(&md)}),
    )
}
