//! Independent contracts for scope, competing subjects and transfer. No model calls.
use super::*;

#[test]
fn a_short_question_needs_an_object_and_unit_in_one_live_statement() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let key = owner(&p);
    let rule = |id: &str, target: &str, value: &str| {
        approve(
            &p,
            &key,
            id,
            json!({"target":target,"claim":id,"value":value,"path":format!("{target}.rs"),"evidence":"sample"}),
        );
    };
    rule("box", "stock", "보관용 필름은 두 장");
    rule("timer", "clock", "교체용 필름은 10초 대기");
    rule("spare", "other", "여분 받침은 3장");
    for host in ["codex", "claude"] {
        let note = prompt(&p, host, "필름 몇 장?");
        assert!(
            note.contains("두 장") && !note.contains("10초") && !note.contains("3장"),
            "{note}"
        );
        assert!(prompt(&p, host, "필름 몇 초?").contains("10초"));
        assert!(prompt(&p, host, "필름 몇 번?").is_empty());
        assert!(prompt(&p, host, "몇 장?").is_empty());
    }
    rule("transfer", "secondary", "운반용 필름은 4장");
    assert!(prompt(&p, "claude", "필름 몇 장?").is_empty());
    let hit = get(&p, &["recall", "--query", "필름 몇 초?"]);
    assert_eq!(hit["decisions"], json!([]));
    assert_eq!(hit["related_decisions"].as_array().unwrap().len(), 1);
}

#[test]
fn topic_conjunctions_do_not_let_recency_or_extra_description_break_a_tie() {
    let dir = tempdir().unwrap();
    let p = project(&dir);
    get(&p, &["init"]);
    for (target, summary) in [("채색", "도구 정리"), ("윤곽", "윤곽 선 굵기 검토")] {
        call(
            &p,
            &["checkpoint"],
            json!({"target":target,"summary":summary,"evidence":"도안","next":"후보 비교"}),
            true,
        );
    }
    for q in [
        "채색이랑 윤곽 이어서 하자",
        "윤곽 선 굵기랑 채색 이어서 하자",
        "채색랑 윤곽 이어서 하자",
        "채색 및 윤곽 이어서 하자",
    ] {
        let r = get(&p, &["resume", "--query", q]);
        assert_eq!(r["reason"], "ambiguous", "{q} {r}");
        assert!(r.get("checkpoint").is_none());
        for host in ["codex", "claude"] {
            let msg = prompt(&p, host, q);
            assert!(
                msg.contains("선택 보류") && !msg.contains("후보 비교"),
                "{msg}"
            );
        }
    }
    for q in [
        "윤곽 말고 채색 이어서 하자",
        "채색 이어서 하자. 윤곽은 제외해 줘",
        "채색만 이어서 하자",
    ] {
        assert_eq!(get(&p, &["resume", "--query", q])["target"], "채색", "{q}");
    }
}

#[test]
fn exclusions_change_discovery_but_have_no_power_over_file_rules() {
    let dir = tempdir().unwrap();
    let p = project(&dir);
    let k = owner(&p);
    for (key, target, value) in [
        ("c1", "위성", "위성 궤적 보정은 승인 필수"),
        ("c2", "천체", "천체 목록 동기화는 주말만 가능"),
    ] {
        approve(
            &p,
            &k,
            key,
            json!({"target":target,"value":value,"path":format!("{key}.rs"),"claim":"limit","evidence":"규정"}),
        );
    }
    for q in [
        "위성 궤적 말고 천체 목록 동기화 해줘",
        "천체 목록 동기화. 위성 궤적은 그대로 둬.",
        "천체 목록 동기화. 위성 궤적은 수정하지 마…",
        "천체 목록 동기화. 위성 궤적은 그대로 둬",
        "위성 궤적은 건드리지 말고 천체 목록 동기화 해줘",
    ] {
        for host in ["codex", "claude"] {
            let msg = prompt(&p, host, q);
            assert!(
                msg.contains("주말만") && !msg.contains("승인 필수"),
                "{q} => {msg}"
            );
        }
    }
    for q in [
        "위성 궤적 페이지의 자간만 수정",
        "위성 궤적 페이지의 자간을 조정해 주세요.",
        "위성 궤적은 수정하지 마",
        "위성 궤적 차트의 여백을 바꾸자. 보정은 건드리지 마",
    ] {
        assert!(prompt(&p, "claude", q).is_empty(), "{q}");
    }
    let fixed = get(
        &p,
        &[
            "brief",
            "--path",
            "c1.rs",
            "--query",
            "위성 궤적은 제외하고 천체 목록 검토",
        ],
    );
    assert_eq!(fixed["decisions"][0]["decision"]["event"]["id"], "c1");
    assert_eq!(fixed["decisions"].as_array().unwrap().len(), 1);
}

#[test]
fn a_repeat_requires_uncertainty_and_a_related_action_in_the_same_request() {
    let d = tempdir().unwrap();
    let p = project(&d);
    get(&p, &["init"]);
    call(
        &p,
        &["record"],
        json!({"kind":"experience","target":"인쇄","id":"spool","claim":"cost",
        "value":"인쇄 대기열 점검","evidence":"응답 유실 뒤 재전송으로 이중 인쇄","next":"먼저 작업 번호 대조"}),
        true,
    );
    for text in [
        "전자 서명 제출했는데 아무 반응이 없어. 또 제출할까?",
        "No reply after submitting the form. Can I submit it again?",
    ] {
        let r = get(&p, &["recall", "--query", text]);
        assert_eq!(r["lessons"][0]["source"], "spool", "{text}");
        assert_eq!(r["lessons"][0]["authority"], "review-only");
        assert_eq!(r["decisions"], json!([]));
        for host in ["codex", "claude"] {
            assert!(prompt(&p, host, text).contains("작업 번호 대조"));
        }
    }
    for text in [
        "전자 서명 제출했는데 반응이 없어",
        "서명을 다시 제출해",
        "타임아웃이면 재전송하지 마",
        "타임아웃 원인을 조회해. 별개로 노래 다시 재생해",
        "No response. Do not retry.",
    ] {
        assert!(
            get(&p, &["recall", "--query", text])["lessons"] == json!([]),
            "{text}"
        );
    }
}

pub(super) fn withdraw(p: &Path, k: &str, id: &str) {
    call(
        p,
        &["approve", "--key", k],
        json!({"kind":"withdraw","id":format!("off-{id}"),"replaces":id,"subject":format!("prop-{id}"),"evidence":"terminology changed"}),
        true,
    );
}

#[test]
fn vocabulary_proof_bridges_one_reviewed_statement_at_a_time_across_replicas() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let k = owner(&p);
    let b = d.path().join("peer");
    std::fs::create_dir(&b).unwrap();
    let signer = get(&p, &["init"]);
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
    let sync = || {
        call(
            &b,
            &["team", "--action", "receive"],
            get(&p, &["team", "--action", "publish", "--key", &k]),
            true,
        );
    };
    let word = |term: &str, key: &str| {
        json!({"category":"knowledge","claim":"signal.alias","target":"factory","value":term,
        "links":[{"relation":"signal","to":key}],"evidence":"검토한 공정 용어"})
    };
    let q = "막대가 떨리면서 물방울이 생긴 문제를 살펴봐";
    for (id, label, meaning) in [
        ("a1", "막대가 떨리면서", "motion"),
        ("a2", "물방울", "moisture"),
        ("a3", "결로", "moisture"),
        ("a4", "진동", "motion"),
    ] {
        approve(&p, &k, id, word(label, meaning));
    }
    approve(
        &p,
        &k,
        "standard",
        json!({"target":"oven","path":"oven.rs","category":"policy","claim":"process",
        "value":"진동과 결로 동시 발생 시 가동 중지","evidence":"안전규정"}),
    );
    approve(
        &p,
        &k,
        "handover",
        json!({"target":"process","category":"task","work_state":"open","owner":"제어반",
        "claim":"investigation","value":"센서 교체 보류","evidence":"계측지 검토","next":"부품 상태 확인",
        "links":[{"relation":"signal","to":"moisture"},{"relation":"signal","to":"motion"}]}),
    );
    for (id, feature) in [("isolated1", "moisture"), ("isolated2", "motion")] {
        approve(
            &p,
            &k,
            id,
            json!({"target":"unlinked","category":"task","work_state":"open","owner":"단서부족",
            "claim":id,"value":"단독 확인","evidence":"일지","next":"보류","links":[{"relation":"signal","to":feature}]}),
        );
    }
    call(
        &b,
        &["record"],
        json!({"id":"observation","kind":"experience","target":"crane","claim":"report",
        "value":"진동과 결로가 있었다","evidence":"과거 단자 파손","next":"배선 확인"}),
        true,
    );
    sync();
    let r = get(&b, &["recall", "--query", q]);
    assert_eq!(r["decisions"], json!([]));
    assert_eq!(r["blockers"], json!([]));
    assert_eq!(r["related_decisions"][0]["event"]["id"], "standard");
    assert_eq!(
        r["vocabulary_matches"]["standard"]["motion"],
        json!(["a1", "a4"])
    );
    assert_eq!(r["lessons"][0]["terms"], json!(["a1", "a2", "a3", "a4"]));
    for host in ["codex", "claude"] {
        let msg = prompt(&b, host, q);
        assert!(
            msg.contains("가동 중지")
                && msg.contains("제어반")
                && msg.contains("배선 확인")
                && !msg.contains("단서부족"),
            "{msg}"
        );
    }
    assert_eq!(
        get(&b, &["brief", "--path", "notes.rs", "--query", q])["decisions"],
        json!([])
    );
    approve(&p, &k, "collision", word("물방울", "drop"));
    sync();
    for action in ["ambiguity", "withdrawal"] {
        if action == "withdrawal" {
            withdraw(&p, &k, "collision");
            withdraw(&p, &k, "a2");
            sync();
        }
        let after = get(&b, &["recall", "--query", q]);
        for key in ["team_work", "related_decisions", "lessons"] {
            assert_eq!(after[key], json!([]), "{action} {key}");
        }
    }
    assert_eq!(
        get(&b, &["brief", "--path", "oven.rs"])["decisions"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
}

#[test]
fn discovery_is_explicit_and_never_certifies_the_sample() {
    let dir = tempdir().unwrap();
    let p = project(&dir);
    let k = owner(&p);
    get(&p, &["init", "--private"]);
    for id in ["first", "second", "inactive"] {
        approve(
            &p,
            &k,
            id,
            json!({"target":id,"claim":"height","path":format!("{id}.rs"),"value":format!("shelf {id} height"),"evidence":"internal proof"}),
        );
    }
    withdraw(&p, &k, "inactive");
    for args in [&["record"][..], &["record", "--private"][..]] {
        call(
            &p,
            args,
            json!({"id":"sensitive","kind":"question","target":"shelf","claim":"note","value":"unreviewed","evidence":"hidden material"}),
            true,
        );
    }
    let args = ["recall", "--action", "topics"];
    let r = get(&p, &args);
    assert_eq!(r["authority"], "discovery-only");
    assert_eq!(r["topics"].as_array().unwrap().len(), 2);
    for omit in [
        "inactive",
        "unreviewed",
        "hidden material",
        "internal proof",
    ] {
        assert!(!r.to_string().contains(omit));
    }
    assert_eq!(
        get(&p, &["recall", "--action", "topics", "--limit", "1"])["partial"],
        true
    );
    assert_eq!(
        get(&p, &["recall", "--action", "topics", "--query", "second"])["topics"][0]["target"],
        "second"
    );
    for bad in ["--private", "--audience", "--as-of"] {
        let mut a = args.to_vec();
        a.push(bad);
        if bad != "--private" {
            a.push("customer")
        }
        call(&p, &a, Value::Null, false);
    }
    assert!(prompt(&p, "claude", "산들바람").is_empty());
}

#[test]
fn transfers_an_action_only_with_its_object_and_a_unique_scope() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let k = owner(&p);
    let revision = |name: &str, value: &str| {
        approve(
            &p,
            &k,
            name,
            json!({"target":name,"claim":"routine","path":format!("{name}.rs"),"value":value,"evidence":"policy"}),
        )
    };
    revision("hub", "교대 시 제어기 중지 절차");
    revision("line", "매주 냉각기 중지 절차");
    let text = "야간에는 제어기를 비활성화해 줘";
    let r = get(&p, &["recall", "--query", text]);
    assert_eq!(r["related_decisions"][0]["event"]["id"], "hub");
    assert_eq!(r["decisions"], json!([]));
    assert!(prompt(&p, "codex", "야간에는 차단기를 비활성화해 줘").is_empty());
    revision("alt", "출하 시 제어기 일시정지 절차");
    assert!(prompt(&p, "codex", text).is_empty());
}

#[test]
fn a_custom_time_span_can_teach_without_becoming_a_new_policy() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let k = owner(&p);
    for (claim, n) in [("required", "90"), ("available", "45")] {
        approve(
            &p,
            &k,
            claim,
            json!({"target":"generator","claim":format!("span.fuel.{claim}"),"value":n,"unit":"minutes","evidence":"site log"}),
        );
    }
    let q = "검품이 가능한 날은 두 달이지만 검체는 3주 뒤 폐기해. 어떻게 될까?";
    let r = get(&p, &["recall", "--query", q]);
    assert_eq!(r["lessons"][0]["differences"], json!(["fuel"]));
    assert_eq!(r["lessons"][0]["authority"], "review-only");
    assert_eq!(r["decisions"], json!([]));
    assert_eq!(r["reviews"], json!([]));
    let e = r["lessons"][0]["evidence"].as_str().unwrap();
    assert!(e.contains("가용 기간") && !e.contains("중복 방지"));
    withdraw(&p, &k, "available");
    assert_eq!(get(&p, &["recall", "--query", q])["lessons"], json!([]));
}

#[test]
fn practice_is_blind_stale_aware_and_never_records_a_human_grade() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let k = owner(&p);
    let file = p.join("caps.json");
    std::fs::write(&file, r#"{"max":5}"#).unwrap();
    let question = ["explain", "--action", "practice", "--path", "caps.json"];
    let review = ["explain", "--action", "debrief", "--path", "caps.json"];
    assert_eq!(get(&p, &question)["state"], "insufficient");
    approve(
        &p,
        &k,
        "bound",
        json!({"target":"print","path":"caps.json","claim":"ceiling","source":"json:/max","value":"8","evidence":"실물 시험 자료"}),
    );
    let before = get(&p, &["history"]);
    let q = get(&p, &question);
    assert_eq!(q["state"], "practice");
    for hidden in ["ceiling", "실물 시험 자료", "mismatch", "team review"] {
        assert!(!q.to_string().contains(hidden));
    }
    let reference = json!({"snapshot":q["snapshot"]});
    let r = call(&p, &review, reference.clone(), true);
    assert_eq!(r["state"], "compare");
    assert_eq!(r["understanding"], "unassessed");
    assert_eq!(r["claims"][0]["check"]["actual"], 5);
    assert_eq!(r["claims"][0]["evidence"], "실물 시험 자료");
    assert_eq!(r["checks"]["deployment"], "unknown");
    std::fs::write(&file, r#"{"max":8}"#).unwrap();
    let stale = call(&p, &review, reference.clone(), true);
    assert_eq!(stale["state"], "changed");
    assert!(stale.get("claims").is_none());
    let fresh = get(&p, &question);
    let now = call(&p, &review, json!({"snapshot":fresh["snapshot"]}), true);
    assert_eq!(now["checks"]["matched"], 1);
    assert_eq!(now["understanding"], "unassessed");
    call(
        &p,
        &[
            "explain",
            "--action",
            "practice",
            "--private",
            "--target",
            "print",
        ],
        Value::Null,
        false,
    );
    call(
        &p,
        &[
            "explain",
            "--action",
            "practice",
            "--target",
            "print",
            "--audience",
            "customer",
        ],
        Value::Null,
        false,
    );
    call(
        &p,
        &review,
        json!({"snapshot":fresh["snapshot"],"answer":"must not persist"}),
        false,
    );
    assert_eq!(before, get(&p, &["history"]));
}

#[test]
fn signed_observation_can_suggest_a_handoff_but_not_select_or_enforce_it() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let k = owner(&p);
    let task = |target: &str| json!({"target":target,"category":"task","work_state":"handoff","owner":"제작반","claim":"follow","next":"도면 대조","value":"시제품 교체","evidence":"좌우 간격 편차 증가"});
    approve(&p, &k, "sample", task("mold"));
    let q = "좌우 간격 차이가 나던 문제";
    let v = get(&p, &["recall", "--query", q]);
    assert_eq!(v["work_via_observation"], "sample");
    assert_eq!(v["decisions"], json!([]));
    let follow = format!("{q} 이어서 하자");
    let r = get(&p, &["resume", "--query", &follow]);
    assert_eq!(r["state"], "clarify");
    assert!(r.get("checkpoint").is_none());
    for h in ["codex", "claude"] {
        let msg = prompt(&p, h, &follow);
        assert!(
            msg.contains("선택 보류") && msg.contains("제작반") && msg.contains("도면 대조"),
            "{msg}"
        );
    }
    assert!(prompt(&p, "claude", "간격 확인").is_empty());
    approve(&p, &k, "another", task("handle"));
    let ambiguous = get(&p, &["recall", "--query", q]);
    assert_eq!(ambiguous["team_work"], json!([]));
    assert_eq!(ambiguous["work_ambiguous"], true);
    withdraw(&p, &k, "another");
    withdraw(&p, &k, "sample");
    assert!(prompt(&p, "codex", q).is_empty());
}

#[test]
fn a_peer_can_reuse_the_vocabulary_inside_a_handoff_without_retyping_it() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let k = owner(&p);
    let peer = d.path().join("other");
    std::fs::create_dir(&peer).unwrap();
    let signer = get(&p, &["init"]);
    get(
        &peer,
        &[
            "init",
            "--team",
            "shop",
            "--owner",
            signer["owner"].as_str().unwrap(),
        ],
    );
    let sync = || {
        call(
            &peer,
            &["team", "--action", "receive"],
            get(&p, &["team", "--action", "publish", "--key", &k]),
            true,
        );
    };
    for (id, word, key) in [("w1", "무지갯빛", "optics"), ("w2", "탁해진", "clarity")] {
        approve(
            &p,
            &k,
            id,
            json!({"target":"surface","category":"knowledge","claim":"signal.alias","value":word,
            "links":[{"relation":"signal","to":key}],"evidence":"검사팀이 확인한 표현"}),
        );
    }
    approve(
        &p,
        &k,
        "lens",
        json!({"target":"window","category":"experience","claim":"report",
        "value":"도포 순서에 따라 반사율 편차 발생","evidence":"검사 기록","next":"도포 공정부터 확인",
        "links":[{"relation":"signal","to":"optics"},{"relation":"signal","to":"clarity"}]}),
    );
    let task = |target: &str, claim: &str, evidence: &str| {
        json!({"target":target,"category":"task",
        "work_state":"open","owner":"시편 담당","claim":claim,"value":"잔류물 조사","evidence":evidence,"next":"시료 확보"})
    };
    approve(
        &p,
        &k,
        "tray",
        task("ceramic", "inspection", "탁해진 표면에 무지갯빛 띠 확인"),
    );
    approve(&p, &k, "half1", task("split", "abc", "탁해진 표면"));
    approve(&p, &k, "half2", task("split", "def", "무지갯빛 띠 확인"));
    sync();
    let recall = || get(&peer, &["recall", "--target", "ceramic"]);
    let r = recall();
    assert_eq!(r["lessons"][0]["source"], "lens");
    assert_eq!(r["lessons"][0]["anchor"], "tray");
    assert_eq!(r["lessons"][0]["terms"], json!(["w1", "w2"]));
    assert_eq!(r["decisions"], json!([]));
    assert_eq!(
        get(&peer, &["recall", "--target", "split"])["lessons"],
        json!([])
    );
    for host in ["claude", "codex"] {
        assert!(prompt(&peer, host, "ceramic").contains("도포 공정부터 확인"));
    }
    withdraw(&p, &k, "w1");
    sync();
    assert_eq!(recall()["lessons"], json!([]));
    call(
        &peer,
        &["reflect", "--target", "ceramic"],
        json!({"id":r["lessons"][0]["id"],"status":"useful","reason":"stale"}),
        false,
    );
}

#[test]
fn a_signed_relation_to_a_rule_can_locate_a_question_but_never_select_work() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let k = owner(&p);
    approve(
        &p,
        &k,
        "rig",
        json!({"target":"studio","path":"rig.rs","claim":"test","value":"커튼 장력 확인 후 촬영","evidence":"운영 지침"}),
    );
    let policy = || get(&p, &["brief", "--path", "rig.rs"]);
    let before = policy();
    let linked = |to: &str| {
        json!({"target":"fixture","category":"task","work_state":"open","owner":"설치팀",
        "claim":"visit","next":"입장 일정 확인","value":"지지대 수리","evidence":"나사 손상","links":[{"relation":"related","to":to}]})
    };
    approve(&p, &k, "repair", linked("rig"));
    let q = "커튼 장력 점검해줘";
    let recall = || get(&p, &["recall", "--query", q]);
    let v = recall();
    assert_eq!(v["team_work"][0]["id"], "repair");
    assert_eq!(v["work_via_relation"], json!({"repair":["rig"]}));
    assert_eq!(v["decisions"], json!([]));
    assert_eq!(v["blockers"], json!([]));
    assert_eq!(policy()["policy_id"], before["policy_id"]);
    assert_eq!(policy()["team_work"], json!([]));
    for h in ["codex", "claude"] {
        let msg = prompt(&p, h, q);
        assert!(
            msg.contains("설치팀") && msg.contains("후보") && msg.contains("rig"),
            "{msg}"
        );
        assert!(!prompt(&p, h, "커튼 장력 점검해줘. 지지대 수리는 제외해줘.").contains("설치팀"));
    }
    let r = get(&p, &["resume", "--query", q]);
    assert_eq!(r["state"], "clarify");
    assert_eq!(r["reason"], "related-work");
    assert_eq!(r["team_work"][0]["id"], "repair");
    assert!(r.get("checkpoint").is_none());
    assert_eq!(
        get(&p, &["resume", "--target", "studio"])["checkpoint"]["event"]["id"],
        "rig"
    );
    assert_eq!(
        get(&p, &["resume", "--query", "studio 이어서 하자"])["checkpoint"]["event"]["id"],
        "rig"
    );
    for h in ["codex", "claude"] {
        let m = prompt(&p, h, "커튼 장력 이어서 하자");
        assert!(
            m.contains("선택 보류") && m.contains("설치팀") && m.contains("커튼 장력 확인 후 촬영"),
            "{m}"
        );
    }
    withdraw(&p, &k, "rig");
    assert_eq!(recall()["team_work"], json!([]));
    approve(
        &p,
        &k,
        "another",
        json!({"target":"studio","path":"rig.rs","claim":"test","value":"커튼 장력 재검사","evidence":"개정"}),
    );
    assert_eq!(recall()["team_work"], json!([]));
}

#[test]
fn reviewed_topic_pages_stop_when_the_catalog_changes() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let k = owner(&p);
    for key in ["amber", "gold", "violet"] {
        approve(
            &p,
            &k,
            key,
            json!({"target":key,"path":format!("{key}.rs"),"claim":"ink","value":"approved pigment","evidence":"record"}),
        );
    }
    let args = ["recall", "--action", "topics", "--limit", "2"];
    let first = get(&p, &args);
    let cursor = first["next_cursor"].as_str().expect("more topics");
    let mut next = args.to_vec();
    next.extend(["--cursor", cursor]);
    let second = get(&p, &next);
    assert_eq!(second["partial"], false);
    assert!(second["next_cursor"].is_null());
    assert_eq!(second["topics"][0]["target"], "violet");
    let mut different = next.clone();
    different.extend(["--query", "pigment"]);
    call(&p, &different, Value::Null, false);
    withdraw(&p, &k, "gold");
    call(&p, &next, Value::Null, false);
    assert_eq!(get(&p, &args)["partial"], false);
}

#[test]
fn shared_descriptors_cannot_select_a_competing_scope() {
    let dir = tempdir().unwrap();
    let p = project(&dir);
    let k = owner(&p);
    for (id, value) in [
        ("east", "동관 무대 조명 밝기는 40"),
        ("west", "서관 무대 조명 밝기는 70"),
        ("garden", "정원 관수 간격은 2시간"),
        ("post", "접수 완료 즉시 보관"),
    ] {
        approve(
            &p,
            &k,
            &format!("{id}-rule"),
            json!({"target":id,"claim":"limit","value":value,"path":format!("{id}.json"),"evidence":"performance plan"}),
        );
    }
    for host in ["claude", "codex"] {
        for (text, expected) in [
            ("서관 무대 조명 밝기 알려줘", vec!["west"]),
            ("남관 무대 조명 밝기 알려줘", vec![]),
            ("무대 조명 밝기 알려줘", vec![]),
            (
                "동관 무대 조명과 서관 무대 조명 밝기 비교",
                vec!["east", "west"],
            ),
            (
                "서관 무대 조명과 정원 관수 간격 비교",
                vec!["west", "garden"],
            ),
            ("접수 담당자 이메일 있니", vec![]),
            ("정원 관수 간격", vec!["garden"]),
            ("east.json", vec!["east"]),
        ] {
            let actual = prompt(&p, host, text);
            for id in ["east", "west", "garden", "post"] {
                assert_eq!(
                    actual.contains(&format!("{id}-rule")),
                    expected.contains(&id),
                    "{host} {text} -> {actual}"
                );
            }
        }
        let tie = prompt(&p, host, "무대 조명 밝기 알려줘");
        assert!(tie.contains("범위") && tie.contains("확인"), "{tie}");
    }
    let tie = get(&p, &["recall", "--query", "무대 조명 밝기 알려줘"]);
    assert_eq!(tie["scope_ambiguous"], true);
    assert_eq!(tie["decisions"], json!([]));
    assert_eq!(tie["related_decisions"], json!([]));
    for file in ["east", "west"] {
        let bound = get(&p, &["brief", "--path", &format!("{file}.json")]);
        assert_eq!(bound["decisions"][0]["target"], file);
    }
}

#[test]
fn a_modifier_can_be_omitted_but_another_rule_cannot_complete_the_phrase() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let k = owner(&p);
    for (id, value) in [
        ("hall", "강당 야간 사용 금지"),
        ("loft", "다락 안전 점검"),
        ("lease", "기자재 사용 협의"),
    ] {
        approve(
            &p,
            &k,
            id,
            json!({"target":"place","path":format!("{id}.rs"),"claim":"limit","value":value,"evidence":"manual"}),
        );
    }
    let note = prompt(&p, "codex", "강당 사용 안내 작성");
    assert!(
        note.contains("강당 야간") && !note.contains("기자재") && !note.contains("다락"),
        "{note}"
    );
    assert!(prompt(&p, "claude", "다락 사용 안내 작성").is_empty());
}

#[test]
fn a_signed_subject_survives_spacing_and_a_missing_particle_without_crossing_scopes() {
    let dir = tempdir().unwrap();
    let p = project(&dir);
    let k = owner(&p);
    for (id, value) in [
        ("river", "수문은 만조 전 폐쇄"),
        ("walk", "전망대입장은 야간에 제한"),
        ("fleet", "야간 승선 기록"),
        ("info", "입장 장소 공지"),
    ] {
        approve(
            &p,
            &k,
            id,
            json!({"target":id,"claim":"limit","value":value,"path":format!("{id}.rs"),"evidence":"site rules"}),
        );
    }
    for h in ["claude", "codex"] {
        let s = prompt(&p, h, "수문 언제 열어?");
        assert!(s.contains("river") && !s.contains("fleet"), "{s}");
        let result = prompt(&p, h, "전망대 입장 가능한가?");
        assert!(
            result.contains("walk") && !result.contains("info"),
            "{result}"
        );
        assert!(prompt(&p, h, "입장 안내 직원 연락처").is_empty());
        assert!(prompt(&p, h, "전망대 다른 곳 입장 문의").is_empty());
    }
    approve(
        &p,
        &k,
        "dam",
        json!({"target":"dam","claim":"limit","value":"수문은 점검 후 개방","path":"dam.rs","evidence":"ref"}),
    );
    let tie = prompt(&p, "codex", "수문 언제 열어?");
    assert!(!tie.contains("river") && !tie.contains("dam"), "{tie}");
}
