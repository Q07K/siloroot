use super::*;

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
