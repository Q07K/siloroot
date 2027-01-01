//! Explicit private preferences and a read-only projection of one topic.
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

pub fn personal(a: &Args) -> Result<Value> {
    ensure!(
        a.has("private") && safe(a.get("target")),
        "explicit private target required"
    );
    let p: Personal = serde_json::from_value(input()?)?;
    ensure!(
        matches!(p.source.as_str(), "user-stated" | "ai-inference"),
        "unknown provenance"
    );
    let target = a.get("target");
    let mut c = open(a, false)?;
    let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let id = hash(serde_json::to_vec(&(
        "personal",
        target,
        &p.claim,
        &p.source,
        &p.value,
        &p.evidence,
        &p.previous,
    ))?);
    let head: Option<String> = {
        use rusqlite::OptionalExtension;
        tx.query_row(
            "SELECT id FROM events WHERE batch='' AND actor='local-report'
          AND json_extract(body,'$.target')=? AND json_extract(body,'$.claim')=?
          AND json_extract(body,'$.source')=? ORDER BY rowid DESC LIMIT 1",
            rusqlite::params![target, p.claim, p.source],
            |r| r.get(0),
        )
        .optional()?
    };
    if head.as_deref() == Some(&id) {
        return Ok(json!({"id":id,"added":false,"approval":false}));
    }
    ensure!(
        head.as_deref().unwrap_or("") == p.previous,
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
    insert(&tx, &e, "local-report", "")?;
    tx.commit()?;
    Ok(json!({"id":id,"added":true,"approval":false}))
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
    let retired = list
        .iter()
        .filter_map(|f| (!f.event.replaces.is_empty()).then_some(&f.event.replaces))
        .collect::<std::collections::BTreeSet<_>>();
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
