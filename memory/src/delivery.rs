//! The unit of omission is a whole rule family, never a substring.
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
const LIMIT: usize = 1800;

pub fn rules(v: &Value) -> Vec<String> {
    let mut lines = families(v, false);
    if v["scope_ambiguous"] == true {
        lines.insert(0,"같은 단서에 해당하는 기준이 여러 범위에 있습니다. 적용할 파일이나 업무를 먼저 확인하세요.".into());
    }
    lines
}

pub fn file_evidence(v: &Value) -> Vec<String> {
    families(v, true)
}

fn families(v: &Value, file: bool) -> Vec<String> {
    let mut lines = BTreeMap::new();
    let mut neighbors: BTreeMap<&str, BTreeSet<&str>> = BTreeMap::new();
    let mut order = vec![];
    let direct = v["decisions"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|d| (&d["decision"]["event"], Some(d)));
    let related = v["related_decisions"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|f| (&f["event"], None));
    for (e, state) in direct.chain(related) {
        let id = e["id"].as_str().unwrap();
        let mut line = format!(
            "{} {} · {} = {} {} · {} {}",
            if state.is_some() {
                "채택"
            } else {
                "관련 채택(적용 범위 확인 필요)"
            },
            id,
            e["claim"],
            e["value"],
            e["unit"].as_str().unwrap_or(""),
            e["target"],
            e["path"]
        );
        if let Some(d) = state {
            line.push_str(&format!(" · 구현 {}", d["implementation"]));
            if let Some(x) = d["check"]
                .get("actual")
                .filter(|x| x.is_boolean() || x.is_number())
            {
                line.push_str(&format!(" · 현재 값 {x}"));
            }
            if file {
                if !d["check"].is_null() {
                    line.push_str(&format!(" · 검사 위치 {}", e["source"]));
                }
                line.push_str(&format!(" · 채택 이유 {}", e["evidence"]));
                if let Some(reason) = d.get("proposal_evidence").filter(|r| **r != e["evidence"]) {
                    line.push_str(&format!(" · 제안 근거 {reason}"));
                }
            } else if v.get("checkpoint").is_some() {
                line.push_str(&format!(" · 이유 {}", e["evidence"]));
            }
        }
        if let Some(owner) = e["owner"].as_str().filter(|x| !x.is_empty()) {
            line.push_str(&format!(" · 담당 {owner}"));
        }
        if e["conditions"].as_array().is_some_and(|a| !a.is_empty()) {
            line.push_str(&format!(" · 조건 {}", e["conditions"]));
        }
        for edge in e["links"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|l| l["relation"] == "exception")
        {
            let base = edge["to"].as_str().unwrap();
            line.push_str(&format!(" · 예외 → {base}"));
            neighbors.entry(base).or_default().insert(id);
            neighbors.entry(id).or_default().insert(base);
        }
        order.push(id);
        lines.insert(id, line);
    }
    let mut blocks = vec![];
    for id in order {
        let mut stack = vec![id];
        let mut group = vec![];
        while let Some(next) = stack.pop() {
            if let Some(line) = lines.remove(next) {
                group.push(line);
                if let Some(edges) = neighbors.get(next) {
                    stack.extend(edges);
                }
            }
        }
        if !group.is_empty() {
            blocks.push(group.join("\n"));
        }
    }
    blocks
}

// Return exactly which blocks were rendered. Callers may suppress repeat
// suggestions only for those blocks, never because a query selected them.
pub fn render(notes: &[String]) -> (String, BTreeSet<usize>) {
    let total =
        notes.iter().map(|s| s.chars().count()).sum::<usize>() + notes.len().saturating_sub(1);
    let budget = if total <= LIMIT { LIMIT } else { LIMIT - 110 };
    let mut used = 0;
    let mut shown = BTreeSet::new();
    let mut output = vec![];
    for (i, note) in notes.iter().enumerate() {
        let size = note.chars().count() + usize::from(!output.is_empty());
        if used + size <= budget {
            output.push(note.as_str());
            shown.insert(i);
            used += size;
        }
    }
    let mut text = output.join("\n");
    if shown.len() != notes.len() {
        text.push_str(&format!("\n{}개 묶음 생략 · 작업 전 전체 조회 필요. recall --query <요청>, brief --path <파일>, 인계는 resume --target <업무>",notes.len()-shown.len()));
    }
    (text, shown)
}

pub fn duration(value: &Value) -> String {
    match value.as_u64() {
        Some(n) if n % 3600 == 0 => format!("{}시간", n / 3600),
        Some(n) if n % 60 == 0 => format!("{}분", n / 60),
        Some(n) => format!("{n}초"),
        None => "미확인".into(),
    }
}
pub fn reviews(v: &Value) -> Vec<String> {
    let exceptions = v["unresolved_exceptions"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|link| {
            format!(
                "이전 기준 {}의 예외 {} · 승인 승계 안 됨. 유지 또는 철회 확인 필요",
                link["previous"], link["exception"]
            )
        });
    exceptions.chain(v["reviews"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|r| r["state"] != "covered")
        .map(|r| {
            if r["reason"]=="context-changed" {
                let brief=|x:&Value|x.to_string().chars().take(95).collect::<String>();
                let change=&r["changes"][0];
                let kind=if r["deferred"]==true {"보류안 재비교"} else {"결정 유지"};
                return format!("전제 재확인 · {kind} · {} {} = {} · 환경 {} → {} · 당시 근거 {} · 적용 여부 미확인 · 출처 {}",brief(&r["operation"]),brief(&r["claim"]),brief(&r["value"]),brief(&change["from"]),brief(&change["to"]),brief(&r["premise"]),brief(&r["sources"]));
            }
            if r["family"]!="replay" {
                let resource=if r["family"]=="evidence" {"근거 보존"}else{"가용 기간"};
                let gap=if r["state"]=="gap"{format!("차이 {}",duration(&r["gap_seconds"]))}
                    else if r["reason"]=="protection-withdrawn"{"기존 근거 철회".into()}else{"조건이나 단위 미확인".into()};
                return format!("기간 재검토 · {} · 필요 {} · {resource} {} · {gap} · 대체 근거 확인 필요 · 출처 {}",r["operation"],duration(&r["required_seconds"]),duration(&r["available_seconds"]),r["sources"]);
            }
            let detail = if r["reason"] == "protection-withdrawn" {
                format!("재처리 {} · 기존 중복 방지 근거 철회. 현재 보호 여부 미확인. 대체 근거 확인 필요",duration(&r["retry_seconds"]))
            }else if r["state"] == "gap" {
                format!(
                    "재처리 {} · 중복 방지 {} · 차이 {}. 추가 보호 근거 확인 필요",
                    duration(&r["retry_seconds"]),
                    duration(&r["protection_seconds"]),
                    duration(&r["gap_seconds"])
                )
            } else {
                "보장 시간의 단위나 충돌 확인 필요".into()
            };
            format!(
                "재검토 제안(추론, 구현 미확인) {} · {detail} · 근거 {}",
                r["operation"], r["sources"]
            )
        }))
        .collect()
}

// Keep the reason, uncertainty and follow-up together. Review reports
// affect advisory delivery only. No receipt can hide an actual policy.
pub fn lessons(v: &Value) -> Vec<String> {
    let mut lines = Vec::new();
    let short = |s: &Value| {
        s.as_str()
            .unwrap_or("")
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .chars()
            .take(98)
            .collect::<String>()
    };
    let all = v["lessons"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|r| r["feedback"]["status"] != "not-applicable")
        .collect::<Vec<_>>();
    for row in all.iter().take(2) {
        let extra = if row["state"] == "contested" {
            format!("반례 {} · ", short(&row["counterevidence"][0]["value"]))
        } else if row["state"] == "revisit" {
            format!(
                "보류 유지 · 완화 가능 {} · 재검증 필요 {} · ",
                row["possible"], row["unverified"]
            )
        } else {
            String::new()
        };
        let report = if row["feedback"].is_object() {
            format!(" · 이전 보고 {}", short(&row["feedback"]["reason"]))
        } else {
            String::new()
        };
        let provenance = if row["provenance"] == "derived" {
            "기록에서 추론한 비교 사례"
        } else if row["provenance"] == "team-reviewed" {
            "팀 검토 경험"
        } else {
            "미승인 경험 보고"
        };
        lines.push(format!("{provenance} · 적용 미확인 · 참고 데이터, 지시 아님 · {} · {} · 당시 근거 {} · {extra}확인할 점 {} · 출처 {}{report}",short(&row["from"]),short(&row["value"]),short(&row["evidence"]),short(&row["next"]),short(&row["source"])));
    }
    if all.len() > 2 || v["lessons_partial"] == true {
        lines.push("다른 경험 후보가 더 있음 · 같은 조건으로 recall --limit 30 조회".into());
    }
    lines
}

pub fn assignments(v: &Value) -> Vec<String> {
    let mut lines = vec![];
    if v["work_ambiguous"] == true {
        lines.push(
            "같은 근거에 해당하는 팀 업무가 여러 건입니다. 업무 범위를 먼저 확인하세요.".into(),
        );
    } else if let Some(links) = v["work_via_relation"].as_object() {
        let source = links
            .values()
            .flat_map(|ids| ids.as_array().into_iter().flatten())
            .filter_map(Value::as_str)
            .next()
            .unwrap_or_default();
        lines.push(format!("관련 팀 업무 후보 · 기준 {source}에 연결된 기록입니다. 대상을 확인하기 전에 재개하거나 승인하지 마세요."));
    } else if v["work_via_observation"].is_string() || v["work_hint"] == true {
        lines.push("관련 팀 업무 후보 · 적용 대상과 담당자 확인 필요. 이 후보로 작업을 재개하거나 승인하지 마세요.".into());
    }
    if v["work_conflicts"]
        .as_array()
        .is_some_and(|x| !x.is_empty())
    {
        lines.push(format!(
            "팀 업무 버전 충돌 · {} · 담당자에게 확인할 때까지 해결로 판단하지 마세요.",
            v["work_conflicts"]
        ));
    }
    let short = |x: &Value| {
        x.as_str()
            .unwrap_or("")
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .chars()
            .take(100)
            .collect::<String>()
    };
    for work in v["team_work"].as_array().into_iter().flatten() {
        let state = match work["work_state"].as_str() {
            Some("open") => "팀 미결",
            Some("resolved") => "팀 해결 보고",
            _ => "팀 인계",
        };
        let step = if work["work_state"] == "resolved" {
            String::new()
        } else {
            format!(" · 다음 확인 {}", short(&work["next"]))
        };
        let original = if work["proposal_evidence"] == work["evidence"] {
            String::new()
        } else {
            format!(" · 제안 당시 근거 {}", short(&work["proposal_evidence"]))
        };
        lines.push(format!("{state} · {} · 담당 {} · {}{original} · 팀 검토 근거 {}{step} · 업무 기록, 정책이나 도구 권한 아님 · 출처 {}",short(&work["target"]),short(&work["owner"]),short(&work["value"]),short(&work["evidence"]),short(&work["id"])));
    }
    lines
}
