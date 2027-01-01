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

#[test]
fn a_reviewed_team_dictionary_recognizes_a_new_domain_and_disables_ambiguous_terms() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let k = owner(&p);
    let b = peer(&p, "peer");
    let alias = |term: &str, key: &str| json!({"category":"knowledge","claim":"signal.alias","target":"lexicon","value":term,"links":[signal(key)],"evidence":"lab glossary"});
    let q = "보관실에 결로가 생기고 이상 진동이 감지됐어";
    approve(
        &p,
        &k,
        "lesson",
        json!({"category":"experience","target":"robot","claim":"lab","value":"센서 접점부터 확인","evidence":"현장 기록","links":[signal("moisture"),signal("motion")]}),
    );
    approve(&p, &k, "water", alias("결로", "moisture"));
    let mut unreviewed = alias("이상 진동", "motion");
    unreviewed["kind"] = json!("proposal");
    unreviewed["id"] = json!("guess");
    record(&p, unreviewed);
    assert_eq!(lessons(&p, q), json!([]));
    approve(&p, &k, "motion", alias("이상 진동", "motion"));
    assert_eq!(lessons(&p, q)[0]["terms"], json!(["motion", "water"]));
    assert_eq!(lessons(&p, "결론과 이상 진동"), json!([]));
    call(&b, &["team", "--action", "receive"], publish(&p, &k), true);
    for h in ["codex", "claude"] {
        assert!(prompt(&b, h, q).contains("센서 접점"));
    }
    approve(&p, &k, "other", alias("결로", "other"));
    assert_eq!(lessons(&p, q), json!([]));
    withdraw(&p, &k, "other");
    assert_eq!(lessons(&p, q)[0]["source"], "lesson");
    withdraw(&p, &k, "motion");
    call(&b, &["team", "--action", "receive"], publish(&p, &k), true);
    assert_eq!(lessons(&b, q), json!([]));
}
fn task(state: &str, message: &str) -> Value {
    json!({"category":"task","work_state":state,"owner":"storage-team","target":"archive","claim":"restore","path":"restore.rs","value":message,
 "evidence":"대상 복구 기록","next":if state=="resolved"{""}else{"별도 복구본으로 재검사"}})
}
#[test]
fn team_questions_remain_separate_from_policy_across_two_replicas_and_two_hosts() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let k = owner(&p);
    let b = peer(&p, "peer");
    let recv = ["team", "--action", "receive"];
    let check = || get(&b, &["brief", "--path", "restore.rs"]);
    let prior = check();
    call(
        &p,
        &["checkpoint"],
        json!({"target":"archive","summary":"비공유 인계","next":"로컬 진척","evidence":"로컬 근거"}),
        true,
    );
    approve(&p, &k, "ask", task("open", "복구 후 누락 건수는?"));
    let first = publish(&p, &k);
    assert!(!first.to_string().contains("비공유"));
    call(&b, &recv, first, true);
    let v = check();
    assert_eq!(v["policy_id"], prior["policy_id"]);
    assert_eq!(v["team_work"][0]["id"], "ask");
    assert_ne!(v["work_id"], prior["work_id"]);
    let status = ["team", "--action", "status", "--path", "restore.rs"];
    assert_eq!(get(&p, &status)["work_id"], get(&b, &status)["work_id"]);
    assert_eq!(v["verification"]["approved"], 0);
    assert_eq!(
        get(&b, &["brief", "--path", "other.rs"])["team_work"],
        json!([])
    );
    assert_eq!(
        get(&b, &["resume", "--target", "archive"])["team_work"][0]["owner"],
        "storage-team"
    );
    assert!(
        !get(
            &b,
            &["explain", "--target", "archive", "--audience", "customer"]
        )
        .to_string()
        .contains("storage-team")
    );
    for h in ["claude", "codex"] {
        let msg = prompt(&b, h, "archive 이어서 하자");
        assert!(
            msg.contains("팀 미결") && msg.contains("복구본") && msg.contains("storage-team"),
            "{msg}"
        );
    }
    let mut done = task("resolved", "누락 0건 확인");
    done["kind"] = json!("proposal");
    done["id"] = json!("verified");
    record(&p, done);
    let settle = |id: &str, prev: &str, ok: bool| {
        call(
            &p,
            &["approve", "--key", &k],
            json!({"id":id,"kind":"adopt","subject":"verified","replaces":prev,"evidence":"대조표 42번"}),
            ok,
        )
    };
    settle("arbitrary", "", false);
    settle("closed", "ask", true);
    settle("stale", "ask", false);
    let second = publish(&p, &k);
    let inspect = call(&b, &["team", "--action", "inspect"], second.clone(), true);
    assert_eq!(inspect["changes"]["timeline"][0]["work_state"], "resolved");
    assert_eq!(check()["team_work"][0]["work_state"], "open");
    call(&b, &recv, second, true);
    for h in ["claude", "codex"] {
        let msg = prompt(&b, h, "archive 이어서 하자");
        assert!(
            msg.contains("팀 해결 보고")
                && msg.contains("대조표")
                && !msg.contains("팀 미결")
                && !msg.contains("복구본"),
            "{msg}"
        );
    }
    assert_eq!(check()["policy_id"], prior["policy_id"]);
    assert_eq!(check()["team_work"].as_array().unwrap().len(), 1);
    assert_ne!(v["work_id"], check()["work_id"]);
    assert_eq!(get(&p, &status)["work_id"], get(&b, &status)["work_id"]);
}
#[test]
fn work_metadata_cannot_authorize_edits_or_expose_unreviewed_tasks() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let k = owner(&p);
    for (key, v) in [
        ("category", json!("policy")),
        ("owner", json!("")),
        ("work_state", json!("invented")),
        ("next", json!("")),
        ("links", json!([{"relation":"governs","to":"all"}])),
    ] {
        let mut x = task("open", "test");
        x["id"] = json!("example");
        x["kind"] = json!("proposal");
        x[key] = v;
        call(&p, &["record"], x, false);
    }
    let mut x = task("handoff", "report");
    x["id"] = json!("own");
    x["kind"] = json!("proposal");
    record(&p, x);
    assert_eq!(
        get(&p, &["brief", "--target", "archive"])["team_work"],
        json!([])
    );
    assert_eq!(publish(&p, &k)["payload"]["data"]["proofs"], json!([]));
    approve(&p, &k, "handoff", task("handoff", "보고 결과 확인"));
    assert_eq!(
        get(&p, &["brief", "--target", "archive"])["team_work"][0]["work_state"],
        "handoff"
    );
    withdraw(&p, &k, "handoff");
    assert_eq!(
        get(&p, &["brief", "--target", "archive"])["team_work"],
        json!([])
    );
}

fn window_fact(target: &str, op: &str, claim: &str, n: &str, unit: &str) -> Value {
    json!({"target":target,"claim":claim,"value":n,"unit":unit,"evidence":"signed periods","links":[{"relation":"affects","to":op}]})
}

#[test]
fn a_gap_can_teach_another_domain_without_an_authored_lesson_or_transferring_authority() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let k = owner(&p);
    let q = "AI 판정 이의 신청은 30일간 받는데 원문은 14일만 보관해. 21일 전 판정을 설명해 달라면?";
    approve(
        &p,
        &k,
        "window",
        window_fact("order", "fulfill", "retry.window", "48", "hours"),
    );
    assert_eq!(lessons(&p, q), json!([]));
    approve(
        &p,
        &k,
        "shield",
        window_fact("platform", "fulfill", "dedup.window", "24", "hours"),
    );
    let v = get(&p, &["recall", "--query", q]);
    assert_eq!(v["lessons"][0]["provenance"], "derived");
    assert_eq!(v["lessons"][0]["source"], "window");
    assert_eq!(v["lessons"][0]["via"], json!(["shield"]));
    assert_eq!(v["reviews"], json!([]));
    assert_eq!(v["decisions"], json!([]));
    assert_eq!(v["verification"]["review"], 0);
    for h in ["codex", "claude"] {
        let text = prompt(&p, h, q);
        assert!(
            text.contains("48시간") && text.contains("24시간") && text.contains("다른 근거"),
            "{text}"
        );
    }
    assert_eq!(lessons(&p, "원문 보관 기간을 알려 줘"), json!([]));
    assert!(
        !get(&p, &["explain", "--query", q, "--audience", "customer"])
            .to_string()
            .contains("48시간")
    );
    withdraw(&p, &k, "shield");
    assert_eq!(lessons(&p, q), json!([]));
}
#[test]
fn compare_only_the_right_kind_of_resource_and_report_missing_evidence() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let k = owner(&p);
    let v = || get(&p, &["brief", "--target", "appeals"]);
    approve(
        &p,
        &k,
        "promise",
        window_fact("appeals", "eligibility", "appeal.window", "30", "days"),
    );
    approve(
        &p,
        &k,
        "wrong",
        window_fact("transport", "eligibility", "dedup.window", "60", "days"),
    );
    assert_eq!(v()["reviews"], json!([]));
    approve(
        &p,
        &k,
        "proof",
        window_fact(
            "archive",
            "eligibility",
            "evidence.retention",
            "336",
            "hours",
        ),
    );
    assert_eq!(v()["reviews"][0]["gap_seconds"], 16 * 86400);
    assert_eq!(v()["reviews"][0]["family"], "evidence");
    assert!(v()["reviews"][0]["retry_seconds"].is_null());
    let draft = get(
        &p,
        &["explain", "--target", "appeals", "--audience", "customer"],
    )["draft"]["text"]
        .clone();
    assert!(
        draft.as_str().unwrap().contains("근거 보존 기간")
            && !draft.as_str().unwrap().contains("중복 방지")
    );
    for h in ["codex", "claude"] {
        let msg = prompt(&p, h, "appeals");
        assert!(
            msg.contains("근거 보존") && !msg.contains("재처리"),
            "{msg}"
        );
    }
    withdraw(&p, &k, "proof");
    assert_eq!(v()["reviews"][0]["reason"], "protection-withdrawn");
    approve(
        &p,
        &k,
        "new",
        window_fact(
            "archive",
            "eligibility",
            "evidence.retention",
            "720",
            "hours",
        ),
    );
    assert_eq!(v()["reviews"][0]["state"], "covered");
    assert_eq!(v()["verification"]["matched"], 0);
}
#[test]
fn project_defined_span_pairs_are_scoped_and_unit_aware() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let k = owner(&p);
    let check = || get(&p, &["brief", "--target", "kits"]);
    approve(
        &p,
        &k,
        "sample",
        window_fact("kits", "shipment", "span.cooling.required", "2", "days"),
    );
    approve(
        &p,
        &k,
        "hot",
        window_fact(
            "packing",
            "shipment",
            "span.heating.available",
            "72",
            "hours",
        ),
    );
    approve(
        &p,
        &k,
        "location",
        window_fact(
            "packing",
            "another",
            "span.cooling.available",
            "96",
            "hours",
        ),
    );
    assert_eq!(check()["reviews"], json!([]));
    approve(
        &p,
        &k,
        "unit",
        window_fact(
            "packing",
            "shipment",
            "span.cooling.available",
            "3",
            "weeks",
        ),
    );
    assert_eq!(check()["reviews"][0]["state"], "unknown");
    withdraw(&p, &k, "unit");
    approve(
        &p,
        &k,
        "cold",
        window_fact(
            "packing",
            "shipment",
            "span.cooling.available",
            "1800",
            "minutes",
        ),
    );
    assert_eq!(check()["reviews"][0]["gap_seconds"], 18 * 3600);
}

#[test]
fn the_next_operator_can_inspect_active_knowledge_without_receiving_an_instruction() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let k = owner(&p);
    let b = peer(&p, "peer");
    let mut entry = lesson();
    entry["category"] = json!("knowledge");
    entry["links"] = json!([signal("outcome.unknown"), signal("request.repeat")]);
    approve(&p, &k, "shared", entry);
    let mut packet = publish(&p, &k);
    packet["note"] = json!("unsigned packet decoration");
    call(&b, &["team", "--action", "receive"], packet, true);
    assert!(
        !catch_up(&b, "start")
            .to_string()
            .contains("unsigned packet")
    );
    let before = get(&b, &["brief", "--target", "billing"]);
    assert_eq!(before["team_knowledge"][0]["event"]["id"], "shared");
    assert_eq!(
        before["team_knowledge"][0]["proposal_evidence"],
        lesson()["evidence"]
    );
    assert_eq!(before["verification"]["approved"], 0);
    let snapshot = d.path().join("review.md");
    get(
        &b,
        &[
            "export",
            "--target",
            "billing",
            "--out",
            snapshot.to_str().unwrap(),
        ],
    );
    let md = std::fs::read_to_string(snapshot).unwrap();
    assert!(md.contains("팀 검토 경험") && !md.contains("## 팀 채택"));
    withdraw(&p, &k, "shared");
    call(&b, &["team", "--action", "receive"], publish(&p, &k), true);
    assert_eq!(
        get(&b, &["brief", "--target", "billing"])["team_knowledge"],
        json!([])
    );
}
#[test]
fn mixed_version_pages_list_withdrawals_even_when_the_net_change_is_empty() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let k = owner(&p);
    let b = peer(&p, "peer");
    approve(&p, &k, "temp", task("handoff", "시한부 프로젝트"));
    publish(&p, &k);
    withdraw(&p, &k, "temp");
    publish(&p, &k);
    let page = catch_up(&p, "start");
    let v = call(&b, &["team", "--action", "inspect"], page, true);
    assert_eq!(v["changes"]["added"], json!([]));
    assert_eq!(v["changes"]["retired"], json!([]));
    assert_eq!(v["changes"]["timeline"][1]["kind"], "withdraw");
    assert_eq!(v["changes"]["timeline"][1]["replaces"], "temp");
    assert_eq!(get(&b, &["history"])["events"], json!([]));
}
#[test]
fn review_evidence_is_invalidated_when_its_required_environment_changes() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let k = owner(&p);
    approve(
        &p,
        &k,
        "provider",
        json!({"target":"checkout","claim":"vendor","value":"provider-A","evidence":"pinned contract"}),
    );
    let mut e = lesson();
    e["links"] = json!([{"relation":"context","to":"provider"}]);
    record(&p, e);
    assert_eq!(lessons(&p, QUESTION)[0]["source"], "lost-reply");
    let stamp = get(&p, &["history"])["events"]
        .as_array()
        .unwrap()
        .last()
        .unwrap()["recorded"]
        .as_str()
        .unwrap()
        .to_owned();
    withdraw(&p, &k, "provider");
    assert_eq!(lessons(&p, QUESTION), json!([]));
    assert_eq!(
        get(&p, &["recall", "--query", QUESTION, "--known-at", &stamp])["lessons"][0]["source"],
        "lost-reply"
    );
}
#[test]
fn many_matching_examples_warn_about_omissions_and_never_become_mandatory() {
    let d = tempdir().unwrap();
    let p = project(&d);
    get(&p, &["init"]);
    let rows: Vec<_> = (0..7)
        .map(|n| {
            let mut e = lesson();
            e["id"] = json!(format!("lesson-{n}"));
            e
        })
        .collect();
    record(&p, json!(rows));
    let v = get(&p, &["brief", "--query", QUESTION, "--limit", "3"]);
    assert_eq!(v["lessons"].as_array().unwrap().len(), 3);
    assert_eq!(v["lessons_partial"], true);
    assert_eq!(v["blockers"], json!([]));
    assert_eq!(
        get(&p, &["recall", "--query", QUESTION, "--limit", "30"])["lessons"]
            .as_array()
            .unwrap()
            .len(),
        7
    );
    for h in ["codex", "claude"] {
        assert!(prompt(&p, h, QUESTION).contains("다른 경험 후보"));
    }
}

#[test]
fn work_review_keeps_the_observation_and_the_reviewer_reason_distinct() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let k = owner(&p);
    let b = peer(&p, "peer");
    approve(&p, &k, "open", task("open", "복구 후 누락 건수는?"));
    publish(&p, &k);
    let page = catch_up(&p, "start");
    let preview = call(&b, &["team", "--action", "inspect"], page.clone(), true);
    let apply = [
        "team",
        "--action",
        "receive",
        "--revision",
        preview["revision"].as_str().unwrap(),
    ];
    call(&b, &apply, page, true);
    for item in [
        &get(&b, &["resume", "--target", "archive"])["team_work"][0],
        &get(
            &b,
            &["explain", "--path", "restore.rs", "--audience", "lead"],
        )["team_work"][0],
    ] {
        assert_eq!(item["evidence"], "team review");
        assert_eq!(item["proposal_evidence"], "대상 복구 기록");
    }
    assert_eq!(
        preview["changes"]["timeline"][0]["proposal_evidence"],
        "대상 복구 기록"
    );
    for h in ["codex", "claude"] {
        let msg = prompt(&b, h, "archive 이어서 하자");
        assert!(
            msg.contains("대상 복구 기록") && msg.contains("team review"),
            "{msg}"
        );
    }
    let public = get(
        &b,
        &["explain", "--path", "restore.rs", "--audience", "customer"],
    )
    .to_string();
    assert!(!public.contains("대상 복구 기록") && !public.contains("team review"));
}

#[test]
fn work_review_requires_a_new_preview_after_a_source_edit_without_a_json_rule() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let k = owner(&p);
    let b = peer(&p, "peer");
    approve(&p, &k, "open", task("open", "복구 후 누락 건수는?"));
    publish(&p, &k);
    let page = catch_up(&p, "start");
    let inspect = || {
        call(
            &b,
            &["team", "--action", "inspect", "--path", "restore.rs"],
            page.clone(),
            true,
        )
    };
    let apply = |v: &Value, ok| {
        call(
            &b,
            &[
                "team",
                "--action",
                "receive",
                "--path",
                "restore.rs",
                "--revision",
                v["revision"].as_str().unwrap(),
            ],
            page.clone(),
            ok,
        )
    };
    let file = b.join("restore.rs");
    let scope = call(
        &b,
        &[
            "team",
            "--action",
            "inspect",
            "--path",
            ".config/restore.rs",
        ],
        page.clone(),
        true,
    );
    assert_eq!(scope["file"]["before"]["scope_only"], true);
    assert!(scope["file"]["before"]["fingerprint"].is_null());
    let missing = inspect();
    assert_eq!(missing["file"]["before"]["fingerprint"], "missing");
    std::fs::write(&file, "fn main() {}").unwrap();
    let before = inspect();
    std::fs::write(&file, "fn main() { run(); }").unwrap();
    apply(&before, false);
    apply(&missing, false);
    assert_eq!(get(&b, &["history"])["events"], json!([]));
    let after = inspect();
    assert_ne!(
        after["file"]["before"]["fingerprint"],
        before["file"]["before"]["fingerprint"]
    );
    assert_eq!(after["file"]["after"]["matched"], 0);
    assert_eq!(after["file"]["after"]["checks"], json!([]));
    assert_eq!(apply(&after, true)["received"], 1);
}

#[test]
fn a_reviewed_task_can_recall_a_lesson_from_the_proposal_after_transfer() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let k = owner(&p);
    let b = peer(&p, "peer");
    let mut work = task("open", "처리 결과를 어떻게 확인하지?");
    work["evidence"] = json!("타임아웃 후 같은 요청을 재전송함");
    approve(&p, &k, "ask", work.clone());
    let mut entry = lesson();
    entry["category"] = json!("experience");
    entry["links"] = json!([signal("outcome.unknown"), signal("request.repeat")]);
    approve(&p, &k, "billing-note", entry);
    call(&b, &["team", "--action", "receive"], publish(&p, &k), true);
    let view = get(&b, &["brief", "--path", "restore.rs"]);
    assert_eq!(view["lessons"][0]["source"], "billing-note");
    assert_eq!(view["lessons"][0]["anchor"], "ask");
    assert_eq!(view["lessons"][0]["then"], work["evidence"]);
    assert_eq!(view["decisions"], json!([]));
    assert_eq!(
        get(&b, &["brief", "--path", "other.rs"])["lessons"],
        json!([])
    );
    for h in ["codex", "claude"] {
        let msg = prompt(&b, h, "archive 이어서 하자");
        assert!(
            msg.contains("고유 거래 번호") && msg.contains("재전송함"),
            "{msg}"
        );
    }
    withdraw(&p, &k, "ask");
    call(&b, &["team", "--action", "receive"], publish(&p, &k), true);
    assert_eq!(
        get(&b, &["brief", "--path", "restore.rs"])["lessons"],
        json!([])
    );
}
