use super::*;
#[path = "product/acceptance.rs"]
mod acceptance;
#[path = "product/grounding.rs"]
mod grounding;
#[path = "product/intent.rs"]
mod intent;
#[path = "product/novifex.rs"]
mod novifex;
#[path = "product/retrieval.rs"]
mod retrieval;
#[path = "product/scenarios.rs"]
mod scenarios;

#[test]
fn review_collision_recovery() {
    let d = tempdir().unwrap();
    let a = project(&d);
    let key = owner(&a);
    let signer = get(&a, &["init"]);
    let init = |name: &str| {
        let p = d.path().join(name);
        std::fs::create_dir(&p).unwrap();
        get(
            &p,
            &[
                "init",
                "--team",
                "shop",
                "--owner",
                signer["owner"].as_str().unwrap(),
            ],
        );
        p
    };
    let b = init("peer");
    call(&b, &["record"], event("same", "question", "local"), true);
    let publish = || get(&a, &["team", "--action", "publish", "--key", &key]);
    let receive = ["team", "--action", "receive"];
    approve(
        &a,
        &key,
        "same",
        json!({"target":"queue","claim":"limit","value":"5","evidence":"review"}),
    );
    let first = publish();
    let problem = call(&b, &receive, first.clone(), false);
    let second = publish();
    let later = call(&b, &receive, second.clone(), false);
    assert!(later["error"].as_str().unwrap().contains("stale"));
    assert_eq!(get(&b, &["history"])["events"].as_array().unwrap().len(), 1);
    let clean = init("separate");
    call(&clean, &receive, first, true);
    call(&clean, &receive, second, true);
    assert_eq!(
        get(&clean, &["brief", "--target", "queue"])["decisions"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    assert!(
        problem["error"].as_str().unwrap().contains("separate"),
        "{problem}"
    );
}

#[test]
fn review_paths_are_not_silently_skipped() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let key = owner(&p);
    for (area, paths) in [
        (
            "app/",
            vec![
                "app/[id]/page.tsx",
                "app/(group)/page.tsx",
                "app/with space/page.tsx",
            ],
        ),
        (".config/", vec![".config/x.json"]),
    ] {
        for value in ["10", "20"] {
            approve(
                &p,
                &key,
                &format!("{}-{value}", area.trim_matches(['.', '/'])),
                json!({"target":"settings","path":area,"claim":"limit","value":value,"evidence":"review"}),
            );
        }
        for path in paths {
            let brief = get(&p, &["brief", "--path", path]);
            assert_eq!(brief["blockers"], json!(["claim-conflict"]));
            for (host, input) in [
                ("claude", json!({"file_path":p.join(path)})),
                (
                    "codex",
                    json!({"patch":format!("*** Begin Patch\n*** Update File: other.rs\n*** Move to: {path}\n*** End Patch")}),
                ),
            ] {
                let response = call(
                    &p,
                    &["hook", "--host", host],
                    json!({"cwd":p,"hook_event_name":"PreToolUse","tool_input":input}),
                    true,
                );
                let output = &response["hookSpecificOutput"];
                assert_eq!(
                    output["permissionDecision"], "deny",
                    "{path} {host} {response}"
                );
                assert!(
                    output["permissionDecisionReason"]
                        .as_str()
                        .unwrap()
                        .contains(brief["decision_id"].as_str().unwrap())
                );
            }
        }
    }
}
#[test]
fn review_dot_and_malformed() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let key = owner(&p);
    for id in ["a", "b"] {
        approve(
            &p,
            &key,
            id,
            json!({"target":"t","path":".config/","claim":"key","value":id,"evidence":"test"}),
        );
    }
    for path in [".config/x.json", "../outside", "app/file?.rs"] {
        let response = call(
            &p,
            &["hook", "--host", "claude"],
            json!({"cwd":p,"hook_event_name":"PreToolUse","tool_input":{"file_path":path}}),
            true,
        );
        assert_eq!(
            response["hookSpecificOutput"]["permissionDecision"], "deny",
            "{path}"
        );
    }
    call(
        &p,
        &["brief", "--path", "app/../outside"],
        Value::Null,
        false,
    );
}
#[test]
fn review_directory_resume() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let key = owner(&p);
    approve(
        &p,
        &key,
        "config",
        json!({"target":"settings","path":"app/","claim":"x","value":"a","evidence":"test"}),
    );
    let a = get(&p, &["resume", "--target", "settings"]);
    assert_eq!(a["decisions"].as_array().unwrap().len(), 1);
}
#[test]
fn review_retired_exception_is_not_adopted_by_successor() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let key = owner(&p);
    let base =
        json!({"target":"cancel","path":"a.rs","claim":"time","value":"30","evidence":"test"});
    approve(&p, &key, "a", base.clone());
    approve(
        &p,
        &key,
        "exc",
        json!({"target":"admin","path":"b.rs","claim":"max","value":"90","links":[{"relation":"exception","to":"a"}],"evidence":"separate rule"}),
    );
    assert_eq!(
        get(&p, &["brief", "--path", "a.rs"])["decisions"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    let mut next = base;
    next["id"] = json!("p2");
    next["kind"] = json!("proposal");
    next["value"] = json!("45");
    call(&p, &["record"], next, true);
    let approve = ["approve", "--key", &key];
    call(
        &p,
        &approve,
        json!({"id":"a2","kind":"adopt","subject":"p2","replaces":"a","evidence":"change"}),
        true,
    );
    let view = get(&p, &["brief", "--path", "a.rs"]);
    assert_eq!(view["decisions"].as_array().unwrap().len(), 1);
    assert_eq!(view["blockers"], json!(["stale-exception"]));
    assert_eq!(view["unresolved_exceptions"][0]["exception"], "exc");
    assert_eq!(view["unresolved_exceptions"][0]["previous"], "a");
    assert_eq!(
        get(&p, &["brief", "--path", "b.rs"])["blockers"],
        view["blockers"]
    );
    for h in ["codex", "claude"] {
        let result = call(
            &p,
            &["hook", "--host", h],
            json!({"cwd":p,"hook_event_name":"PreToolUse","tool_input":{"file_path":"a.rs"}}),
            true,
        );
        assert_eq!(result["hookSpecificOutput"]["permissionDecision"], "deny");
    }
    call(
        &p,
        &approve,
        json!({"id":"stop","kind":"withdraw","subject":"prop-exc","replaces":"exc","evidence":"retire"}),
        true,
    );
    assert_eq!(get(&p, &["brief", "--path", "a.rs"])["blockers"], json!([]));
}
#[test]
fn review_future_cancellation() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let key = owner(&p);
    call(
        &p,
        &["record"],
        json!([event("x", "proposal", "1"), event("y", "proposal", "2")]),
        true,
    );
    let approve = ["approve", "--key", &key];
    call(
        &p,
        &approve,
        json!({"id":"one","subject":"x","kind":"adopt","evidence":"now"}),
        true,
    );
    call(
        &p,
        &approve,
        json!({"id":"two","subject":"y","kind":"adopt","effective":"2090-01-01T00:00:00Z","replaces":"one","evidence":"future"}),
        true,
    );
    call(
        &p,
        &approve,
        json!({"id":"stop","subject":"y","kind":"withdraw","replaces":"two","evidence":"cancelled in advance"}),
        true,
    );
    for date in ["2080-01-01T00:00:00Z", "2091-01-01T00:00:00Z"] {
        let v = get(&p, &["brief", "--target", "payment", "--as-of", date]);
        assert_eq!(
            v["decisions"][0]["decision"]["event"]["id"], "one",
            "{date}"
        );
    }
}
#[test]
fn review_prompt_not_continuation() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let key = owner(&p);
    approve(
        &p,
        &key,
        "prior",
        json!({"target":"payment-retry","claim":"limit","value":"3","evidence":"test"}),
    );
    assert!(prompt(&p, "codex", "검증 함수에 이어서 로그도 추가해줘").is_empty());
}
#[test]
fn review_target_and_prompt_budget() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let key = owner(&p);
    for i in 0..4 {
        approve(
            &p,
            &key,
            &format!("rule{i}"),
            json!({"target":"payment-retry","claim":format!("rule{i}"),"value":"3","evidence":"test"}),
        );
    }
    for h in ["codex", "claude"] {
        let s = prompt(&p, h, "payment-retry");
        for i in 0..4 {
            assert!(s.contains(&format!("rule{i}")));
        }
    }
    let v = get(&p, &["brief", "--query", "payment-retry"]);
    assert_eq!(v["decisions"].as_array().unwrap().len(), 4);
}
#[test]
fn review_distinct_subjects() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let key = owner(&p);
    for (target, value) in [("http", "10"), ("database", "20")] {
        approve(
            &p,
            &key,
            target,
            json!({"target":target,"path":"config.json","claim":"timeout","value":value,"evidence":"test"}),
        );
    }
    assert_eq!(
        get(&p, &["brief", "--path", "config.json"])["blockers"],
        json!([])
    );
}
#[test]
fn review_same_json_location_conflicts_across_subjects() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let key = owner(&p);
    for (target, value) in [("http", "10"), ("database", "20")] {
        approve(
            &p,
            &key,
            target,
            json!({"target":target,"path":"config.json","claim":"timeout","source":"json:/timeout","value":value,"evidence":"test"}),
        );
    }
    assert_eq!(
        get(&p, &["brief", "--path", "config.json"])["blockers"],
        json!(["claim-conflict"])
    );
}
#[test]
fn review_related_scope() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let key = owner(&p);
    order_rules(&p, &key, false);
    for h in ["codex", "claude"] {
        let login = prompt(&p, h, "로그인 오류 고쳐줘");
        let purchase = prompt(&p, h, "구매 철회 기능 추가해 줘");
        assert!(login.is_empty());
        assert!(purchase.is_empty(), "an alias needs evidence");
    }
    for (target, value) in [
        ("account", "로그인 오류 코드 점검"),
        ("catalog", "상품 표시 순서"),
        ("email", "예약 발송 오류 처리"),
        ("support", "고객 문의 배정"),
    ] {
        approve(
            &p,
            &key,
            target,
            json!({"target":target,"path":format!("{target}.rs"),"value":value,"claim":"status","evidence":"rule"}),
        );
    }
    let phrase = "구매 철회 기능 추가해 줘";
    approve(
        &p,
        &key,
        "terms",
        json!({"target":"order-cancel","path":"src/cancel.rs","claim":"glossary","value":"주문 취소","evidence":"team vocabulary","links":[{"relation":"alias","to":"구매-철회"}]}),
    );
    for h in ["codex", "claude"] {
        let v = prompt(&p, h, "로그인 오류 고쳐줘");
        assert!(
            v.contains("account") && !v.contains("rule3") && !v.contains("email"),
            "{v}"
        );
        let v = prompt(&p, h, phrase);
        assert!(v.contains("rule3") && v.contains("rule4") && !v.contains("account"));
    }
    assert!(
        get(&p, &["brief", "--path", "account.rs", "--query", phrase])["decisions"]
            .as_array()
            .unwrap()
            .len()
            == 1
    );
    call(
        &p,
        &["approve", "--key", &key],
        json!({"id":"ended","kind":"withdraw","subject":"prop-terms","replaces":"terms","evidence":"removed"}),
        true,
    );
    assert!(prompt(&p, "codex", phrase).is_empty());
}
#[test]
fn review_rollback_once() {
    let d = tempdir().unwrap();
    let p = project(&d);
    get(&p, &["init"]);
    let src = d.path().join("source");
    let file = src.join(".siloroot/shared/notes.md");
    std::fs::create_dir_all(file.parent().unwrap()).unwrap();
    let apply = |text: &str| {
        std::fs::write(&file, text).unwrap();
        let path = src.to_str().unwrap();
        let plan = get(&p, &["migrate", "--action", "plan", "--source", path]);
        get(
            &p,
            &[
                "migrate",
                "--action",
                "apply",
                "--source",
                path,
                "--revision",
                plan["revision"].as_str().unwrap(),
            ],
        )
    };
    let first = apply("# A\n- abc\n");
    apply("# B\n- def\n");
    let rollback = ["migrate", "--action", "rollback"];
    let prior = get(&p, &rollback);
    assert_eq!(prior["active"], first["active"]);
    call(&p, &rollback, Value::Null, false);
}
#[test]
fn review_last_protection() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let key = owner(&p);
    let rule = |target: &str, claim: &str, n: &str| json!({"target":target,"claim":claim,"value":n,"unit":"hours","path":format!("{target}.rs"),"evidence":"contract","links":[{"relation":"affects","to":"issue"}]});
    approve(&p, &key, "orders", rule("주문", "retry.window", "48"));
    let view = || get(&p, &["brief", "--path", "주문.rs"]);
    assert_eq!(view()["reviews"], json!([]));
    approve(&p, &key, "cover", rule("결제", "dedup.window", "24"));
    assert_eq!(view()["reviews"][0]["state"], "gap");
    call(
        &p,
        &["approve", "--key", &key],
        json!({"id":"removed","kind":"withdraw","subject":"prop-cover","replaces":"cover","evidence":"ended"}),
        true,
    );
    let r = view();
    assert_eq!(r["reviews"][0]["state"], "unknown");
    assert_eq!(r["reviews"][0]["reason"], "protection-withdrawn");
    let evidence = &r["reviews"][0]["withdrawn"];
    assert_eq!(evidence["previous"]["value"], "24");
    assert_eq!(evidence["withdrawal"]["evidence"], "ended");
    let customer = get(
        &p,
        &["explain", "--path", "주문.rs", "--audience", "customer"],
    );
    assert_eq!(customer["verification"]["review"], 1);
    assert!(!customer.to_string().contains("ended"));
    approve(&p, &key, "later", rule("신규", "retry.window", "72"));
    assert_eq!(
        get(&p, &["brief", "--path", "신규.rs"])["reviews"],
        json!([])
    );
    assert_eq!(r["reviews"][0]["gap_seconds"], Value::Null);
    assert_eq!(r["verification"]["review"], 1);
    for h in ["codex", "claude"] {
        assert!(prompt(&p, h, "주문 재처리 변경").contains("철회"));
    }
    approve(&p, &key, "backup", rule("추가", "idempotency.window", "72"));
    assert_eq!(view()["reviews"][0]["state"], "covered");
}
#[cfg(windows)]
#[test]
fn review_windows_exit() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let out = d.path().join("plugin");
    get(
        &p,
        &["package", "--host", "codex", "--out", out.to_str().unwrap()],
    );
    let root = out.join("plugins/siloroot-memory");
    let manifest: Value =
        serde_json::from_slice(&std::fs::read(root.join("hooks/hooks.json")).unwrap()).unwrap();
    let hook = &manifest["hooks"]["PreToolUse"][0]["hooks"][0];
    let fallback = hook["command"]
        .as_str()
        .unwrap()
        .split_once("-Command \"")
        .unwrap()
        .1
        .strip_suffix('"')
        .unwrap();
    let native = hook["commandWindows"].as_str().unwrap();
    assert!(!native.to_lowercase().contains("powershell.exe"));
    let relocated = d.path().join("검사 & plugin (1)");
    std::fs::rename(&root, &relocated).unwrap();
    get(&p, &["init"]);
    for script in [fallback, native] {
        let mut cmd = Command::new("powershell.exe");
        cmd.args(["-NoProfile", "-NonInteractive", "-Command", script])
            .env("PLUGIN_ROOT", &relocated)
            .current_dir(&p);
        let bad = cmd.stdin(Stdio::null()).output().unwrap();
        assert_eq!(bad.status.code(), Some(2), "{:?}", bad.stderr);
        let mut child = cmd
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let event = json!({"hook_event_name":"SessionStart","cwd":p});
        child
            .stdin
            .take()
            .unwrap()
            .write_all(event.to_string().as_bytes())
            .unwrap();
        let valid = child.wait_with_output().unwrap();
        assert!(valid.status.success());
        let msg: Value = serde_json::from_slice(&valid.stdout).unwrap();
        assert_eq!(msg["hookSpecificOutput"]["hookEventName"], "SessionStart");
    }
}

#[test]
fn explain_one_check_without_certifying_the_whole_file() {
    let d = tempdir().unwrap();
    let root = project(&d);
    let a = root.as_path();
    let key = owner(a);
    let b = d.path().join("peer");
    std::fs::create_dir(&b).unwrap();
    let signer = get(a, &["init"]);
    get(
        &b,
        &[
            "init",
            "--team",
            "shop",
            "--owner",
            signer["owner"].as_str().unwrap(),
        ],
    );
    for (id, value, pointer) in [("color", "blue", "json:/color"), ("limit", "5000", "")] {
        approve(
            a,
            &key,
            id,
            json!({"target":"csv","path":"settings.json","claim":id,"value":value,"source":pointer,"evidence":"internal reason"}),
        );
    }
    let packet = get(a, &["team", "--action", "publish", "--key", &key]);
    call(&b, &["team", "--action", "receive"], packet, true);
    for (p, host) in [(a, "codex"), (b.as_path(), "claude")] {
        std::fs::write(p.join("settings.json"), r#"{"color":"blue","limit":3000}"#).unwrap();
        call(
            p,
            &["checkpoint"],
            json!({"target":"csv","summary":"file check","evidence":"internal","next":"test 5001","path":"settings.json","notes":[{"kind":"question","claim":"admin","value":"admin exception?","reason":"unknown"}]}),
            true,
        );
        let v = get(p, &["brief", "--path", "settings.json"]);
        for role in ["developer", "lead", "customer"] {
            let r = get(
                p,
                &["explain", "--path", "settings.json", "--audience", role],
            );
            assert_eq!(v["decision_id"], r["decision_id"]);
            assert_eq!(v["verification"], r["verification"]);
            assert_eq!(r["verification"]["matched"], 1);
            assert_eq!(r["verification"]["unchecked"], 1);
            assert_eq!(r["verification"]["open_questions"], 1);
            assert_eq!(r["verification"]["deployment"], "unknown");
            if role == "customer" {
                let t = r.to_string();
                for secret in [
                    "internal",
                    "test 5001",
                    "blue",
                    "5000",
                    "admin exception",
                    "settings.json",
                ] {
                    assert!(!t.contains(secret));
                }
            } else {
                assert!(r.to_string().contains("internal reason"));
                assert!(r.to_string().contains("test 5001"));
            }
        }
        let msg = call(
            p,
            &["hook", "--host", host],
            json!({"cwd":p,"hook_event_name":"PreToolUse","tool_input":{"file_path":"settings.json"}}),
            true,
        );
        assert!(msg.to_string().contains(v["decision_id"].as_str().unwrap()));
    }
}

#[test]
fn infer_uncovered_window_without_promoting_a_guess() {
    let d = tempdir().unwrap();
    let root = project(&d);
    let p = root.as_path();
    let key = owner(p);
    let rule = |target: &str, claim: &str, hours: &str, unit: &str, op: &str| {
        json!({
            "target":target,"claim":claim,"value":hours,"unit":unit,"category":"policy","path":format!("{target}.rs"),
            "owner":target,"links":[{"relation":"affects","to":op}],"evidence":"contract"
        })
    };
    approve(
        p,
        &key,
        "limit",
        rule("결제", "idempotency.window", "1", "day", "charge"),
    );
    approve(
        p,
        &key,
        "retry",
        rule("주문", "retry.window", "48", "hours", "charge"),
    );
    approve(
        p,
        &key,
        "other",
        rule("로그", "dedup.window", "96", "hours", "logs"),
    );
    let brief = || get(p, &["brief", "--path", "주문.rs"]);
    let first = brief();
    let gap = &first["reviews"][0];
    assert_eq!(gap["state"], "gap");
    assert_eq!(gap["gap_seconds"], 86400);
    assert_eq!(gap["operation"], "charge");
    assert_eq!(gap["authority"], "review-only");
    assert_eq!(first["decisions"].as_array().unwrap().len(), 1);
    assert_eq!(first["blockers"], json!([]));
    assert_eq!(brief()["reviews"][0]["id"], gap["id"]);
    for host in ["codex", "claude"] {
        let text = prompt(p, host, "주문 재처리 변경");
        for m in ["24시간", "48시간", "추가 보호", "limit", "retry"] {
            assert!(text.contains(m), "{text}");
        }
    }
    let mut draft = rule("보험", "dedup.window", "48", "hours", "charge");
    draft["id"] = json!("draft");
    draft["kind"] = json!("inference");
    call(p, &["record"], draft, true);
    assert_eq!(brief()["reviews"][0]["state"], "gap");
    approve(
        p,
        &key,
        "cover",
        rule("중복방지", "dedup.window", "2880", "minutes", "charge"),
    );
    let covered = brief();
    assert_eq!(covered["reviews"][0]["state"], "covered");
    assert_eq!(covered["policy_id"], first["policy_id"]);
    assert_eq!(covered["decision_id"], first["decision_id"]);
    assert!(!prompt(p, "codex", "주문 재처리 변경").contains("추가 보호"));
    call(
        p,
        &["approve", "--key", &key],
        json!({"id":"expired","kind":"withdraw","subject":"prop-cover","replaces":"cover","evidence":"ended"}),
        true,
    );
    assert_eq!(brief()["reviews"][0]["state"], "gap");
    let customer = get(
        p,
        &["explain", "--path", "주문.rs", "--audience", "customer"],
    );
    assert!(!customer.to_string().contains("limit"));
    approve(
        p,
        &key,
        "contradiction",
        rule("결제", "idempotency.window", "60", "hours", "charge"),
    );
    assert_eq!(brief()["reviews"][0]["state"], "unknown");
    assert_eq!(brief()["blockers"], json!([]));
    let risk = get(p, &["brief", "--path", "결제.rs"]);
    assert_eq!(risk["blockers"], json!(["claim-conflict"]));
    assert_eq!(risk["reviews"][0]["state"], "unknown");
}

#[test]
fn compare_real_file_rules_across_two_workspaces() {
    let d = tempdir().unwrap();
    let root = project(&d);
    let a = root.as_path();
    let key = owner(a);
    let b = d.path().join("review");
    std::fs::create_dir(&b).unwrap();
    let signer = get(a, &["init"]);
    get(
        &b,
        &[
            "init",
            "--team",
            "shop",
            "--owner",
            signer["owner"].as_str().unwrap(),
        ],
    );
    let path = "src/cancel.rs";
    for p in [a, b.as_path()] {
        std::fs::create_dir(p.join("src")).unwrap();
        std::fs::write(p.join(path), "//fixture").unwrap();
    }
    get(a, &["init", "--private"]);
    call(
        a,
        &["personal", "--private", "--target", "orders"],
        json!({"claim":"secret","value":"personal-only","evidence":"local","source":"user-stated"}),
        true,
    );
    order_rules(a, &key, true);
    for (id, value) in [
        ("design", "DangerDialog"),
        ("convention", "typed errors"),
        ("task", "retest cancellation"),
        ("roadmap", "review before release"),
    ] {
        approve(
            a,
            &key,
            id,
            json!({"target":"ui","path":"ui/","category":id,"owner":"team-A","claim":id,"value":value,"evidence":"review","links":[{"relation":"governs","to":"rule3"}]}),
        );
    }
    let status = ["team", "--action", "status", "--path", path];
    assert_eq!(get(a, &status)["pending_transfer"], 10);
    let packet = get(a, &["team", "--action", "publish", "--key", &key]);
    assert!(!packet.to_string().contains("personal-only"));
    let receive = ["team", "--action", "receive"];
    let mut invalid = packet.clone();
    invalid["payload"]["data"]["proofs"][0]["payload"]["data"]["decision"]["value"] =
        json!("changed");
    call(&b, &receive, invalid, false);
    assert_eq!(get(&b, &["brief", "--path", path])["decisions"], json!([]));
    call(&b, &receive, packet, true);
    let first = get(a, &status);
    assert_eq!(first["last_transfer"], "publish");
    assert_eq!(first["pending_transfer"], 0);
    let id = first["policy_id"].as_str().unwrap();
    let compare = [
        "team",
        "--action",
        "status",
        "--path",
        path,
        "--revision",
        id,
    ];
    let peer = get(&b, &compare);
    assert_eq!(peer["last_transfer"], "receive");
    assert_eq!(peer["comparison"], "same");
    assert_eq!(peer["peer_current"], "unknown");
    for (p, host) in [(a, "codex"), (b.as_path(), "claude")] {
        let msg = call(
            p,
            &["hook", "--host", host],
            json!({"cwd":p,"hook_event_name":"PreToolUse","tool_input":{"file_path":path}}),
            true,
        );
        let text = msg["hookSpecificOutput"]["additionalContext"]
            .as_str()
            .unwrap();
        for s in [
            "rule3",
            "rule4",
            "DangerDialog",
            "typed errors",
            "team-A",
            "retest cancellation",
            "review before release",
        ] {
            assert!(text.contains(s), "{text}");
        }
        assert!(!text.contains("personal-only"));
    }
    call(
        a,
        &["approve", "--key", &key],
        json!({"id":"remove","kind":"withdraw","subject":"prop-rule4","evidence":"expired","replaces":"rule4"}),
        true,
    );
    assert_eq!(get(a, &compare)["comparison"], "different");
    assert_eq!(get(a, &status)["pending_transfer"], 1);
    assert_eq!(get(&b, &compare)["comparison"], "same");
    let next = get(a, &["team", "--action", "publish", "--key", &key]);
    call(&b, &receive, next, true);
    assert_eq!(get(&b, &status)["policy_id"], get(a, &status)["policy_id"]);
    assert_eq!(get(&b, &compare)["comparison"], "different");
}

#[test]
fn personal_and_portable_snapshot() {
    let d = tempdir().unwrap();
    let root = project(&d);
    let p = root.as_path();
    let key = owner(p);
    get(p, &["init", "--private"]);
    let note = json!({"claim":"editor","value":"private-only","source":"user-stated","evidence":"explicit preference"});
    let personal = ["personal", "--private", "--target", "rules.md"];
    let first = call(p, &personal, note.clone(), true);
    assert_eq!(first["approval"], false);
    assert_eq!(call(p, &personal, note.clone(), true)["added"], false);
    call(
        p,
        &["personal", "--target", "rules.md"],
        note.clone(),
        false,
    );
    let mut ai = note.clone();
    ai["source"] = json!("ai-inference");
    ai["value"] = json!("guess");
    call(p, &personal, ai, true);
    let private = get(p, &["recall", "--private", "--target", "rules.md"]);
    assert_eq!(private["preferences"].as_array().unwrap().len(), 2);
    assert_eq!(private["decisions"], json!([]));
    let docs = d.path().join(".siloroot/shared");
    std::fs::create_dir_all(&docs).unwrap();
    let src = d.path().to_str().unwrap();
    let load = |count| {
        std::fs::write(docs.join("rules.md"),format!("---\ntype: decision\nstatus: 확정\n---\n# 재고\n## 기준\n- 45분\n### 예외 사항\n- 냉장 {count}분\n")).unwrap();
        let plan = get(p, &["migrate", "--source", src, "--action", "plan"]);
        let r = get(
            p,
            &[
                "migrate",
                "--source",
                src,
                "--action",
                "apply",
                "--revision",
                plan["revision"].as_str().unwrap(),
            ],
        );
        assert_eq!(r["converted"], 1);
        assert_eq!(
            get(p, &["recall", "--target", "rules.md"])["decisions"],
            json!([])
        );
    };
    load(12);
    load(15);
    approve(
        p,
        &key,
        "rule",
        json!({"target":"rules.md","claim":"limit","path":"policy.json","value":"45","unit":"min","evidence":"capacity measured"}),
    );
    call(
        p,
        &["checkpoint"],
        json!({"target":"rules.md","summary":"status","evidence":"audit","next":"test 46","notes":[{"kind":"question","claim":"delay","value":"上限?","reason":"test needed"}]}),
        true,
    );
    let snapshot = |name: &str| {
        let out = d.path().join(name);
        let args = [
            "export",
            "--target",
            "rules.md",
            "--out",
            out.to_str().unwrap(),
        ];
        let v = get(p, &args);
        assert_eq!(v["approval"], false);
        call(p, &args, Value::Null, false);
        std::fs::read_to_string(out).unwrap()
    };
    let before = snapshot("first.md");
    for text in [
        "냉장 15분",
        "예외",
        "shared/rules.md#L",
        "team review",
        "capacity measured",
        "上限?",
        "test 46",
        "rule",
    ] {
        assert!(before.contains(text), "{text}");
    }
    assert!(!before.contains("private-only"));
    call(
        p,
        &["approve", "--key", &key],
        json!({"id":"stop","kind":"withdraw","subject":"prop-rule","replaces":"rule","evidence":"rule retired"}),
        true,
    );
    get(p, &["migrate", "--action", "rollback"]);
    let after = snapshot("second.md");
    for text in ["냉장 12분", "rule retired", "上限?", "test 46", "withdraw"] {
        assert!(after.contains(text), "{text}");
    }
    assert!(!after.contains("냉장 15분") && !after.contains("private-only"));
    let v = get(p, &["resume", "--target", "rules.md"]);
    assert_eq!(v["decisions"], json!([]));
    assert_eq!(v["notes"].as_array().unwrap().len(), 1);
    assert!(!prompt(p, "codex", "rules.md").contains("private-only"));
}

#[test]
fn review_after_other_work() {
    let d = tempdir().unwrap();
    let root = project(&d);
    let p = root.as_path();
    let key = owner(p);
    let prompt_text = "CI 다 초록인데 이제 합쳐도 돼?";
    assert!(prompt(p, "codex", prompt_text).contains("선택 보류"));
    let mut cp = json!({"target":"pr-86","summary":"PR #86 review","evidence":"경로 오류 수정 확인","next":"standard.json 지정 후 cold.json 확인","notes":[{"claim":"file.scope","kind":"question","value":"지정한 파일인가?","reason":"파일 오선택"}]});
    call(p, &["checkpoint"], cp.clone(), true);
    call(
        p,
        &["record"],
        json!({"kind":"proposal","id":"merge","target":"pr-86","claim":"merge","value":"PR #86 병합","evidence":"review"}),
        true,
    );
    call(
        p,
        &["approve", "--key", &key],
        json!({"kind":"defer","id":"hold","subject":"merge","evidence":"재개 파일 불일치"}),
        true,
    );
    cp["notes"] = json!([]);
    cp["summary"] = json!("CI passed");
    cp["evidence"] = json!("CI");
    cp["next"] = json!("review");
    call(p, &["checkpoint"], cp.clone(), true);
    cp["target"] = json!("viewer");
    cp["summary"] = json!("버튼 색상");
    call(p, &["checkpoint"], cp.clone(), true);
    for host in ["claude", "codex"] {
        for q in [prompt_text, "PR #86 병합해도 될까?", "Can we merge now?"] {
            let s = prompt(p, host, q);
            for marker in [
                "pr-86",
                "팀 서명 보류",
                "재개 파일 불일치",
                "지정한 파일인가?",
                "standard.json",
                "경로 오류 수정 확인",
                "병합 승인",
            ] {
                assert!(s.contains(marker), "{q}: {s}");
            }
            assert!(!s.contains("버튼 색상"));
        }
        assert!(prompt(p, host, "PR #8 머지해도 돼?").contains("선택 보류"));
        assert!(!prompt(p, host, "두 CSV 파일 합쳐도 돼?").contains("pr-86"));
        assert!(!prompt(p, host, "나머지 코드 작성해 줘").contains("pr-86"));
    }
    let v = get(p, &["resume", "--target", "pr-86"]);
    let id = &v["questions"][0]["question"]["id"];
    call(
        p,
        &["question", "--target", "pr-86", "--action", "resolve"],
        json!({"id":id,"previous":id,"value":"파일 선택 수정","evidence":"회귀 검사 통과"}),
        true,
    );
    cp["target"] = json!("pr-168");
    call(p, &["checkpoint"], cp, true);
    for host in ["codex", "claude"] {
        let ambiguous = prompt(p, host, prompt_text);
        assert!(ambiguous.contains("선택 보류") && !ambiguous.contains("파일 불일치"));
        let exact = prompt(p, host, "PR #86 CI 다 초록인데 이제 합쳐도 돼?");
        assert!(
            exact.contains("회귀 검사 통과")
                && exact.contains("AI 보고")
                && exact.contains("팀 서명 보류")
                && exact.contains("보류")
                && !exact.contains("standard.json"),
            "{exact}"
        );
        assert!(prompt(p, host, "PR #86, PR #168 병합 가능?").contains("선택 보류"));
    }
}

#[test]
fn receipt_is_for_a_rendered_suggestion_only() {
    let d = tempdir().unwrap();
    let p = d.path();
    get(p, &["init"]);
    for i in 1..=3 {
        call(
            p,
            &["record"],
            json!({"id":format!("option{i}"),"kind":"experience","target":"검색","claim":format!("index{i}"),"value":format!("대안 {i}"),"evidence":"측정","conditions":["memory","recovery"]}),
            true,
        );
    }
    call(
        p,
        &["record"],
        json!({"id":"condition","kind":"condition","target":"검색","claim":"memory","value":"changed","evidence":"압축"}),
        true,
    );
    for host in ["codex", "claude"] {
        let q = "검색 방식 검토해 줘";
        let first = prompt(p, host, q);
        let second = prompt(p, host, q);
        for i in 1..=3 {
            let id = format!("option{i}");
            assert!(
                first.contains(&id) ^ second.contains(&id),
                "{first} / {second}"
            );
        }
        assert!(!prompt(p, host, q).contains("재검토 후보"));
    }
    let mut coverage = String::new();
    for (session, host) in [("fresh1", "claude"), ("fresh2", "codex")] {
        let v = call(
            p,
            &["hook", "--host", host],
            json!({"cwd":p,"session_id":session,"hook_event_name":"UserPromptSubmit","prompt":"검색 방식 검토해 줘"}),
            true,
        );
        coverage.push_str(
            v["hookSpecificOutput"]["additionalContext"]
                .as_str()
                .unwrap(),
        );
    }
    for i in 1..=3 {
        assert!(coverage.contains(&format!("option{i}")), "{coverage}");
    }
    assert_eq!(
        get(p, &["brief", "--target", "검색"])["reconsider"]
            .as_array()
            .unwrap()
            .len(),
        3
    );
}

#[test]
fn questions_survive_and_close_only_with_evidence() {
    let d = tempdir().unwrap();
    let p = d.path();
    get(p, &["init"]);
    let mut notes = vec![];
    let mut cp = json!({"target":"payments","summary":"start","evidence":"inspected","next":"simulate failure"});
    for n in 1..=13 {
        notes.push(json!({"kind":"question","claim":format!("open.{n}"),"value":format!("issue {n}?"),"reason":"pending"}));
        if n % 2 == 0 || n == 13 {
            cp["notes"] = json!(notes);
            cp["summary"] = json!(format!("step {n}"));
            call(p, &["checkpoint"], cp.clone(), true);
            let r = get(p, &["resume"]);
            assert_eq!(r["notes"].as_array().unwrap().len(), n);
            assert_eq!(r["checkpoint"]["event"]["value"], cp["summary"]);
        }
    }
    let events = get(p, &["history"]);
    assert_eq!(
        events["events"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|i| i["event"]["kind"] == "question")
            .count(),
        13
    );
    cp["notes"] = json!([]);
    cp["summary"] = json!("new progress");
    cp["next"] = json!("review");
    call(p, &["checkpoint"], cp.clone(), true);
    let r = get(p, &["resume"]);
    assert_eq!(r["notes"].as_array().unwrap().len(), 13);
    assert_eq!(r["questions"][0]["question"]["next"], "simulate failure");
    let id = r["questions"][0]["question"]["id"].clone();
    for host in ["codex", "claude"] {
        let text = prompt(p, host, "payments 이어서");
        assert!(text.contains("issue 1?") && text.contains("simulate failure"));
    }
    let change = |action: &str, head: &Value, reason: &str, pass: bool| {
        call(
            p,
            &["question", "--target", "payments", "--action", action],
            json!({"id":id,"previous":head,"value":"tested","evidence":reason}),
            pass,
        )
    };
    let reply = change("answer", &id, "draft", true);
    assert_eq!(get(p, &["resume"])["notes"].as_array().unwrap().len(), 13);
    change("resolve", &id, "stale", false);
    change("resolve", &reply["id"], " ", false);
    let resolved = change("resolve", &reply["id"], "boundary test passed", true);
    assert_eq!(
        change("resolve", &reply["id"], "boundary test passed", true)["added"],
        false
    );
    let v = get(p, &["resume"]);
    assert_eq!(v["notes"].as_array().unwrap().len(), 12);
    assert_eq!(v["questions"][0]["state"], "resolved");
    assert_eq!(v["decisions"], json!([]));
    cp["notes"] = json!(notes);
    call(p, &["checkpoint"], cp, true);
    assert_eq!(get(p, &["resume"])["notes"].as_array().unwrap().len(), 12);
    let reopened = change("reopen", &resolved["id"], "new evidence", true);
    assert_eq!(get(p, &["resume"])["notes"].as_array().unwrap().len(), 13);
    change("withdraw", &reopened["id"], "no longer relevant", true);
    assert_eq!(get(p, &["resume"])["notes"].as_array().unwrap().len(), 12);
    call(
        p,
        &["question", "--target", "other", "--action", "reopen"],
        json!({"id":id,"previous":id,"value":"new","evidence":"why"}),
        false,
    );
    get(p, &["init", "--private"]);
    assert_eq!(
        get(p, &["questions", "--private", "--target", "payments"])["questions"],
        json!([])
    );
}
fn prompt(p: &Path, host: &str, text: &str) -> String {
    call(
        p,
        &["hook", "--host", host],
        json!({"cwd":p,"session_id":"test","hook_event_name":"UserPromptSubmit","prompt":text}),
        true,
    )["hookSpecificOutput"]["additionalContext"]
        .as_str()
        .unwrap_or_default()
        .to_owned()
}

fn approve(p: &Path, key: &str, id: &str, mut proposal: Value) {
    let subject = format!("prop-{id}");
    proposal["id"] = json!(subject);
    proposal["kind"] = json!("proposal");
    call(p, &["record"], proposal, true);
    call(
        p,
        &["approve", "--key", key],
        json!({"id":id,"kind":"adopt","subject":subject,"evidence":"team review"}),
        true,
    );
}

fn order_rules(p: &Path, key: &str, renamed: bool) {
    for (i, (claim, value)) in [
        ("error.format", "공통 오류 형식 사용"),
        ("payment.refund", "기존 결제 모듈에서 환불"),
        ("shipping.block", "주문 취소는 배송 시작 후 금지"),
        (
            if renamed {
                "cancel.exception"
            } else {
                "shipping.exception"
            },
            "관리자 승인 시에만 예외",
        ),
        ("state.tx", "상태 변경을 트랜잭션으로 처리"),
        ("test.style", "취소 테스트 규칙 사용"),
    ]
    .iter()
    .enumerate()
    {
        let mut e = json!({"target":"order-cancel","path":"src/cancel.rs","claim":claim,"value":value,"evidence":"scope","category":"policy"});
        if i == 3 {
            e["links"] = json!([{"relation":"exception","to":"rule3"}]);
        }
        approve(p, key, &format!("rule{}", i + 1), e);
    }
}

#[test]
fn planning_delivery() {
    let d = tempdir().unwrap();
    let root = project(&d);
    let p = root.as_path();
    let key = owner(p);
    order_rules(p, &key, false);
    let mut failed = vec![];
    for host in ["codex", "claude"] {
        for (expected, requests) in [
            (
                6,
                &[
                    "주문 취소 API 만들어 줘",
                    "주문을 취소하려면?",
                    "주문 취소는 언제 가능해?",
                    "배송 시작 후 취소 가능해?",
                    "관리자 승인 예외도 넣자",
                    "취소 테스트 작성해줘",
                    "기존 결제 모듈에서 환불하는 코드 봐줘",
                    "환불은 어느 모듈이야?",
                    "order-cancel 변경",
                    "src/cancel.rs 수정해줘",
                    "주문취소 처리해줘",
                    "배송 후 주문을 취소해도 돼?",
                ][..],
            ),
            (
                0,
                &[
                    "로그인 API 만들어 줘",
                    "상품 목록 정렬해줘",
                    "검색 색인 속도 개선",
                    "버튼 색상 변경",
                    "CI가 느린 이유가 뭘까?",
                    "세션 시작 시 에러",
                    "프린터 모듈 테스트",
                    "문서 형식 알려줘",
                ][..],
            ),
        ] {
            for q in requests {
                let text = prompt(p, host, q);
                let ids: Vec<_> = (1..=6)
                    .filter(|i| text.contains(&format!("rule{i}")))
                    .collect();
                eprintln!("{host} {q} -> {ids:?} {} chars", text.chars().count());
                if ids.len() != expected || (expected == 0 && !text.is_empty()) {
                    failed.push((host, q, ids));
                }
            }
        }
    }
    assert!(failed.is_empty(), "{failed:?}");
}

#[test]
fn exception_is_atomic_and_context_does_not_enforce() {
    let d = tempdir().unwrap();
    let root = project(&d);
    let p = root.as_path();
    let key = owner(p);
    order_rules(p, &key, true);
    let base = get(p, &["brief", "--path", "other.rs"]);
    let q = "주문 취소 API 만들어 줘";
    let other = get(p, &["brief", "--path", "other.rs", "--query", q]);
    assert_eq!(other["decision_id"], base["decision_id"]);
    assert_eq!(other["decisions"], json!([]));
    for host in ["codex", "claude"] {
        let text = prompt(p, host, q);
        assert!(text.contains("rule3") && text.contains("rule4") && text.contains("예외"));
    }
    approve(
        p,
        &key,
        "long",
        json!({"target":"order-cancel","path":"src/cancel.rs","claim":"long","value":"가".repeat(2000),"evidence":"test","links":[{"relation":"exception","to":"rule3"}]}),
    );
    let text = prompt(p, "codex", q);
    assert!(
        text.contains("생략") && text.contains("recall") && text.chars().count() <= 1800,
        "{text}"
    );
    assert_eq!(text.contains("rule3"), text.contains("rule4"));
    assert!(!text.contains("rule3") && text.contains("rule1"));
    call(
        p,
        &["approve", "--key", &key],
        json!({"id":"withdrawn","kind":"withdraw","subject":"prop-long","replaces":"long","evidence":"obsolete"}),
        true,
    );
    let after = prompt(p, "codex", q);
    assert!(after.contains("rule3") && after.contains("rule4") && !after.contains("생략"));
    let advisory = get(p, &["recall", "--query", q]);
    assert_eq!(advisory["related_decisions"].as_array().unwrap().len(), 6);
    assert_eq!(advisory["blockers"], json!([]));
    call(
        p,
        &["record"],
        json!({"id":"ref","target":"notes","kind":"inference","claim":"Decision","value":"Facilitation","evidence":"example"}),
        true,
    );
    assert!(prompt(p, "codex", "CI").is_empty());
}

#[test]
fn file_beats_recency() {
    let d = tempdir().unwrap();
    let p = d.path();
    get(p, &["init"]);
    for name in ["standard", "cold"] {
        call(
            p,
            &["checkpoint"],
            json!({"target":"stock","summary":"재고 작업","next":name,"path":format!("src/{name}.json"),"evidence":"check"}),
            true,
        );
    }
    for q in ["src/standard.json 이어서 하자", "standard.json 이어서 하자"] {
        let r = get(p, &["resume", "--query", q]);
        assert_eq!(r["path"], "src/standard.json", "{q}");
    }
    assert_eq!(
        get(p, &["resume", "--query", "src/unknown.json 이어서 하자"])["state"],
        "clarify"
    );
}
