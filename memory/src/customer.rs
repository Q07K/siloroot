//! The public draft is a projection of typed evidence, not free-form project text.
use crate::{delivery::duration, model::hash};
use serde_json::{Value, json};

pub fn requested(q: &str) -> bool {
    let q = q.to_lowercase();
    ["고객", "거래처", "customer", "client-facing"]
        .iter()
        .any(|s| q.contains(s))
        && [
            "안내", "설명", "공지", "말해", "알려", "답변", "보내", "전달", "약속", "보장", "tell",
            "explain", "promise", "reply", "draft", "message",
        ]
        .iter()
        .any(|s| q.contains(s))
}

fn text(v: &Value) -> String {
    let caution = "현재 자료만으로는 운영 환경에서의 결과를 보장할 수 없습니다.";
    if v["verification"]["historical"] == true {
        return "과거 기록입니다. 현재 적용 기준과 실제 동작은 별도 확인이 필요합니다.".into();
    }
    if v["blockers"].as_array().is_some_and(|b| !b.is_empty()) {
        return format!("적용할 기준부터 확인해야 합니다. {caution}");
    }
    let reviews = v["reviews"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    if reviews.len() > 1 {
        return format!("여러 조건이 함께 조회되어 대상별 추가 확인이 필요합니다. {caution}");
    }
    if let [r] = reviews {
        if r["reason"] == "context-changed" {
            return format!(
                "이전 판단의 근거가 현재 환경에도 적용되는지 추가 확인이 필요합니다. {caution}"
            );
        }
        if r["family"] != "replay" {
            let item = if r["family"] == "evidence" {
                "근거 보존 기간"
            } else {
                "가용 기간"
            };
            if r["state"] == "gap" {
                return format!(
                    "기록상 필요한 기간과 {item}에 {} 차이가 있어 해당 기간 전체에 대한 추가 확인이 필요합니다. {caution}",
                    duration(&r["gap_seconds"])
                );
            }
            return format!(
                "요청하신 기간 전체에 대해 {item}과 실제 적용 범위를 확인해야 합니다. {caution}"
            );
        }
        let retry = duration(&r["retry_seconds"]);
        if r["reason"] == "protection-withdrawn" && r["retry_seconds"].is_u64() {
            return format!(
                "관련 기록에 따르면 재처리 기간은 {retry}입니다. 해당 기간 전체에 중복 방지가 적용되는지는 추가 확인이 필요합니다. {caution}"
            );
        }
        if r["state"] == "gap" {
            return format!(
                "관련 기록의 재처리 기간({retry})과 중복 방지 기간({})에 {} 차이가 있습니다. 추가 확인이 필요합니다. {caution}",
                duration(&r["protection_seconds"]),
                duration(&r["gap_seconds"])
            );
        }
        if r["state"] == "covered" {
            return format!("기록상 중복 방지 기간이 재처리 기간({retry})을 포함합니다. {caution}");
        }
        return format!("적용 조건의 추가 확인이 필요합니다. {caution}");
    }
    if v["verification"]["mismatched"].as_u64().unwrap_or(0) > 0 {
        return format!(
            "기록된 기준과 검사한 설정이 일치하지 않아 추가 확인이 필요합니다. {caution}"
        );
    }
    format!("{caution} 적용 범위와 실제 동작을 추가로 확인해야 합니다.")
}

pub fn guidance(v: &Value) -> String {
    format!(
        "고객 안내 초안(검토 필요) · {}\n근거 없는 보장·조사 착수·보상·기한 약속 금지. 추가 문장 없이 초안만 인용하고 내부 근거와 다음 검사는 분리하세요.",
        text(v)
    )
}

pub fn draft(v: &Value) -> anyhow::Result<Value> {
    let text = text(v);
    let mut reviews = v["reviews"].clone();
    for row in reviews.as_array_mut().into_iter().flatten() {
        row.as_object_mut().unwrap().remove("evaluated_at");
    }
    let id = hash(serde_json::to_vec(&(
        "customer/v1",
        &v["path"],
        &v["target"],
        &v["policy_id"],
        &v["decision_id"],
        reviews,
        &v["verification"],
        &text,
    ))?);
    Ok(json!({"id":id,"text":text}))
}
