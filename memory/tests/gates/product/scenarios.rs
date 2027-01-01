//! End-to-end synthetic regressions. Neither a human evaluation nor a model benchmark.
use super::*;

const QUESTION: &str = "주문 생성 API가 타임아웃인데 같은 요청을 다시 보내도 돼?";
fn lesson() -> Value {
    json!({"kind":"experience","id":"lost-reply","target":"billing","claim":"risk",
        "value":"고유 거래 번호로 처리 상태부터 조회","evidence":"응답 유실 뒤 재시도하니 두 번 청구됨",
        "next":"같은 식별자의 중복 처리를 막는지 확인"})
}
fn record(p: &Path, x: Value) {
    call(p, &["record"], x, true);
}
fn lessons(p: &Path, q: &str) -> Value {
    get(p, &["recall", "--query", q])["lessons"].clone()
}

#[test]
fn a_new_task_recalls_a_pattern_without_importing_old_authority() {
    let d = tempdir().unwrap();
    let p = project(&d);
    get(&p, &["init"]);
    record(&p, lesson());
    let v = get(&p, &["recall", "--query", QUESTION]);
    let first = &v["lessons"][0];
    assert_eq!(first["source"], "lost-reply");
    assert_eq!(first["authority"], "review-only");
    assert_eq!(first["provenance"], "reported");
    assert_eq!(
        first["signals"],
        json!(["outcome.unknown", "request.repeat"])
    );
    assert_eq!(first["evidence"], lesson()["evidence"]);
    assert_eq!(first["next"], lesson()["next"]);
    assert_eq!(v["decisions"], json!([]));
    assert_eq!(v["blockers"], json!([]));
    assert_eq!(v["reviews"], json!([]));
    for h in ["codex", "claude"] {
        let out = prompt(&p, h, QUESTION);
        assert!(
            out.contains("고유 거래 번호")
                && out.contains("중복 처리")
                && out.contains("적용 미확인"),
            "{out}"
        );
    }
    assert_eq!(
        lessons(&p, "Should we retry a timed out upload?")[0]["source"],
        "lost-reply"
    );
    for q in [
        "주문 생성 API가 타임아웃이야",
        "상품 목록 다시 보내 줘",
        "타임아웃 후 재시도하지 마",
        "update retry documentation",
        "Please do not retry after a timeout",
    ] {
        assert_eq!(lessons(&p, q), json!([]), "{q}");
    }
    assert!(
        !get(
            &p,
            &["explain", "--query", QUESTION, "--audience", "customer"]
        )
        .to_string()
        .contains("고유 거래")
    );
    assert_eq!(
        get(&p, &["explain", "--query", QUESTION, "--audience", "lead"])["lessons"][0]["id"],
        first["id"]
    );
    assert_eq!(get(&p, &["history"])["events"].as_array().unwrap().len(), 1);
}

#[test]
fn experience_is_available_at_resume_and_after_an_intervening_task() {
    let d = tempdir().unwrap();
    let p = project(&d);
    get(&p, &["init"]);
    let note = json!({"target":"pay","summary":"결제 실험","next":"배포 확인","evidence":"실험",
 "notes":[{"kind":"experience","claim":"timeout","value":"고유키로 중복 여부 점검","reason":"응답 유실 후 재시도하자 중복 결제"}]});
    call(&p, &["checkpoint"], note, true);
    for (target, summary) in [
        ("order", "주문 생성 응답이 없어서 재전송 검토"),
        ("unrelated", "검색 UI 수정"),
    ] {
        call(
            &p,
            &["checkpoint"],
            json!({"target":target,"summary":summary,"next":"추가 검사","evidence":"기록"}),
            true,
        );
    }
    assert_eq!(
        get(&p, &["resume", "--target", "order"])["lessons"][0]["from"],
        "pay"
    );
    assert_eq!(get(&p, &["resume"])["lessons"], json!([]));
    for h in ["codex", "claude"] {
        assert!(prompt(&p, h, "order 이어서 하자").contains("고유키"));
    }
}

#[test]
fn reports_are_isolated_from_examples_private_history_and_unrelated_evidence() {
    let d = tempdir().unwrap();
    let p = project(&d);
    get(&p, &["init"]);
    get(&p, &["init", "--private"]);
    call(&p, &["record", "--private"], lesson(), true);
    for kind in ["example", "proposal", "inference", "explanation"] {
        let mut e = lesson();
        e["id"] = json!(kind);
        e["kind"] = json!(kind);
        record(&p, e);
    }
    assert_eq!(lessons(&p, QUESTION), json!([]));
    assert_eq!(
        get(&p, &["recall", "--private", "--query", QUESTION])["lessons"][0]["source"],
        "lost-reply"
    );
    let before = get(&p, &["history"])["events"][0]["recorded"]
        .as_str()
        .unwrap()
        .to_owned();
    record(&p, lesson());
    assert_eq!(
        get(&p, &["recall", "--query", QUESTION, "--known-at", &before])["lessons"],
        json!([])
    );
    assert_eq!(
        get(&p, &["recall", "--query", QUESTION, "--as-of", &before])["lessons"],
        json!([])
    );
}

fn signal(key: &str) -> Value {
    json!({"relation":"signal","to":key})
}

#[test]
fn typed_connections_generalize_and_contradictions_survive_in_both_hosts() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let k = owner(&p);
    let cues = json!([signal("thermal.cycle"), signal("sensor.drift")]);
    approve(
        &p,
        &k,
        "chamber",
        json!({"target":"freezer","path":"src/cal.rs","claim":"cycle","value":"장비 초기화","evidence":"실험 A","links":cues}),
    );
    let old = get(&p, &["brief", "--path", "src/cal.rs"]);
    record(
        &p,
        json!({"id":"robot","kind":"experience","target":"arm","value":"교정 후 10분 대기","claim":"drift","evidence":"실험 B","links":cues}),
    );
    let get_view = || get(&p, &["brief", "--path", "src/cal.rs"]);
    assert_eq!(get_view()["lessons"][0]["source"], "robot");
    assert_eq!(get_view()["policy_id"], old["policy_id"]);
    assert_eq!(get_view()["blockers"], old["blockers"]);
    assert_eq!(get_view()["verification"], old["verification"]);
    approve(
        &p,
        &k,
        "test-b",
        json!({"target":"arm","claim":"replication","value":"새 장비는 다른 센서","evidence":"실험 C","links":[{"relation":"refutes","to":"robot"}]}),
    );
    let item = &get_view()["lessons"][0];
    assert_eq!(item["counterevidence"][0]["id"], "test-b");
    assert_eq!(item["state"], "contested");
    assert_eq!(get_view()["policy_id"], old["policy_id"]);
}

fn peer(p: &Path, kname: &str) -> std::path::PathBuf {
    let b = p.parent().unwrap().join(kname);
    std::fs::create_dir(&b).unwrap();
    let o = get(p, &["init"]);
    get(
        &b,
        &[
            "init",
            "--owner",
            o["owner"].as_str().unwrap(),
            "--team",
            "shop",
        ],
    );
    b
}
fn publish(p: &Path, k: &str) -> Value {
    get(p, &["team", "--action", "publish", "--key", k])
}
fn catch_up(p: &Path, rev: &str) -> Value {
    get(p, &["team", "--action", "catch-up", "--revision", rev])
}

#[test]
fn peer_can_preview_multiple_missed_changes_then_apply_in_one_transaction() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let k = owner(&p);
    let b = peer(&p, "peer");
    let rule = |n: u32| json!({"target":"order","claim":"count","value":n.to_string(),"evidence":"review","path":"order.json","source":"json:/count"});
    approve(&p, &k, "old", rule(3));
    let first = publish(&p, &k);
    call(&b, &["team", "--action", "receive"], first, true);
    let head = get(&b, &["team", "--action", "status"])["local_head"].clone();
    let mut r = rule(5);
    r["id"] = json!("change");
    r["kind"] = json!("proposal");
    record(&p, r);
    call(
        &p,
        &["approve", "--key", &k],
        json!({"subject":"change","id":"new","kind":"adopt","replaces":"old","evidence":"changed"}),
        true,
    );
    publish(&p, &k);
    approve(
        &p,
        &k,
        "exception",
        json!({"target":"priority","claim":"extra","value":"manual","evidence":"manual review","links":[{"relation":"exception","to":"new"}]}),
    );
    publish(&p, &k);
    let chain = catch_up(&p, head.as_str().unwrap());
    assert_eq!(chain["bundles"].as_array().unwrap().len(), 2);
    let prior = get(&b, &["history"]);
    std::fs::write(b.join("order.json"), r#"{"count":3}"#).unwrap();
    let preview = call(
        &b,
        &["team", "--action", "inspect", "--path", "order.json"],
        chain.clone(),
        true,
    );
    assert_eq!(preview["changes"]["retired"], json!(["old"]));
    assert_eq!(preview["changes"]["added"], json!(["exception", "new"]));
    assert_eq!(preview["file"]["before"]["mismatched"], 0);
    assert_eq!(preview["file"]["after"]["mismatched"], 1);
    assert_eq!(get(&b, &["history"]), prior);
    assert_eq!(get(&b, &["team", "--action", "status"])["local_head"], head);
    let apply = [
        "team",
        "--action",
        "receive",
        "--path",
        "order.json",
        "--revision",
        preview["revision"].as_str().unwrap(),
    ];
    let mut corrupt = chain.clone();
    corrupt["bundles"][1]["payload"]["data"]["parent"] = json!("bad");
    call(&b, &["team", "--action", "receive"], corrupt, false);
    assert_eq!(get(&b, &["history"]), prior);
    std::fs::write(b.join("order.json"), r#"{"count":1}"#).unwrap();
    call(&b, &apply, chain.clone(), false);
    std::fs::write(b.join("order.json"), r#"{"count":3}"#).unwrap();
    let result = call(&b, &apply, chain.clone(), true);
    assert_eq!(result["received"], 2);
    assert_eq!(
        get(&b, &["brief", "--path", "order.json"])["policy_id"],
        get(&p, &["brief", "--path", "order.json"])["policy_id"]
    );
    call(&b, &apply, chain, false);
    assert_eq!(
        catch_up(&p, result["head"].as_str().unwrap())["bundles"],
        json!([])
    );
}

fn withdraw(p: &Path, key: &str, id: &str) {
    call(
        p,
        &["approve", "--key", key],
        json!({"id":format!("end-{id}"),"subject":format!("prop-{id}"),"kind":"withdraw","replaces":id,"evidence":"superseded"}),
        true,
    );
}

#[test]
fn only_reviewed_learning_crosses_projects_and_revocation_stops_recall() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let k = owner(&p);
    let b = peer(&p, "peer");
    get(&p, &["init", "--private"]);
    let note = lesson();
    call(&p, &["record", "--private"], note, true);
    record(
        &p,
        json!({"id":"own","target":"billing","kind":"experience","claim":"notes","value":"local-only","evidence":"no response, retry"}),
    );
    let mut proposal = lesson();
    proposal["links"] = json!([signal("outcome.unknown"), signal("request.repeat")]);
    proposal["category"] = json!("experience");
    approve(&p, &k, "approved-lesson", proposal);
    let packet = publish(&p, &k);
    assert!(!packet.to_string().contains("local-only"));
    let receive = ["team", "--action", "receive"];
    call(&b, &receive, packet, true);
    let list = lessons(&b, QUESTION);
    assert_eq!(list.as_array().unwrap().len(), 1);
    assert_eq!(list[0]["provenance"], "team-reviewed");
    assert_eq!(list[0]["evidence"], lesson()["evidence"]);
    assert_eq!(list[0]["review_reason"], "team review");
    assert_eq!(
        get(&b, &["brief", "--target", "billing"])["decisions"],
        json!([])
    );
    assert_eq!(get(&b, &["resume"])["state"], "empty");
    withdraw(&p, &k, "approved-lesson");
    call(&b, &receive, publish(&p, &k), true);
    assert_eq!(lessons(&b, QUESTION), json!([]));
}

#[test]
fn rejection_is_limited_to_one_lookup_and_new_counterevidence_reopens_it() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let k = owner(&p);
    record(&p, lesson());
    let id = lessons(&p, QUESTION)[0]["id"].clone();
    let mark =
        json!({"id":id,"status":"not-applicable","reason":"백엔드가 이미 요청 상태를 반환함"});
    let args = ["reflect", "--query", QUESTION];
    let res = call(&p, &args, mark.clone(), true);
    assert_eq!(res["approval"], false);
    assert_eq!(call(&p, &args, mark.clone(), true)["added"], false);
    call(
        &p,
        &args,
        json!({"id":id,"status":"useful","reason":"stale"}),
        false,
    );
    call(
        &p,
        &args,
        json!({"id":id,"status":"useful","previous":res["id"],"reason":"token=bad"}),
        false,
    );
    assert_eq!(
        lessons(&p, QUESTION)[0]["feedback"]["status"],
        "not-applicable"
    );
    for h in ["codex", "claude"] {
        assert!(!prompt(&p, h, QUESTION).contains("고유 거래"));
        assert!(prompt(&p, h, "결제 응답 유실 뒤 재시도해도 될까").contains("고유 거래"));
    }
    assert!(!get(&p, &["history"]).to_string().contains(QUESTION));
    assert!(!publish(&p, &k).to_string().contains("백엔드"));
    approve(
        &p,
        &k,
        "new-evidence",
        json!({"target":"billing","claim":"newtest","value":"조회 결과 신뢰 불가","evidence":"replication","links":[{"relation":"refutes","to":"lost-reply"}]}),
    );
    assert_ne!(id, lessons(&p, QUESTION)[0]["id"]);
    call(&p, &args, mark, false);
    for h in ["codex", "claude"] {
        assert!(prompt(&p, h, QUESTION).contains("조회 결과 신뢰 불가"));
    }
}

#[test]
fn a_technique_can_reopen_one_of_two_assumptions_but_cannot_resolve_it() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let k = owner(&p);
    record(
        &p,
        json!({"id":"method-b","kind":"proposal","target":"search","claim":"index","value":"방법 B","conditions":["ram","recovery"],"evidence":"prototype"}),
    );
    call(
        &p,
        &["approve", "--key", &k],
        json!({"id":"wait","kind":"defer","subject":"method-b","evidence":"메모리 부족과 복구 미확인"}),
        true,
    );
    let read = || get(&p, &["recall", "--target", "search"]);
    let old = read();
    let tech = json!({"target":"telemetry","category":"knowledge","claim":"codec","value":"압축 기법으로 버퍼 크기 절반","links":[signal("compression"),{"relation":"mitigates","to":"ram"}],"evidence":"대조 실험","next":"최대 메모리와 복구 절차를 측정"});
    approve(&p, &k, "new-tech", tech);
    let v = read();
    assert_eq!(v["lessons"][0]["state"], "revisit");
    assert_eq!(v["lessons"][0]["possible"], json!(["ram"]));
    assert_eq!(v["lessons"][0]["unverified"], json!(["ram", "recovery"]));
    assert_eq!(v["deferred"], old["deferred"]);
    assert_eq!(v["decision_id"], old["decision_id"]);
    assert_eq!(v["reconsider"], json!([]));
    let b = peer(&p, "another");
    call(&b, &["team", "--action", "receive"], publish(&p, &k), true);
    assert_eq!(
        get(&b, &["brief", "--target", "search"])["lessons"][0]["id"],
        v["lessons"][0]["id"]
    );
    withdraw(&p, &k, "new-tech");
    assert_eq!(read()["lessons"], json!([]));
}

#[test]
fn inference_can_follow_a_live_bridge_but_cannot_join_unconnected_hints() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let k = owner(&p);
    let read = || get(&p, &["brief", "--path", "probe.rs"]);
    record(
        &p,
        json!({"id":"x","target":"motor","kind":"experience","claim":"noise","value":"shift","evidence":"abnormality","links":[signal("calibration"),signal("heat")]}),
    );
    approve(
        &p,
        &k,
        "heat",
        json!({"target":"room","claim":"temperature","value":"1","evidence":"log","links":[signal("heat")]}),
    );
    approve(
        &p,
        &k,
        "sensor",
        json!({"target":"device","path":"probe.rs","claim":"sensitivity","value":"A","evidence":"log","links":[signal("calibration")]}),
    );
    assert_eq!(read()["lessons"], json!([]));
    approve(
        &p,
        &k,
        "connected",
        json!({"target":"device","path":"probe.rs","claim":"interval","value":"B","evidence":"trace","links":[signal("calibration"),{"relation":"context","to":"heat"}]}),
    );
    assert_eq!(read()["lessons"][0]["via"], json!(["heat"]));
    assert_eq!(read()["lessons"][0]["anchor"], "connected");
    withdraw(&p, &k, "heat");
    assert_eq!(read()["lessons"], json!([]));
}

#[test]
fn reject_partial_forks_foreign_owners_and_private_transfers() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let k = owner(&p);
    let b = peer(&p, "peer");
    let policy =
        |n| json!({"target":"project","claim":format!("rule{n}"),"value":n,"evidence":"test"});
    approve(&p, &k, "one", policy("1"));
    publish(&p, &k);
    approve(&p, &k, "two", policy("2"));
    publish(&p, &k);
    let page = catch_up(&p, "start");
    let inspect = ["team", "--action", "inspect"];
    for failure in 0..4 {
        let mut bad = page.clone();
        match failure {
            0 => {
                bad["bundles"].as_array_mut().unwrap().pop();
            }
            1 => bad["bundles"][1]["signature"] = json!("bad"),
            2 => bad["bundles"].as_array_mut().unwrap().reverse(),
            _ => bad["through"] = json!("bad"),
        }
        call(&b, &inspect, bad, false);
        assert_eq!(get(&b, &["history"])["events"], json!([]));
        assert_eq!(get(&b, &["team", "--action", "status"])["local_head"], "");
    }
    call(
        &p,
        &[
            "team",
            "--action",
            "catch-up",
            "--revision",
            &"a".repeat(64),
        ],
        Value::Null,
        false,
    );
    let other = d.path().join("other");
    std::fs::create_dir(&other).unwrap();
    owner(&other);
    call(&other, &inspect, page.clone(), false);
    call(&b, &["team", "--action", "receive"], page.clone(), false);
    call(
        &b,
        &["team", "--action", "inspect", "--private"],
        page.clone(),
        false,
    );
    call(
        &b,
        &[
            "team",
            "--action",
            "catch-up",
            "--revision",
            "start",
            "--private",
        ],
        Value::Null,
        false,
    );
    publish(&b, &k);
    call(&b, &inspect, page, false);
    assert_eq!(get(&b, &["history"])["events"], json!([]));
}
