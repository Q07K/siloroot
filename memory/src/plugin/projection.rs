//! Conservative preflight for proposed changes. Audit still reads the actual file.
use crate::{Args, db::regular, query};
use anyhow::{Result, ensure};
use serde_json::Value;
use std::fs;

// Simulate only literal file edits whose result is unambiguous. Host tool
// output, search candidates and evidence text are never executable input.
const FILE_LIMIT: usize = 2 * 1024 * 1024;
fn projected(tool: &str, input: &Value, before: &str) -> Option<String> {
    if tool == "apply_patch" {
        return patch(super::patch_input(input), before);
    }
    if tool == "Write" {
        return input["content"]
            .as_str()
            .filter(|s| s.len() <= FILE_LIMIT)
            .map(str::to_owned);
    }
    let changes = match tool {
        "Edit" => std::slice::from_ref(input),
        "MultiEdit" => input["edits"].as_array()?.as_slice(),
        _ => return None,
    };
    if changes.is_empty() || changes.len() > 64 {
        return None;
    }
    let mut body = before.to_owned();
    for edit in changes {
        let old = edit["old_string"].as_str().filter(|s| !s.is_empty())?;
        let new = edit["new_string"].as_str()?;
        let all = edit["replace_all"].as_bool().unwrap_or(false);
        let count = body.matches(old).count();
        if count == 0
            || (count > 1 && !all)
            || new
                .len()
                .checked_mul(count)?
                .checked_add(body.len() - count * old.len())?
                > FILE_LIMIT
        {
            return None;
        }
        body = body.replace(old, new);
    }
    Some(body)
}

pub(super) enum Projection {
    Unavailable,
    Deny(String),
    NoRegression,
}

pub(super) fn guard(a: &Args, msg: &Value, view: &Value) -> Result<Projection> {
    // A non-null check is produced only by the exact signed JSON binding
    // in query::implementation. A manual observation cannot create one.
    let checks = view["decisions"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|row| !row["check"].is_null())
        .map(|row| &row["decision"]["event"])
        .filter(|e| e["conditions"].as_array().is_none_or(Vec::is_empty))
        .collect::<Vec<_>>();
    if checks.is_empty() {
        return Ok(Projection::NoRegression);
    }
    let file = a.root.join(a.get("path"));
    let before = if file.try_exists()? {
        regular(&file)?;
        ensure!(
            file.canonicalize()? == file && file.metadata()?.len() <= FILE_LIMIT as u64,
            "unsafe check"
        );
        fs::read_to_string(file)?
    } else {
        String::new()
    };
    let Some(proposal) = projected(
        msg["tool_name"].as_str().unwrap_or(""),
        &msg["tool_input"],
        &before,
    ) else {
        return Ok(Projection::Unavailable);
    };
    let old = serde_json::from_str::<Value>(&before).ok();
    let Ok(new) = serde_json::from_str::<Value>(&proposal) else {
        return Ok(Projection::Deny(
            "변경 결과가 유효한 JSON이 아니어서 승인 기준을 검증할 수 없습니다.".into(),
        ));
    };
    for event in checks {
        let pointer = event["source"]
            .as_str()
            .unwrap()
            .strip_prefix("json:")
            .unwrap();
        let value = new.pointer(pointer);
        if old.is_some() && value == old.as_ref().and_then(|doc| doc.pointer(pointer)) {
            continue; // Do not force an unrelated edit to repair existing drift.
        }
        if query::json_state(value, event["value"].as_str().unwrap()) != "match" {
            return Ok(Projection::Deny(format!(
                "변경할 값이 승인 기준과 다르거나 누락됩니다. 기준 {} · 위치 {} · 승인값 {}. 파일과 최신 근거를 다시 확인하세요.",
                event["id"], event["source"], event["value"]
            )));
        }
    }
    Ok(Projection::NoRegression)
}

// Project the exact single-file, single-hunk subset. Never guess how the
// host will apply a fuzzy match, a move or a compound patch.
fn patch(raw: &str, before: &str) -> Option<String> {
    if raw.len() > FILE_LIMIT {
        return None;
    }
    let mut lines = raw.lines();
    if lines.next()? != "*** Begin Patch" || lines.next_back()? != "*** End Patch" {
        return None;
    }
    let head = lines.next()?;
    if head.starts_with("*** Add File: ") && before.is_empty() {
        return lines
            .map(|line| line.strip_prefix('+'))
            .collect::<Option<Vec<_>>>()
            .map(|rows| rows.join("\n"));
    }
    if !head.starts_with("*** Update File: ") || lines.next()? != "@@" {
        return None;
    }
    let mut removed = String::from("\n");
    let mut added = String::from("\n");
    for line in lines {
        let (kind, text) = line.split_at_checked(1)?;
        if !matches!(kind, " " | "+" | "-") {
            return None;
        }
        if kind != "+" {
            removed.push_str(text);
            removed.push('\n');
        }
        if kind != "-" {
            added.push_str(text);
            added.push('\n');
        }
    }
    let current = format!(
        "\n{}\n",
        before.replace("\r\n", "\n").trim_end_matches('\n')
    );
    if removed.len() == 1 || current.find(&removed)? != current.rfind(&removed)? {
        return None;
    }
    let result = current.replacen(&removed, &added, 1);
    (result.len() <= FILE_LIMIT).then_some(result)
}

#[test]
fn patch_requires_exact_context_and_a_unique_location() {
    let raw = "*** Begin Patch\n*** Update File: f.json\n@@\n-  2\n+  3\n*** End Patch";
    assert_eq!(patch(raw, "[\r\n  2\r\n]").unwrap().trim(), "[\n  3\n]");
    for body in ["[\n   2\n]", "  2\n  2", "other"] {
        assert!(patch(raw, body).is_none());
    }
    assert!(
        patch(
            &raw.replace("*** End Patch", "*** Delete File: b\n*** End Patch"),
            "  2"
        )
        .is_none()
    );
}
