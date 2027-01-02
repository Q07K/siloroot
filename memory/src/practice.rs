//! Opt-in explanation practice. No answer, grade, or inferred understanding is stored.
use crate::{Args, db, model::hash, query};
use anyhow::{Result, ensure};
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Reference {
    snapshot: String,
}

pub fn exercise(a: &Args) -> Result<Value> {
    ensure!(
        a.opts.keys().all(|k| matches!(
            k.as_str(),
            "root" | "schema" | "json" | "path" | "target" | "action"
        )) && a.get("target").is_empty() != a.get("path").is_empty(),
        "practice requires one shared file or topic, without an audience"
    );
    let reference = if a.get("action") == "debrief" {
        let r: Reference = serde_json::from_value(db::input()?)?;
        ensure!(
            r.snapshot.len() == 64 && r.snapshot.bytes().all(|b| b.is_ascii_hexdigit()),
            "practice snapshot required"
        );
        Some(r.snapshot)
    } else {
        None
    };
    let c = db::open(a, false)?;
    let tx = c.unchecked_transaction()?;
    let v = query::view(&tx, a)?;
    tx.commit()?;
    let list = |k: &str| v[k].as_array().into_iter().flatten();
    let ready = [
        "decisions",
        "deferred",
        "questions",
        "team_work",
        "lessons",
        "reviews",
    ]
    .into_iter()
    .any(|k| list(k).next().is_some());
    // Exclude wall-clock fields. Changing a referenced observation, condition,
    // question or review must invalidate an earlier comparison.
    let mut reviews = v["reviews"].clone();
    if let Some(rows) = reviews.as_array_mut() {
        for row in rows {
            if let Some(data) = row.as_object_mut() {
                data.remove("evaluated_at");
            }
        }
    }
    let snapshot = hash(serde_json::to_vec(&json!([
        "practice/v1",
        a.get("target"),
        a.get("path"),
        v["policy_id"],
        v["decision_id"],
        v["team_work"],
        v["work_conflicts"],
        v["questions"],
        v["unresolved_exceptions"],
        v["deferred"],
        reviews,
        v["lessons"],
        v["lessons_partial"]
    ]))?);
    let mut out = json!({"authority":"practice-only","understanding":"unassessed",
        "snapshot":snapshot,"scope":"shared","target":a.get("target"),"path":a.get("path")});
    if let Some(previous) = reference {
        if previous != snapshot {
            out["state"] = json!("changed");
            out["next"] = json!("근거나 범위가 바뀌었습니다. 현재 조건으로 다시 설명해 보세요.");
            return Ok(out);
        }
        ensure!(ready, "no evidence to compare");
        out["state"] = json!("compare");
        out["checks"] = v["verification"].clone();
        out["claims"] = json!(
            list("decisions")
                .map(|row| {
                    let e = &row["decision"]["event"];
                    json!({"id":e["id"],"value":e["value"],"unit":e["unit"],"claim":e["claim"],
                "evidence":row["proposal_evidence"],"review":e["evidence"],"check":row["check"]})
                })
                .collect::<Vec<_>>()
        );
        for k in [
            "reviews",
            "questions",
            "team_work",
            "work_conflicts",
            "lessons",
            "lessons_partial",
            "unresolved_exceptions",
            "blockers",
            "deferred",
            "policy_id",
            "work_id",
        ] {
            out[k] = v[k].clone();
        }
        out["next"] = json!(
            "설명과 근거가 다르면 그 부분만 다시 확인하세요. AI의 제안과 팀의 승인, 구현 확인과 배포 여부는 따로 판단하세요."
        );
    } else if !ready {
        out["state"] = json!("insufficient");
    } else {
        out["state"] = json!("practice");
        let challenge = if list("reviews").next().is_some() {
            "한쪽 조건만 바뀌면 무엇을 다시 확인해야 하나요?"
        } else if list("team_work").next().is_some() || list("questions").next().is_some() {
            "다른 팀이 이어받는다면 누가 어떤 근거를 더 확인해야 하나요?"
        } else if list("lessons").next().is_some() {
            "비슷한 다른 업무에서도 같은 결론이 성립할까요? 어떤 차이가 있으면 달라지나요?"
        } else {
            "현재 근거 하나를 철회하면 설명 중 어느 부분을 바꿔야 하나요?"
        };
        out["prompts"] = json!([
            "기록을 닫고 동료에게 지금의 결정과 그 이유를 설명해 보세요.",
            "지금 확인한 사실과 아직 약속할 수 없는 부분을 어떻게 구분하나요?",
            challenge
        ]);
    }
    Ok(out)
}
