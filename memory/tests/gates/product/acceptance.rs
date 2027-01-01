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
