use super::*;

#[test]
fn a_host_can_find_the_read_only_entry_point_without_searching_folders() {
    let temp = tempdir().unwrap();
    let p = project(&temp);
    get(&p, &["init"]);
    let advice = |host: &str, mode: &str, marker| {
        let response = host_call(
            &p,
            &["hook", "--host", host],
            json!({"hook_event_name":"SessionStart","cwd":p,"permission_mode":mode}),
            true,
            marker,
        );
        response["hookSpecificOutput"]["additionalContext"]
            .as_str()
            .unwrap()
            .to_owned()
    };
    for (protocol, marker) in [("claude", Some("1")), ("claude", None), ("codex", None)] {
        let note = advice(protocol, "default", marker);
        let cmd = note
            .lines()
            .find(|s| s.ends_with(" recall --action topics"))
            .unwrap();
        let cmd = if cfg!(windows) && protocol == "codex" {
            assert!(note.contains("PowerShell"));
            cmd.strip_prefix("& ").unwrap()
        } else {
            assert!(note.contains("Bash") && !note.contains("PowerShell"));
            cmd
        };
        assert!(cmd.starts_with('\'') && cmd.ends_with("' recall --action topics"));
        let file = cmd
            .strip_suffix("' recall --action topics")
            .unwrap()
            .trim_start_matches('\'');
        assert_eq!(
            std::fs::canonicalize(file).unwrap(),
            std::fs::canonicalize(BIN).unwrap()
        );
        assert!(!note.contains("sqlite3"));
    }
    let look = advice("claude", "plan", Some("1"));
    assert!(look.contains("--look") && look.contains("조회 불가"));
    assert!(!look.contains("checkpoint") && !look.contains("--action capture"));
    assert!(!look.contains("recall --action topics"));
    assert!(advice("claude", "plan", None).contains("recall --action topics"));
}

#[test]
fn novifex_uses_the_claude_protocol_but_reports_its_own_edits() {
    let temp = tempdir().unwrap();
    let p = project(&temp);
    get(&p, &["init"]);
    let hook = ["hook", "--host", "claude"];
    let session = json!({"hook_event_name":"SessionStart","cwd":p});
    let start = host_call(&p, &hook, session.clone(), true, Some("1")).to_string();
    assert!(
        start.contains("novifex") && start.contains("--host claude"),
        "{start}"
    );
    for (args, marker) in [
        (hook, None),
        (hook, Some("0")),
        (["hook", "--host", "codex"], Some("1")),
    ] {
        let msg = host_call(&p, &args, session.clone(), true, marker);
        assert!(!msg.to_string().contains("novifex · claude"));
    }
    std::fs::write(p.join("subtitle.txt"), "test lines").unwrap();
    let event = json!({"hook_event_name":"PostToolUse","tool_name":"Write","cwd":p,"tool_input":{"file_path":"subtitle.txt"}});
    host_call(&p, &hook, event.clone(), true, Some("1"));
    let resume = ["resume", "--path", "subtitle.txt"];
    assert_eq!(get(&p, &resume)["recent_edit"]["host"], "novifex");
    assert!(!get(&p, &["history"]).to_string().contains("test lines"));
    std::fs::write(p.join("subtitle.txt"), "updated").unwrap();
    call(&p, &hook, event, true);
    assert_eq!(get(&p, &resume)["recent_edit"]["host"], "claude");
}

#[test]
fn a_busy_trace_cannot_suppress_policy_or_unblock_edits() {
    let temp = tempdir().unwrap();
    let p = project(&temp);
    let key = owner(&p);
    approve(
        &p,
        &key,
        "k",
        json!({"target":"capacity","path":"limit.json","source":"json:/total","claim":"max","value":"9","evidence":"budget"}),
    );
    let count = || get(&p, &["trace"])["calls"].as_array().unwrap().len();
    let initial = count();
    let db = rusqlite::Connection::open(p.join(".siloroot-memory/shared.sqlite3")).unwrap();
    db.execute_batch("BEGIN IMMEDIATE").unwrap();
    for h in ["codex", "claude"] {
        assert!(prompt(&p, h, "capacity").contains("max"));
    }
    let change = json!({"hook_event_name":"PreToolUse","tool_name":"Write","cwd":p,"tool_input":{"file_path":"limit.json","content":"{}"}});
    let r = call(&p, &["hook", "--host", "claude"], change, true);
    assert_eq!(r["hookSpecificOutput"]["permissionDecision"], "deny");
    db.execute_batch("ROLLBACK").unwrap();
    assert_eq!(initial, count());
    assert!(prompt(&p, "claude", "capacity").contains("max"));
    assert_eq!(count(), initial + 1);
}

#[test]
fn a_real_file_read_brings_evidence_but_never_records_an_edit() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let key = owner(&p);
    let file = "config.json";
    std::fs::write(p.join(file), r#"{"days":2,"other":"private-value"}"#).unwrap();
    approve(
        &p,
        &key,
        "retention",
        json!({"target":"retention","claim":"days","value":"8","evidence":"storage budget A77","source":"json:/days","path":file}),
    );
    call(
        &p,
        &["record"],
        json!({"kind":"proposal","target":"retention","claim":"other","value":"extra-draft","path":file,"id":"pending","evidence":"unrelated"}),
        true,
    );
    let hook = ["hook", "--host", "claude"];
    let read = json!({"hook_event_name":"PostToolUse","tool_name":"Read","cwd":p,"tool_input":{"file_path":p.join(file)}});
    let before = get(&p, &["history"]);
    for host in [None, Some("1")] {
        let msg = host_call(&p, &hook, read.clone(), true, host);
        let note = msg["hookSpecificOutput"]["additionalContext"]
            .as_str()
            .unwrap();
        for needle in [
            "team review",
            "storage budget A77",
            "json:/days",
            "mismatch",
            "현재 값 2",
        ] {
            assert!(note.contains(needle), "{note}");
        }
        assert!(!note.contains("private-value") && !note.contains("extra-draft"));
    }
    assert_eq!(get(&p, &["history"]), before);
    approve(
        &p,
        &key,
        "other-cap",
        json!({"target":"retention","claim":"days","value":"11","evidence":"minimum B28","source":"json:/days","path":file}),
    );
    let conflict = host_call(&p, &hook, read.clone(), true, Some("1")).to_string();
    for fact in [
        "claim-conflict",
        "추가 탐색을 멈추",
        "storage budget A77",
        "minimum B28",
    ] {
        assert!(conflict.contains(fact), "{conflict}");
    }
    let after_second_approval = get(&p, &["history"]);
    let mut bad = read.clone();
    bad["tool_response"] = json!({"is_error":true});
    assert!(call(&p, &hook, bad, true).is_null());
    for path in [
        "../outside.json",
        ".siloroot-memory/shared.sqlite3",
        "absent.json",
    ] {
        let mut unrelated = read.clone();
        unrelated["tool_input"]["file_path"] = json!(path);
        assert!(call(&p, &hook, unrelated, true).is_null());
    }
    assert_eq!(get(&p, &["history"]), after_second_approval);
    assert!(get(&p, &["resume", "--path", file])["recent_edit"].is_null());
}

#[test]
fn check_the_change_against_live_bindings_without_leaking_the_contents() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let key = owner(&p);
    let file = "config.json";
    std::fs::write(p.join(file), r#"{"queue":{"cap":3},"x":2}"#).unwrap();
    let hook = ["hook", "--host", "claude"];
    let ask = |name: &str, mut input: Value| {
        input["file_path"] = json!(file);
        host_call(
            &p,
            &hook,
            json!({"hook_event_name":"PreToolUse","tool_name":name,"tool_input":input,"cwd":p}),
            true,
            Some("1"),
        )["hookSpecificOutput"]
            .clone()
    };
    let wrong = json!({"old_string":"\"cap\":3","new_string":"\"cap\":5"});
    assert_ne!(ask("Edit", wrong.clone())["permissionDecision"], "deny");
    approve(
        &p,
        &key,
        "capacity",
        json!({"target":"queue","claim":"capacity","value":"4","evidence":"measured","path":file,"source":"json:/queue/cap"}),
    );
    for (tool, input) in [
        (
            "Write",
            json!({"content":r#"{"queue":{},"token":"do-not-echo"}"#}),
        ),
        ("Write", json!({"content":"not valid"})),
        ("Edit", wrong.clone()),
        ("MultiEdit", json!({"edits":[wrong]})),
    ] {
        let result = ask(tool, input);
        assert_eq!(result["permissionDecision"], "deny", "{tool} {result}");
        assert!(!result.to_string().contains("do-not-echo"));
    }
    for new in [r#"{"queue":{"cap":4}}"#, r#"{"queue":{"cap":3},"x":9}"#] {
        assert_ne!(
            ask("Write", json!({"content":new}))["permissionDecision"],
            "deny"
        );
    }
    for (next, deny) in [(4, false), (5, true)] {
        let change = format!(
            "*** Begin Patch\n*** Update File: config.json\n@@\n-{{\"queue\":{{\"cap\":3}},\"x\":2}}\n+{{\"queue\":{{\"cap\":{next}}},\"x\":2}}\n*** End Patch"
        );
        let event = json!({"hook_event_name":"PreToolUse","tool_name":"apply_patch","cwd":p,"tool_input":{"input":change}});
        let decision = call(&p, &["hook", "--host", "codex"], event, true);
        assert_eq!(
            decision["hookSpecificOutput"]["permissionDecision"] == "deny",
            deny,
            "{decision}"
        );
    }
    let partial = ask("Edit", json!({"old_string":"absent","new_string":"5"}));
    assert!(partial.to_string().contains("사전 대조 불가"));
    std::fs::write(p.join(file), r#"{"queue":{"cap":4},"x":2}"#).unwrap();
    let result = call(
        &p,
        &hook,
        json!({"hook_event_name":"PostToolUse","tool_name":"Write","cwd":p,"tool_input":{"file_path":file}}),
        true,
    );
    assert!(result.to_string().contains("일치 1건"));
    call(
        &p,
        &["approve", "--key", &key],
        json!({"id":"drop","kind":"withdraw","subject":"prop-capacity","replaces":"capacity","evidence":"ended"}),
        true,
    );
    assert_ne!(
        ask("Write", json!({"content":"{}"}))["permissionDecision"],
        "deny"
    );
}

#[test]
fn novifex_preference_records_keep_attribution_private_and_unapproved() {
    let temp = tempdir().unwrap();
    let p = project(&temp);
    get(&p, &["init"]);
    let prompt = json!({"hook_event_name":"UserPromptSubmit","cwd":p,"prompt":"그.. 아이콘 사용은 좋은데 이모지 사용은 싫어"});
    let hook = ["hook", "--host", "claude"];
    host_call(&p, &hook, prompt.clone(), true, Some("1"));
    call(&p, &hook, prompt, true);
    let report = host_call(
        &p,
        &[
            "personal",
            "--private",
            "--action",
            "capture",
            "--host",
            "claude",
        ],
        json!({"claim":"style.summary","value":"검토 의견은 짧게"}),
        true,
        Some("1"),
    );
    assert_eq!(report["approval"], false);
    let all = get(&p, &["history", "--private"]);
    let events = all["events"].as_array().unwrap();
    assert_eq!(events.len(), 3);
    for row in events {
        let e = &row["event"];
        assert!(e["evidence"].as_str().unwrap().contains("novifex"));
        assert_eq!(
            e["source"],
            if e["target"] == "response-style" {
                "user-stated"
            } else {
                "ai-inference"
            }
        );
    }
    assert!(
        get(&p, &["history"])["events"]
            .as_array()
            .unwrap()
            .is_empty()
    );
}

#[test]
fn repeated_read_is_local_to_one_agent_and_turn_and_never_replaces_a_check() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let key = owner(&p);
    let name = "queue.json";
    let file = p.join(name);
    let write =
        |n| std::fs::write(&file, format!(r#"{{"size":{n},"note":"off-record"}}"#)).unwrap();
    write(2);
    approve(
        &p,
        &key,
        "queue-size",
        json!({"target":"worker","claim":"size","value":"4","evidence":"load graph XY94","source":"json:/size","path":name}),
    );
    let original = get(&p, &["history"]);
    let hook = ["hook", "--host", "claude"];
    let mut read = json!({"hook_event_name":"PostToolUse","tool_name":"Read","cwd":p,"tool_input":{"file_path":name},"session_id":"local-chat","prompt_id":"p1","agent_id":"agent-one","tool_use_id":"first"});
    let ask = |r: &Value, marker| {
        host_call(&p, &hook, r.clone(), true, marker)["hookSpecificOutput"]["additionalContext"]
            .as_str()
            .unwrap()
            .to_owned()
    };
    let full = ask(&read, Some("1"));
    assert!(full.contains("load graph XY94") && full.contains("현재 값 2"));
    read["tool_use_id"] = json!("next");
    let repeat = ask(&read, Some("1"));
    assert!(
        repeat.contains("동일")
            && repeat.contains("queue-size")
            && repeat.contains("mismatch")
            && repeat.len() < full.len(),
        "{repeat}"
    );
    assert!(!repeat.contains("off-record"));
    assert_eq!(ask(&read, None), full);
    for (key, value) in [
        ("agent_id", "agent-two"),
        ("prompt_id", "p2"),
        ("session_id", "another"),
    ] {
        let mut next = read.clone();
        next[key] = json!(value);
        assert_eq!(ask(&next, Some("1")), full);
    }
    let mut anonymous = read.clone();
    anonymous["prompt_id"] = Value::Null;
    for _ in 0..2 {
        assert_eq!(ask(&anonymous, Some("1")), full);
    }
    write(3);
    let changed = ask(&read, Some("1"));
    assert!(changed.contains("load graph XY94") && changed.contains("현재 값 3"));
    write(2);
    assert_eq!(ask(&read, Some("1")), full);
    assert_eq!(get(&p, &["history"]), original);
    let mut edit = read.clone();
    edit["hook_event_name"] = json!("PreToolUse");
    edit["tool_name"] = json!("Write");
    edit["tool_input"]["content"] = json!(r#"{"size":8}"#);
    assert_eq!(
        host_call(&p, &hook, edit.clone(), true, Some("1"))["hookSpecificOutput"]["permissionDecision"],
        "deny"
    );
    approve(
        &p,
        &key,
        "other-cap",
        json!({"target":"worker","claim":"size","value":"9","evidence":"capacity B29","source":"json:/size","path":name}),
    );
    for _ in 0..2 {
        let current = ask(&read, Some("1"));
        assert!(
            current.contains("claim-conflict")
                && current.contains("capacity B29")
                && current.contains("load graph XY94"),
            "{current}"
        );
    }
    edit["tool_input"]["content"] = json!(r#"{"size":4}"#);
    assert_eq!(
        host_call(&p, &hook, edit, true, Some("1"))["hookSpecificOutput"]["permissionDecision"],
        "deny"
    );
}

#[test]
fn a_read_hint_cannot_hide_withdrawal_expiry_or_missing_information() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let key = owner(&p);
    std::fs::write(p.join("w.json"), r#"{"a":5}"#).unwrap();
    approve(
        &p,
        &key,
        "first",
        json!({"target":"w","claim":"a","value":"5","path":"w.json","source":"json:/a","evidence":"paper 98"}),
    );
    let read = || {
        let r = call(
            &p,
            &["hook", "--host", "claude"],
            json!({"hook_event_name":"PostToolUse","tool_name":"Read","cwd":p,"tool_input":{"file_path":"w.json"},"session_id":"one","turn_id":"two"}),
            true,
        );
        r["hookSpecificOutput"]["additionalContext"]
            .as_str()
            .unwrap_or_default()
            .to_owned()
    };
    let shared = p.join(".siloroot-memory/shared.sqlite3");
    let before = std::fs::read(&shared).unwrap();
    let writer = rusqlite::Connection::open(&shared).unwrap();
    writer.execute_batch("BEGIN IMMEDIATE").unwrap();
    let original = read();
    assert!(original.contains("paper 98") && read().contains("동일"));
    writer.execute_batch("ROLLBACK").unwrap();
    let c = rusqlite::Connection::open(p.join(".siloroot-memory/read-hints.sqlite3")).unwrap();
    c.execute_batch("BEGIN EXCLUSIVE").unwrap();
    for _ in 0..2 {
        assert_eq!(read(), original);
    }
    c.execute_batch("ROLLBACK").unwrap();
    assert_eq!(std::fs::read(&shared).unwrap(), before);
    let (slot, digest): (String, String) = c
        .query_row("SELECT slot,digest FROM read_hints", [], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .unwrap();
    for opaque in [slot, digest] {
        assert!(opaque.len() == 64 && opaque.bytes().all(|b| b.is_ascii_hexdigit()));
    }
    c.execute("UPDATE read_hints SET sent=0", []).unwrap();
    assert_eq!(read(), original);
    call(
        &p,
        &["approve", "--key", &key],
        json!({"id":"gone","kind":"withdraw","subject":"prop-first","replaces":"first","evidence":"obsolete"}),
        true,
    );
    let stale = read();
    assert!(
        stale.contains("그대로 적용하지") && !stale.contains("paper 98"),
        "{stale}"
    );
    approve(
        &p,
        &key,
        "new",
        json!({"target":"w","claim":"a","value":"7","path":"w.json","source":"json:/a","evidence":"new spec"}),
    );
    assert!(read().contains("new spec"));
    std::fs::write(p.join("w.json"), "{}").unwrap();
    for _ in 0..2 {
        let note = read();
        assert!(
            note.contains("unverified") && note.contains("new spec"),
            "{note}"
        );
    }
    std::fs::write(p.join("w.json"), r#"{"a":5}"#).unwrap();
    approve(
        &p,
        &key,
        "oversize",
        json!({"target":"w","claim":"detail","value":"7","path":"w.json","source":"json:/a","evidence":"x".repeat(2100)}),
    );
    for _ in 0..2 {
        assert!(read().contains("생략"));
    }
}
