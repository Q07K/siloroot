use super::*;

#[test]
fn customer_drafts_have_a_boundary_and_expire() {
    let t = tempdir().unwrap();
    let p = project(&t);
    let key = owner(&p);
    let rule = |target: &str, claim: &str, n: &str| json!({"target":target,"claim":claim,"value":n,"unit":"hours","path":format!("{target}.rs"),"evidence":"internal-only","links":[{"relation":"affects","to":"billing"}]});
    approve(&p, &key, "retry", rule("주문", "retry.window", "48"));
    approve(&p, &key, "guard", rule("ledger", "dedup.window", "24"));
    approve(
        &p,
        &key,
        "refund",
        json!({"target":"other","claim":"refund","value":"즉시 환불","path":"other.rs","evidence":"other customers only"}),
    );
    let args = ["explain", "--path", "주문.rs", "--audience", "customer"];
    let draft = || get(&p, &args)["draft"].clone();
    let mut check = args.to_vec();
    check.extend(["--action", "verify"]);
    let gap = draft();
    assert!(gap["text"].as_str().unwrap().contains("24시간"));
    assert_eq!(call(&p, &check, gap.clone(), true)["matches_draft"], true);
    for addition in [
        "즉시 환불해 드리겠습니다.",
        "현재 조사 중입니다.",
        "안전합니다.",
    ] {
        let mut changed = gap.clone();
        changed["text"] = json!(format!("{} {}", gap["text"], addition));
        call(&p, &check, changed, false);
    }
    call(
        &p,
        &["approve", "--key", &key],
        json!({"kind":"withdraw","id":"removed","subject":"prop-guard","replaces":"guard","evidence":"private-reason"}),
        true,
    );
    call(&p, &check, gap, false);
    let withdrawn = draft();
    for s in ["48시간", "추가 확인"] {
        assert!(withdrawn["text"].as_str().unwrap().contains(s));
    }
    for s in [
        "환불",
        "확인 중",
        "internal-only",
        "private-reason",
        "주문.rs",
    ] {
        assert!(!withdrawn.to_string().contains(s));
    }
    for host in ["codex", "claude"] {
        let m = prompt(
            &p,
            host,
            "주문 재처리 때문에 고객이 걱정하는데, 중복 청구가 절대 없다고 안내해도 돼?",
        );
        assert!(
            m.contains("고객 안내 초안") && m.contains("약속 금지") && m.contains("48시간"),
            "{m}"
        );
        assert!(!prompt(&p, host, "로그인 오류 처리해줘").contains("고객 안내 초안"));
    }
    approve(&p, &key, "now", rule("ledger2", "dedup.window", "48"));
    call(&p, &check, withdrawn, false);
    assert!(draft()["text"].as_str().unwrap().contains("기록상"));
    assert!(draft()["text"].as_str().unwrap().contains("운영"));
    let mut private = args.to_vec();
    private.push("--private");
    get(&p, &["init", "--private"]);
    call(&p, &private, Value::Null, false);
}
use std::fs;

fn import(p: &Path, source: &Path) -> Value {
    let from = source.to_str().unwrap();
    let plan = get(p, &["migrate", "--action", "plan", "--source", from]);
    get(
        p,
        &[
            "migrate",
            "--action",
            "apply",
            "--source",
            from,
            "--revision",
            plan["revision"].as_str().unwrap(),
        ],
    )
}

#[test]
fn explicit_migration_only_no_writes() {
    let t = tempdir().unwrap();
    let p = project(&t);
    let q = "기존 자료를 신규 SiloRoot 구성으로 마이그레이션해 줘";
    assert_eq!(prompt(&p, "claude", q), "");
    let docs = p.join(".siloroot/shared/decisions");
    fs::create_dir_all(&docs).unwrap();
    fs::write(docs.join("orders.md"),"---\ntype: decision\nstatus: 확정\n---\n# 주문 취소\n배송 후 주문 취소 금지\n### 예외\n관리자 별도 승인").unwrap();
    let nested = p.join("src");
    fs::create_dir(&nested).unwrap();
    for host in ["codex", "claude"] {
        for no in [
            "로그인 버그 고쳐줘",
            "DB 마이그레이션 코드 점검",
            "SiloRoot 이전 결정 알려줘",
            "SiloRoot 마이그레이션 하지 마",
        ] {
            assert_eq!(prompt(&p, host, no), "");
        }
        let msg = prompt(&nested, host, q);
        for s in [
            "migrate --action plan",
            "--private",
            "rollback",
            "승인",
            "빌드",
            "원본",
        ] {
            assert!(msg.contains(s), "{msg}");
        }
        assert!(!msg.contains("관리자"));
        assert!(!p.join(".siloroot-memory").exists());
        let empty = get(&p, &["doctor"]);
        assert_eq!(empty["initialized"], false);
        assert_eq!(empty["legacy"], true);
    }
    get(&p, &["init"]);
    get(&p, &["init", "--private"]);
    call(
        &p,
        &["personal", "--private", "--target", "orders"],
        json!({"source":"user-stated","claim":"limit","value":"secret-example","evidence":"typed"}),
        true,
    );
    let first = import(&p, &p);
    assert!(first["added"].as_u64().unwrap() > 0);
    assert_eq!(import(&p, &p)["added"], 0);
    for host in ["codex", "claude"] {
        assert!(prompt(&p, host, q).contains("migrate --action status"));
        let after = prompt(&p, host, "주문 취소 API 만들어 줘");
        assert!(
            after.contains("관리자")
                && after.contains("배송")
                && after.contains("미승인")
                && !after.contains("secret-example")
        );
    }
    call(
        &p,
        &["checkpoint"],
        json!({"target":"orders","summary":"진척","evidence":"test","next":"다음"}),
        true,
    );
    get(&p, &["migrate", "--action", "rollback"]);
    assert_eq!(get(&p, &["resume"])["checkpoint"]["event"]["value"], "진척");
}
#[test]
fn stage_trial_without_repinning_or_sharing_private_data() {
    let t = tempdir().unwrap();
    let p = project(&t);
    let dir = p.join(".siloroot/shared");
    fs::create_dir_all(&dir).unwrap();
    fs::write(dir.join("policy.md"), "# 반품\n반품 한도 3회").unwrap();
    get(&p, &["init"]);
    import(&p, &p);
    get(&p, &["init", "--private"]);
    call(
        &p,
        &["record", "--private"],
        event("personal", "proposal", "secret text"),
        true,
    );
    call(
        &p,
        &["checkpoint"],
        json!({"target":"returns","summary":"반품","next":"검사","evidence":"test","notes":[{"kind":"question","claim":"period","value":"기한?","reason":"미정"}]}),
        true,
    );
    let key = t.path().join("test.key");
    let k = key.to_str().unwrap();
    let public = get(&p, &["keygen", "--out", k]);
    let out = t.path().join("team-copy");
    let args = [
        "team",
        "--action",
        "stage",
        "--out",
        out.to_str().unwrap(),
        "--team",
        "store",
        "--owner",
        public["owner"].as_str().unwrap(),
    ];
    let staged = get(&p, &args);
    assert_eq!(staged["adoptions"], 0);
    assert!(!out.join(".siloroot-memory/private.sqlite3").exists());
    let history = get(&out, &["history"]);
    assert_eq!(history, get(&p, &["history"]));
    assert!(history.to_string().contains("기한?") && !history.to_string().contains("secret text"));
    let subject = history["events"]
        .as_array()
        .unwrap()
        .iter()
        .find(|e| e["event"]["value"] == "반품 한도 3회")
        .unwrap()["event"]["id"]
        .clone();
    call(
        &out,
        &["approve", "--key", k],
        json!({"id":"limit","subject":subject,"kind":"adopt","evidence":"owner review"}),
        true,
    );
    assert_eq!(get(&p, &["init"])["owner"], "");
    assert_eq!(get(&out, &["init"])["owner"], public["owner"]);
    call(&p, &args, Value::Null, false);
    let mut again = args;
    again[4] = t.path().to_str().unwrap();
    call(&out, &again, Value::Null, false);
    call(
        &p,
        &["init", "--owner", public["owner"].as_str().unwrap()],
        Value::Null,
        false,
    );
}

fn post(p: &Path, host: &str, path: &str) -> Value {
    call(
        p,
        &["hook", "--host", host],
        json!({"cwd":p,"session_id":"editing","tool_use_id":path,"hook_event_name":"PostToolUse","tool_input":{"file_path":path,"content":"untrusted edit content"}}),
        true,
    )
}
#[test]
fn another_host_sees_uncheckpointed_edits_without_making_up_intent() {
    let t = tempdir().unwrap();
    let p = project(&t);
    let k = owner(&p);
    let file = "orders.json";
    fs::write(p.join(file), r#"{"tries":3}"#).unwrap();
    approve(
        &p,
        &k,
        "limit",
        json!({"target":"orders","path":file,"claim":"tries","value":"3","source":"json:/tries","evidence":"approved"}),
    );
    call(
        &p,
        &["checkpoint"],
        json!({"target":"orders","path":file,"summary":"주문 재처리","evidence":"운영 회의","next":"재검사","notes":[{"kind":"question","claim":"rollback","value":"복구 가능?","reason":"운영"}]}),
        true,
    );
    fs::write(p.join(file), r#"{"tries":2}"#).unwrap();
    let msg = post(&p, "codex", file);
    assert!(msg.to_string().contains("불일치"));
    let r = get(&p, &["resume", "--target", "orders"]);
    assert_eq!(r["recent_edit"]["host"], "codex");
    assert_eq!(r["recent_edit"]["evidence"]["mismatched"], 1);
    assert_eq!(r["state"], "reconcile");
    let answer = prompt(&p, "claude", "주문 이어서 하자");
    for needle in ["codex", "이유 미기록", "복구 가능?", "현재 값 2"] {
        assert!(answer.contains(needle), "{answer}")
    }
    assert!(
        !get(&p, &["history"])
            .to_string()
            .contains("untrusted edit content")
    );
    post(&p, "claude", ".siloroot/private/notes/a.md");
    assert!(!get(&p, &["history"]).to_string().contains("private/notes"));
    fs::write(p.join("other.rs"), "x").unwrap();
    post(&p, "claude", "other.rs");
    let ask = get(&p, &["resume"]);
    assert_eq!(ask["reason"], "unassigned-edit");
    assert_eq!(ask["state"], "clarify");
    let selected = get(&p, &["resume", "--path", "other.rs"]);
    assert_eq!(selected["state"], "inspect");
    assert_eq!(selected["recent_edit"]["host"], "claude");
    assert_eq!(
        get(&p, &["resume", "--target", "orders"])["state"],
        "reconcile"
    );
}
#[test]
fn audit_checks_final_files_and_reports_missing_coverage() {
    let t = tempdir().unwrap();
    let p = project(&t);
    let k = owner(&p);
    for (file, source) in [("orders.json", "json:/tries"), ("other.rs", "")] {
        approve(
            &p,
            &k,
            file,
            json!({"target":"orders","path":file,"claim":"tries","value":"3","source":source,"evidence":"required"}),
        );
    }
    fs::write(p.join("orders.json"), r#"{"tries":2}"#).unwrap();
    let input = json!(["orders.json", "other.rs", "none.rs", "orders.json"]);
    let r = call(&p, &["audit"], input, true);
    assert_eq!(r["files"].as_array().unwrap().len(), 3);
    assert_eq!(
        r["counts"],
        json!({"mismatch":1,"unverified":1,"unscoped":1,"blocked":0,"review":0,"matched":0})
    );
    assert_eq!(r["complete"], false);
    for path in ["orders.json", "other.rs", "none.rs", "../escape"] {
        call(&p, &["audit", "--action", "enforce"], json!([path]), false);
    }
    fs::write(p.join("orders.json"), r#"{"tries":3}"#).unwrap();
    assert_eq!(
        get(
            &p,
            &["audit", "--action", "enforce", "--path", "orders.json"]
        )["complete"],
        true
    );
    approve(
        &p,
        &k,
        "conflict",
        json!({"target":"orders","path":"orders.json","claim":"tries","value":"4","source":"json:/tries","evidence":"conflict"}),
    );
    assert_eq!(
        get(&p, &["audit", "--path", "orders.json"])["counts"]["blocked"],
        1
    );
}
#[test]
fn multiple_topic_delivery_sample() {
    let t = tempdir().unwrap();
    let p = project(&t);
    let key = owner(&p);
    let cases = [
        ("cancellation", "배송 시작 후 주문 취소 제한"),
        ("login", "로그인 실패 제한"),
        ("stock", "재고 선점 해제 기준"),
        ("delivery", "묶음 배송 요금 계산"),
        ("voucher", "쿠폰 중복 사용 금지"),
    ];
    for (topic, value) in cases {
        approve(
            &p,
            &key,
            topic,
            json!({"target":topic,"path":format!("{topic}.rs"),"claim":"base","value":value,"evidence":"scope"}),
        );
        approve(
            &p,
            &key,
            &format!("ex-{topic}"),
            json!({"target":topic,"path":format!("{topic}.rs"),"claim":"special","category":"exception","value":"담당자 검토","evidence":"scope","links":[{"relation":"exception","to":topic}]}),
        );
    }
    let requests = [
        ("주문 취소 API 좀 만들어 줘", "cancellation"),
        ("관리자도 주문을 취소할 수 있어?", "cancellation"),
        ("취소 요청이 들어오면 주문 상태 확인해줘", "cancellation"),
        ("로그인 실패 카운트 바꿔줘", "login"),
        ("계정 로그인 실패하면 잠깐 막아", "login"),
        ("재고 선점 언제 풀어?", "stock"),
        ("선점 해제 시점 조정해 줘", "stock"),
        ("묶음 배송 얼마야?", "delivery"),
        ("배송 요금 계산이 이상해", "delivery"),
        ("쿠폰 중복 막아야 하지?", "voucher"),
        ("중복으로 쿠폰 쓰면 어떻게 돼?", "voucher"),
        ("쿠폰 사용 화면 보완해줘", "voucher"),
        ("배송 주소 오타 수정", ""),
        ("실패 로그에 시간도 찍어줘", ""),
        ("대시보드 배경을 파랗게 바꿔", ""),
        ("정렬 순서를 바꾸자", ""),
        ("설정 파일 정리해줘", ""),
        ("파일 중복 제거해 줘", ""),
        ("빌드 속도 좀 봐줘", ""),
        ("백업 시작 시간 바꾸자", ""),
    ];
    let mut failures = vec![];
    for h in ["codex", "claude"] {
        for (q, want) in requests {
            let output = prompt(&p, h, q);
            let hits: Vec<_> = cases
                .iter()
                .filter(|(topic, _)| output.contains(&format!("ex-{topic}")))
                .map(|(topic, _)| *topic)
                .collect();
            let ok = if want.is_empty() {
                output.is_empty()
            } else {
                hits == [want] && output.contains(&format!(" {want} "))
            };
            if !ok {
                failures.push((h, q, want, hits));
            }
        }
    }
    assert!(failures.is_empty(), "{failures:?}");
}

fn replace(p: &Path, key: &str, id: &str, previous: &str, target: &str, value: &str) {
    let proposal = format!("{id}-proposal");
    call(
        p,
        &["record"],
        json!({"id":proposal,"kind":"proposal","target":target,"claim":"provider","path":"provider.json","value":value,"evidence":"environment"}),
        true,
    );
    call(
        p,
        &["approve", "--key", key],
        json!({"id":id,"kind":"adopt","subject":proposal,"replaces":previous,"evidence":"review"}),
        true,
    );
}
#[test]
fn review_context_not_just_config() {
    let t = tempdir().unwrap();
    let p = project(&t);
    let k = owner(&p);
    fs::write(p.join("orders.json"), r#"{"tries":3}"#).unwrap();
    replace(&p, &k, "provider-v1", "", "결제사", "Alpha");
    approve(
        &p,
        &k,
        "retry",
        json!({"target":"주문","path":"orders.json","claim":"retry.count","value":"3","source":"json:/tries","evidence":"idempotency"}),
    );
    let proof = |env: &str| json!({"target":"charge","path":"payment.md","category":"evidence","claim":"dedup","value":"같은 요청에 한 번만 청구","evidence":"contract","links":[{"relation":"context","to":env},{"relation":"supports","to":"retry"}]});
    approve(&p, &k, "proof-v1", proof("provider-v1"));
    let view = || get(&p, &["brief", "--path", "orders.json"]);
    let base = view();
    let before = get(&p, &["history"])["events"]
        .as_array()
        .unwrap()
        .last()
        .unwrap()["recorded"]
        .as_str()
        .unwrap()
        .to_owned();
    assert_eq!(base["reviews"], json!([]));
    replace(&p, &k, "provider-v2", "provider-v1", "결제사", "Beta");
    let r = view();
    assert_eq!(r["policy_id"], base["policy_id"]);
    assert_eq!(r["verification"]["matched"], 1);
    assert_eq!(r["verification"]["review"], 1);
    assert_eq!(r["reviews"][0]["reason"], "context-changed");
    assert_eq!(r["reviews"][0]["subject"], "retry");
    assert_eq!(r["blockers"], json!([]));
    assert_eq!(
        get(
            &p,
            &["brief", "--path", "orders.json", "--known-at", &before]
        )["reviews"],
        json!([])
    );
    assert_eq!(
        get(&p, &["brief", "--path", "unrelated.rs"])["reviews"],
        json!([])
    );
    for host in ["codex", "claude"] {
        let message = prompt(&p, host, "결제사 변경 검토해 줘");
        for s in ["전제", "Alpha", "Beta", "retry.count", "재확인"] {
            assert!(message.contains(s), "{message}");
        }
    }
    let customer = get(
        &p,
        &["explain", "--path", "orders.json", "--audience", "customer"],
    );
    assert_eq!(customer["verification"]["review"], 1);
    assert!(!customer.to_string().contains("Alpha"));
    let mut untrusted = proof("provider-v2");
    untrusted["id"] = json!("maybe");
    untrusted["kind"] = json!("proposal");
    call(&p, &["record"], untrusted, true);
    assert_eq!(view()["verification"]["review"], 1);
    replace(&p, &k, "provider-v3", "provider-v2", "결제사", "Gamma");
    approve(&p, &k, "outdated", proof("provider-v2"));
    assert_eq!(view()["verification"]["review"], 2);
    approve(&p, &k, "current", proof("provider-v3"));
    assert_eq!(view()["reviews"], json!([]));
    assert_eq!(view()["policy_id"], base["policy_id"]);
}
#[test]
fn revisit_deferred_alternative_on_context_change() {
    let t = tempdir().unwrap();
    let p = project(&t);
    let k = owner(&p);
    replace(&p, &k, "runtime1", "", "runtime", "low-memory");
    call(
        &p,
        &["record"],
        json!({"id":"s","kind":"proposal","target":"index","path":"find.rs","claim":"method","value":"B","evidence":"measure"}),
        true,
    );
    call(
        &p,
        &["approve", "--key", &k],
        json!({"id":"later","kind":"defer","subject":"s","evidence":"too much memory"}),
        true,
    );
    approve(
        &p,
        &k,
        "bench",
        json!({"target":"bench","claim":"peak","value":"over budget","evidence":"sample","links":[{"relation":"context","to":"runtime1"},{"relation":"refutes","to":"later"}]}),
    );
    replace(&p, &k, "runtime2", "runtime1", "runtime", "more-memory");
    let r = get(&p, &["brief", "--path", "find.rs"]);
    assert_eq!(r["deferred"].as_array().unwrap().len(), 1);
    assert_eq!(r["decisions"], json!([]));
    assert_eq!(r["reviews"][0]["relation"], "refutes");
    assert!(prompt(&p, "codex", "runtime 변경").contains("보류안"));
}
#[test]
fn environment_change_excludes_old_duration() {
    let t = tempdir().unwrap();
    let p = project(&t);
    let k = owner(&p);
    replace(&p, &k, "old", "", "provider", "old");
    let rule = |claim: &str| json!({"target":"charge","claim":claim,"value":"48","unit":"hours","evidence":"scope","path":"order.json"});
    approve(&p, &k, "retry", rule("retry.window"));
    let mut guard = rule("dedup.window");
    guard["links"] = json!([{"relation":"context","to":"old"}]);
    approve(&p, &k, "guard", guard.clone());
    let v = || get(&p, &["brief", "--path", "order.json"]);
    assert_eq!(v()["reviews"][0]["state"], "covered");
    replace(&p, &k, "new", "old", "provider", "new");
    let r = v();
    assert!(
        !r["reviews"]
            .as_array()
            .unwrap()
            .iter()
            .any(|x| x["state"] == "covered")
    );
    assert_eq!(r["verification"]["review"], 1);
    guard["links"][0]["to"] = json!("new");
    approve(&p, &k, "guard2", guard);
    assert_eq!(v()["verification"]["review"], 0);
    assert_eq!(v()["reviews"][0]["state"], "covered");
}

#[test]
fn explicit_private_search_finds_current_preferences_without_the_target_id() {
    let t = tempdir().unwrap();
    let p = project(&t);
    get(&p, &["init"]);
    get(&p, &["init", "--private"]);
    let write = |target: &str, source: &str, value: &str, previous: &str| {
        call(
            &p,
            &["personal", "--private", "--target", target],
            json!({"source":source,"claim":"layout","value":value,"evidence":"synthetic","previous":previous}),
            true,
        )
    };
    let old = write("answer-style", "user-stated", "목록에 접두어 표시", "");
    write(
        "answer-style",
        "user-stated",
        "접두어 생략",
        old["id"].as_str().unwrap(),
    );
    write("answer-style", "ai-inference", "접두어 옆에 번호", "");
    write("another", "user-stated", "별도 문구", "");
    let args = ["recall", "--private", "--query", "접두어를"];
    let found = get(&p, &args);
    let rows = found["preferences"]
        .as_array()
        .expect("explicit private keyword search");
    assert_eq!(rows.len(), 2);
    assert!(
        rows.iter()
            .any(|r| r["event"]["value"] == "접두어 생략" && r["event"]["source"] == "user-stated")
    );
    assert!(rows.iter().any(|r| r["event"]["source"] == "ai-inference"));
    assert!(!found.to_string().contains("목록에") && !found.to_string().contains("별도 문구"));
    assert_eq!(found["decisions"], json!([]));
    assert_eq!(found["partial"], false);
    let mut limited = args.to_vec();
    limited.extend(["--limit", "1"]);
    let cut = get(&p, &limited);
    assert_eq!(cut["preferences"].as_array().unwrap().len(), 1);
    assert_eq!(cut["partial"], true);
    assert_eq!(
        get(&p, &["recall", "--private", "--query", "무관한검색"])["preferences"],
        json!([])
    );
    for query in [
        &["recall", "--private"][..],
        &["recall", "--query", "접두어"],
        &["brief", "--target", "answer-style"],
    ] {
        let v = get(&p, query);
        assert!(v.get("preferences").is_none() && !v.to_string().contains("접두어 생략"));
    }
    for host in ["claude", "codex"] {
        assert!(!prompt(&p, host, "접두어").contains("생략"));
    }
}

fn start(p: &Path, h: &str) -> String {
    let res = call(
        p,
        &["hook", "--host", h],
        json!({"cwd":p,"hook_event_name":"SessionStart","session_id":"next"}),
        true,
    );
    res["hookSpecificOutput"]["additionalContext"]
        .as_str()
        .unwrap()
        .to_owned()
}

#[test]
fn proposal_from_personal_is_explicit_scoped_and_independent() {
    let t = tempdir().unwrap();
    let p = project(&t);
    let k = owner(&p);
    let other = t.path().join("other");
    fs::create_dir(&other).unwrap();
    let org = get(&p, &["init"]);
    get(
        &other,
        &[
            "init",
            "--team",
            "shop",
            "--owner",
            org["owner"].as_str().unwrap(),
        ],
    );
    for h in ["codex", "claude"] {
        let msg = prompt(&p, h, "나는 짧은 설명이 좋아");
        assert!(
            msg.contains("개인 선호") && msg.contains("저장") && !msg.contains("짧은 설명"),
            "{msg}"
        );
        assert!(prompt(&p, h, "이건 SiloRoot에 자동 기록했나?").contains("미확인"));
        assert_eq!(prompt(&p, h, "호출 기록을 정렬해 줘"), "");
        assert!(prompt(&p, h, "개인 선호를 팀 컨벤션으로 바꾸고 싶어").contains("preview"));
    }
    assert_eq!(
        get(&p, &["history", "--private"])["events"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    let personal = ["personal", "--private", "--target", "my-notes"];
    let save = |source: &str, value: &str, previous: &str| {
        call(&p,&personal,json!({"source":source,"value":value,"claim":"my-private-claim","evidence":"private-source","previous":previous}),true)["id"].as_str().unwrap().to_string()
    };
    let id = save("user-stated", "private-only", "");
    let guess = save("ai-inference", "guess-only", "");
    let draft = json!({"preference":id,"target":"assistant.response","claim":"brevity","value":"요약을 먼저 제공합니다","evidence":"팀 검토용 문안","path":""});
    let check = |body: Value, ok: bool| {
        call(
            &p,
            &[
                "personal",
                "--private",
                "--target",
                "my-notes",
                "--action",
                "preview",
            ],
            body,
            ok,
        )
    };
    let submit = |body: Value, revision: &str, ok: bool| {
        call(
            &p,
            &[
                "personal",
                "--private",
                "--target",
                "my-notes",
                "--action",
                "propose",
                "--revision",
                revision,
            ],
            body,
            ok,
        )
    };
    let preview = check(draft.clone(), true);
    let revision = preview["revision"].as_str().unwrap();
    let public = preview["proposal"]["id"].as_str().unwrap();
    assert_eq!(preview["proposal"]["category"], "convention");
    assert_eq!(preview["proposal"]["kind"], "proposal");
    assert!(
        get(&p, &["history"])["events"]
            .as_array()
            .unwrap()
            .is_empty()
    );
    let mut changed = draft.clone();
    changed["value"] = json!("different");
    submit(changed, revision, false);
    for (field, v) in [
        ("preference", guess.as_str()),
        ("target", "docs"),
        ("value", "token=example"),
        ("path", "other/"),
        ("evidence", "private-source"),
        ("value", "prefix private-only"),
        ("claim", id.as_str()),
        ("id", "override"),
    ] {
        let mut bad = draft.clone();
        bad[field] = json!(v);
        check(bad, false);
    }
    call(
        &p,
        &[
            "personal",
            "--target",
            "my-notes",
            "--action",
            "propose",
            "--revision",
            revision,
        ],
        draft.clone(),
        false,
    );
    assert!(
        get(&p, &["history"])["events"]
            .as_array()
            .unwrap()
            .is_empty()
    );
    assert_eq!(submit(draft.clone(), revision, true)["added"], true);
    assert_eq!(submit(draft.clone(), revision, true)["added"], false);
    assert_eq!(get(&p, &["history"])["events"].as_array().unwrap().len(), 1);
    let source = get(&p, &["recall", "--private", "--target", "my-notes"]);
    assert_eq!(source["preferences"].as_array().unwrap().len(), 2);
    assert_eq!(source["proposal_requests"][0]["proposal"], public);
    let val = draft["value"].as_str().unwrap();
    for host in ["codex", "claude"] {
        assert!(!start(&p, host).contains(val));
    }
    let decide = |name: &str, subject: &str, kind: &str, prior: &str| {
        call(
            &p,
            &["approve", "--key", &k],
            json!({"id":name,"subject":subject,"kind":kind,"replaces":prior,"evidence":"reviewed"}),
            true,
        )
    };
    decide("new-rule", public, "adopt", "");
    let receive = || {
        let bundle = call(
            &p,
            &["team", "--action", "publish", "--key", &k],
            Value::Null,
            true,
        );
        for raw in [bundle.to_string(), get(&p, &["history"]).to_string()] {
            for s in [
                "my-notes",
                "private-only",
                "private-source",
                "my-private-claim",
                "guess-only",
                &id,
                &guess,
                revision,
            ] {
                assert!(!raw.contains(s), "{s}")
            }
        }
        call(&other, &["team", "--action", "receive"], bundle, true);
    };
    receive();
    for host in ["codex", "claude"] {
        assert!(start(&p, host).contains(val));
        assert!(start(&other, host).contains(val));
    }
    let mut docs = draft.clone();
    docs["target"] = json!("manual");
    docs["value"] = json!("도입부 길이 제한");
    docs["path"] = json!("guides/");
    let scoped = check(docs.clone(), true);
    let token = scoped["revision"].as_str().unwrap();
    submit(docs.clone(), token, true);
    decide(
        "scoped",
        scoped["proposal"]["id"].as_str().unwrap(),
        "adopt",
        "",
    );
    assert_eq!(
        get(&p, &["brief", "--path", "guides/a.md"])["verification"]["approved"],
        1
    );
    assert_eq!(
        get(&p, &["brief", "--path", "elsewhere.md"])["verification"]["approved"],
        0
    );
    assert!(!start(&p, "claude").contains("도입부 길이 제한"));
    let updated = save("user-stated", "revised-private", &id);
    submit(draft.clone(), revision, false);
    assert!(start(&p, "claude").contains(val));
    decide("end", public, "withdraw", "new-rule");
    receive();
    for host in ["codex", "claude"] {
        assert!(!start(&other, host).contains(val));
    }
    assert!(
        get(&p, &["recall", "--private", "--target", "my-notes"])["preferences"]
            .to_string()
            .contains(&updated)
    );
}

#[test]
fn response_conventions_do_not_apply_ambiguous_or_conditional_instructions() {
    let t = tempdir().unwrap();
    let p = project(&t);
    let k = owner(&p);
    let rule = |value: &str| json!({"category":"convention","target":"assistant.response","claim":"opening","value":value,"evidence":"review"});
    approve(&p, &k, "one", rule("first-form"));
    assert!(start(&p, "claude").contains("first-form"));
    approve(&p, &k, "two", rule("second-form"));
    for h in ["codex", "claude"] {
        let s = start(&p, h);
        assert!(!s.contains("first-form") && !s.contains("second-form"));
        assert!(s.contains("brief --target assistant.response"));
    }
    let t = tempdir().unwrap();
    let p = project(&t);
    let k = owner(&p);
    let mut conditional = rule("conditional-form");
    conditional["conditions"] = json!(["only-audits"]);
    approve(&p, &k, "conditional", conditional);
    for h in ["codex", "claude"] {
        assert!(!start(&p, h).contains("conditional-form"));
    }
}

#[test]
fn automatic_preferences_are_private_versioned_and_shareable_only_by_proposal() {
    let t = tempdir().unwrap();
    let p = project(&t);
    let k = owner(&p);
    let private = ["history", "--private"];
    let ask = "그.. 아이콘 사용은 좋은데 이모지 사용은 싫어";
    let msg = prompt(&p, "codex", ask);
    assert!(
        msg.contains("개인 선호") && msg.contains("자동 저장") && msg.contains("2건"),
        "{msg}"
    );
    let before = get(&p, &private);
    let events = before["events"].as_array().unwrap();
    assert_eq!(events.len(), 2);
    for f in events {
        assert_eq!(f["scope"], "private");
        assert_eq!(f["event"]["source"], "user-stated");
        assert_eq!(f["event"]["kind"], "preference");
        assert_eq!(f["event"]["target"], "response-style");
        assert!(f["event"]["evidence"].as_str().unwrap().contains("codex"));
    }
    assert!(!before.to_string().contains(ask));
    let lookup = || get(&p, &["recall", "--private", "--query", "이모지"])["preferences"].clone();
    let prev = lookup()[0]["event"].clone();
    assert_eq!(prev["claim"], "emoji");
    assert!(prev["value"].as_str().unwrap().contains("않"));
    assert!(
        events
            .iter()
            .any(|f| f["event"]["claim"] == "icons"
                && !f["event"]["value"].to_string().contains("않"))
    );
    assert!(prompt(&p, "claude", ask).contains("중복"));
    assert_eq!(get(&p, &private), before);
    let draft = json!({"preference":prev["id"],"target":"assistant.response","path":"","claim":"render","value":"공식 안내문은 문자 위주로 작성","evidence":"검토 예시"});
    let check = [
        "personal",
        "--private",
        "--target",
        "response-style",
        "--action",
        "preview",
    ];
    let review = call(&p, &check, draft.clone(), true);
    assert_eq!(review["scope"], "preview");
    assert!(prompt(&p, "claude", "이제는 이모지를 좋아해").contains("자동 저장"));
    call(&p, &check, draft, false);
    let changed = lookup();
    assert_eq!(changed.as_array().unwrap().len(), 1);
    assert_eq!(changed[0]["event"]["replaces"], prev["id"]);
    assert!(!changed[0]["event"]["value"].to_string().contains("않"));
    assert!(prompt(&p, "codex", "I like emojis.").contains("중복"));
    assert_eq!(get(&p, &private)["events"].as_array().unwrap().len(), 3);
    assert_eq!(get(&p, &["history"])["events"], json!([]));
    assert!(get(&p, &["trace"])["calls"].as_array().unwrap().is_empty());
    for h in ["codex", "claude"] {
        for text in [
            start(&p, h),
            prompt(&p, h, "이모지 관련 문서 찾아줘"),
            prompt(&p, h, "오늘 할 일 요약해줘"),
        ] {
            assert!(!text.contains("아이콘") && !text.contains("이모지"));
        }
    }
    let packet = call(
        &p,
        &["team", "--action", "publish", "--key", &k],
        Value::Null,
        true,
    );
    assert!(
        packet["payload"]["data"]["proofs"]
            .as_array()
            .unwrap()
            .is_empty()
    );
    assert!(!packet.to_string().contains("이모지"));
}

#[test]
fn automatic_capture_ignores_ephemeral_quoted_sensitive_and_ambiguous_requests() {
    let t = tempdir().unwrap();
    let p = project(&t);
    get(&p, &["init"]);
    for h in ["codex", "claude"] {
        for q in [
            "이번에만 이모지 없이 답변해 줘",
            "예시: 나는 짧은 답변이 좋아",
            "이모지가 좋아?",
            "나는 짧은 설명이 좋은지 모르겠어",
            "동료는 이모지가 싫어",
            "사용자가 이모지가 싫어 라고 했어",
            "나는 이모지가 좋아. 기억하지 마",
            "이모지가 좋아도 저장하지 마",
            "나는 이모지가 좋아\n토큰은 secret",
            "나는 이모지가 좋아. token=example",
            "이모지가 좋아. 로그인 코드 고쳐줘",
            "이모지가 좋지만 이모지는 싫어",
            "팀 컨벤션으로 이모지 사용 금지",
            "나는 이모지가 싫지 않아",
            "나는 이모지를 선호하지 않는 게 아니야",
            "My friend says I like icons",
            "I prefer tables for this answer only",
            "I prefer coffee",
            "I prefer not to save my preferences",
            "Don't remember this. I prefer concise answers.",
            "I prefer tables, password=1234",
            "‘나는 표가 좋아’",
            "I prefer tables?",
            "/test I like icons",
        ] {
            assert!(!prompt(&p, h, q).contains("자동 저장 완료"), "{q}");
            assert!(!p.join(".siloroot-memory/private.sqlite3").exists(), "{q}");
        }
    }
    assert_eq!(get(&p, &["history"])["events"], json!([]));
}

#[test]
fn automatic_capture_does_not_require_manual_init_and_can_be_paused() {
    let t = tempdir().unwrap();
    let p = project(&t);
    let q = "나는 짧은 설명이 좋아";
    assert!(prompt(&p, "codex", q).is_empty());
    assert!(!p.join(".siloroot-memory").exists());
    get(&p, &["init"]);
    assert!(prompt(&p, "codex", q).contains("자동 저장"));
    let cfg = |action: &str| get(&p, &["personal", "--private", "--action", action]);
    assert_eq!(cfg("pause")["automatic"], false);
    assert!(prompt(&p, "claude", "I prefer tables").contains("꺼져"));
    assert_eq!(
        get(&p, &["history", "--private"])["events"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    assert_eq!(cfg("resume")["automatic"], true);
    assert!(prompt(&p, "claude", "I prefer tables").contains("자동 저장"));
    assert!(prompt(&p, "codex", "앞으로 한국어로 답변해 줘").contains("자동 저장"));
    assert_eq!(
        get(&p, &["history", "--private"])["events"]
            .as_array()
            .unwrap()
            .len(),
        3
    );
    call(&p, &["personal", "--action", "pause"], Value::Null, false);
    let t = tempdir().unwrap();
    let p = project(&t);
    get(&p, &["init"]);
    fs::create_dir(p.join(".siloroot-memory/private.sqlite3")).unwrap();
    assert!(prompt(&p, "codex", q).contains("저장 실패"));
    assert_eq!(get(&p, &["history"])["events"], json!([]));
}

#[test]
fn host_reports_automatic_preferences_without_reading_back_private_records() {
    let t = tempdir().unwrap();
    let p = project(&t);
    let args = [
        "personal",
        "--private",
        "--action",
        "capture",
        "--host",
        "codex",
    ];
    let pref = json!({"claim":"review.focus","value":"재현 조건을 가장 먼저 명시"});
    call(&p, &args, pref.clone(), false);
    get(&p, &["init"]);
    call(
        &p,
        &["personal", "--action", "capture", "--host", "codex"],
        pref.clone(),
        false,
    );
    for invalid in [
        json!({"claim":"x","value":"password=danger"}),
        json!({"claim":"person@example.test","value":"summary"}),
        json!({"claim":"review","value":"one\ntwo"}),
        json!({"claim":"x","value":"x","source":"user-stated"}),
        json!({"claim":"x","value":"x","target":"assistant.response"}),
    ] {
        call(&p, &args, invalid, false);
    }
    assert!(!p.join(".siloroot-memory/private.sqlite3").exists());
    let ret = call(&p, &args, pref.clone(), true);
    assert_eq!(ret["added"], true);
    assert_eq!(ret["scope"], "private");
    assert_eq!(ret["approval"], false);
    assert!(!ret.to_string().contains("재현"));
    let mut peer = args;
    peer[5] = "claude";
    assert_eq!(call(&p, &peer, pref.clone(), true)["added"], false);
    let cfg = |action: &str| get(&p, &["personal", "--private", "--action", action]);
    cfg("pause");
    assert_eq!(
        call(
            &p,
            &peer,
            json!({"claim":"test.behavior","value":"테스트 설명을 우선"}),
            true
        )["automatic"],
        false
    );
    assert_eq!(cfg("status")["automatic"], false);
    let rows = get(&p, &["history", "--private"])["events"].clone();
    assert_eq!(rows.as_array().unwrap().len(), 1);
    assert_eq!(rows[0]["event"]["target"], "work-style");
    assert_eq!(rows[0]["event"]["source"], "ai-inference");
    assert!(
        rows[0]["event"]["evidence"]
            .as_str()
            .unwrap()
            .contains("host report")
    );
    assert!(
        get(&p, &["history"])["events"]
            .as_array()
            .unwrap()
            .is_empty()
    );
    assert!(!start(&p, "claude").contains("재현 조건"));
}

#[test]
fn concurrent_first_preference_is_deduplicated() {
    let t = tempdir().unwrap();
    let p = project(&t);
    get(&p, &["init"]);
    let project_dir = &p;
    let results = std::thread::scope(|scope| {
        let jobs: Vec<_> = ["claude", "codex", "claude", "codex"]
            .into_iter()
            .map(|h| scope.spawn(move || prompt(project_dir, h, "I prefer concise answers")))
            .collect();
        jobs.into_iter()
            .map(|job| job.join().unwrap())
            .collect::<Vec<_>>()
    });
    assert_eq!(
        results.iter().filter(|r| r.contains("저장 완료")).count(),
        1,
        "{results:?}"
    );
    assert_eq!(
        results.iter().filter(|r| r.contains("중복")).count(),
        3,
        "{results:?}"
    );
    assert_eq!(
        get(&p, &["history", "--private"])["events"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
}
