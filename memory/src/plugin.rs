use crate::{Args, BUILD, db::*, locate, model::*, query};
use anyhow::Result;
use serde_json::{Value, json};
use std::{collections::BTreeSet, env, fs, path::Path};
pub fn registration() -> &'static str {
    let Some(dir) = env::var_os("CODEX_HOME") else {
        return "unknown";
    };
    let Ok(text) = fs::read_to_string(Path::new(&dir).join("config.toml")) else {
        return "unknown";
    };
    let mut in_plugin = false;
    let mut enabled = 0;
    let mut ours = false;
    let mut active = false;
    for line in text.lines().map(str::trim) {
        if line.starts_with('[') {
            in_plugin = line.starts_with("[plugins.") && line.contains("siloroot");
            ours = line.contains("siloroot-memory@siloroot-memory");
        } else if in_plugin && line.replace(' ', "") == "enabled=true" {
            enabled += 1;
            active |= ours;
        }
    }
    if enabled > 1 {
        "duplicate"
    } else if enabled == 1 && active {
        "single-configured"
    } else {
        "unknown"
    }
}
fn paths(v: &Value, cwd: &Path, root: &Path) -> Result<BTreeSet<String>> {
    let input = &v["tool_input"];
    let raw = input
        .as_str()
        .or_else(|| input["patch"].as_str())
        .or_else(|| input["command"].as_str())
        .or_else(|| input["input"].as_str())
        .unwrap_or("");
    let mut files = BTreeSet::new();
    let names = raw
        .lines()
        .filter_map(|l| {
            [
                "*** Add File: ",
                "*** Update File: ",
                "*** Move to: ",
                "*** Delete File: ",
            ]
            .iter()
            .find_map(|prefix| l.strip_prefix(prefix))
        })
        .chain(input["file_path"].as_str());
    for name in names {
        let file = cwd.join(name.trim());
        let mut base = file.as_path();
        while !base.exists() {
            base = base.parent().ok_or_else(|| anyhow::anyhow!("outside"))?;
        }
        let full = base.canonicalize()?.join(file.strip_prefix(base)?);
        if let Ok(p) = full.strip_prefix(root) {
            let s = p.to_string_lossy().replace('\\', "/");
            let s = s.trim_end_matches('/');
            if safe(s) && !s.starts_with('.') {
                files.insert(s.into());
            }
        }
    }
    Ok(files)
}
pub fn hook(host: &str, v: Value) -> Result<Value> {
    let event = v["hook_event_name"].as_str().unwrap_or("");
    let Some(dir) = v["cwd"].as_str() else {
        return Ok(Value::Null);
    };
    let cwd = Path::new(dir);
    let root = locate(cwd)?;
    if !root.join(".siloroot-memory/shared.sqlite3").is_file() {
        return Ok(Value::Null);
    }
    let mut a = Args {
        root,
        cmd: format!("{host}/{event}"),
        ..Default::default()
    };
    let mut notes = vec![];
    let mode = if host == "codex" {
        registration()
    } else {
        "unknown"
    };
    if event == "SessionStart" {
        notes.push(format!("SiloRoot Rust {BUILD} · {mode} · {}. 작업 전 brief --path <file> 또는 recall --query <terms> 사용. 후보는 참고 근거임. 의미 있는 제안과 인계만 record로 저장. 승인 키 접근 금지.",env::current_exe()?.display()));
    } else if event == "UserPromptSubmit" {
        let q = v["prompt"].as_str().unwrap_or("").trim();
        if q.is_empty() || q.starts_with('/') || q.len() > 1800 {
            return Ok(Value::Null);
        }
        a.opts.insert("query".into(), q.into());
        let r = query::command(&a)?;
        for x in r["reconsider"].as_array().into_iter().flatten().take(2) {
            notes.push(format!(
                "재검토 후보 {} · 변경 {} · 확인 필요 {}",
                x["subject"], x["changed"], x["remaining"]
            ));
        }
        for d in r["decisions"].as_array().into_iter().flatten().take(3) {
            let e = &d["decision"]["event"];
            notes.push(format!(
                "채택 {} · {} · {} · 구현 {}",
                e["id"], e["claim"], e["value"], d["implementation"]
            ));
        }
        for f in r["candidates"].as_array().into_iter().flatten().take(3) {
            let e = &f["event"];
            notes.push(format!(
                "참고 후보 {} · {} · {}",
                e["id"], e["target"], e["claim"]
            ));
        }
    } else if event == "PreToolUse" || event == "PostToolUse" {
        for path in paths(&v, cwd, &a.root)? {
            a.opts.insert("path".into(), path.clone());
            if event == "PostToolUse" {
                let c = open(&a, false)?;
                let revision = fs::read(a.root.join(&path))
                    .map(hash)
                    .unwrap_or_else(|_| "absent".into());
                let id = hash(format!(
                    "{host}:{path}:{revision}:{}:{}",
                    v["session_id"], v["tool_use_id"]
                ));
                let e = Event {
                    id,
                    kind: "report".into(),
                    target: path.clone(),
                    path,
                    claim: "edit.result".into(),
                    value: revision,
                    evidence: "post-tool file fingerprint only".into(),
                    source: host.into(),
                    ..Default::default()
                };
                insert(&c, &e, "system", "")?;
                let detail = json!({"build":BUILD,"command":a.cmd,"event":e.id});
                c.execute("INSERT INTO trace(detail) VALUES(?)", [detail.to_string()])?;
                continue;
            }
            let result = query::command(&a)?;
            if result["blockers"].as_array().is_some_and(|b| !b.is_empty()) {
                return Ok(
                    json!({"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":format!("SiloRoot {} · {}",result["decision_id"],result["blockers"])}}),
                );
            }
            for decision in result["decisions"].as_array().into_iter().flatten() {
                let e = &decision["decision"]["event"];
                notes.push(format!(
                    "{} · {} = {} {} · {} · 조건 {}",
                    e["id"],
                    e["claim"],
                    e["value"],
                    e["unit"],
                    decision["implementation"],
                    e["conditions"]
                ));
            }
            if result["candidates"]
                .as_array()
                .is_some_and(|c| !c.is_empty())
            {
                notes.push(format!("참고 자료 있음 · brief --path {path}"));
            }
        }
    }
    if notes.is_empty() {
        return Ok(Value::Null);
    }
    let text = notes.join("\n");
    let mut message = text.chars().take(1800).collect::<String>();
    if text != message {
        message.push_str("\n일부 생략. 편집 전에 전체 brief 확인 필요.")
    }
    Ok(json!({"hookSpecificOutput":{"hookEventName":event,"additionalContext":message}}))
}
