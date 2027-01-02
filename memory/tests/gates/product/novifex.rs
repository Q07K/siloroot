use super::*;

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
