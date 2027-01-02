//! The actual language model supplies tentative mappings. These deterministic
//! tests exercise the same untrusted input boundary, without a model.
use super::intent::withdraw;
use super::*;

fn topics(p: &Path) -> Value {
    get(p, &["recall", "--action", "topics"])
}
fn interpret(p: &Path, body: Value) -> Value {
    call(p, &["recall", "--action", "interpret"], body, true)
}
fn bind(p: &Path, q: &str, matches: Value) -> Value {
    json!({"catalog":topics(p)["catalog"],"query":q,"matches":matches})
}
fn print_rules(p: &Path, k: &str) {
    approve(
        p,
        k,
        "cover",
        json!({"target":"book","path":"book.rs","claim":"coat","category":"policy","value":"표지 코팅은 무광을 사용","evidence":"실물 검수"}),
    );
    approve(
        p,
        k,
        "foil",
        json!({"target":"book","path":"book.rs","claim":"lux","category":"exception","value":"박 인쇄 구역에는 코팅 금지","evidence":"접착 불량","links":[{"relation":"exception","to":"cover"}]}),
    );
    approve(
        p,
        k,
        "bind",
        json!({"target":"book","path":"book.rs","claim":"spine","category":"convention","value":"제본은 실로 고정","evidence":"내구 시험"}),
    );
    approve(
        p,
        k,
        "insert",
        json!({"target":"book","path":"insert.rs","claim":"coat","category":"policy","value":"속지는 유광 필수","evidence":"색 교정"}),
    );
}
fn candidate() -> Value {
    json!({"source":"cover","pairs":[["겉장","표지"],["빛이 반사","무광"]]})
}
const Q: &str = "겉장에 빛이 반사되지 않게 할까?";
#[test]
fn a_candidate_rechecks_one_file_with_its_exceptions_without_mutating_history() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let k = owner(&p);
    print_rules(&p, &k);
    let before = get(&p, &["history"]);
    let file = get(&p, &["brief", "--path", "book.rs"]);
    let menu = topics(&p);
    assert!(menu["catalog"].is_string());
    assert!(menu.to_string().contains("무광") && menu.to_string().contains("제본"));
    assert!(!menu.to_string().contains("접착 불량"));
    let r = interpret(&p, bind(&p, Q, json!([candidate()])));
    assert_eq!(r["state"], "candidate", "{r}");
    assert_eq!(r["authority"], "review-only");
    assert_eq!(r["path"], "book.rs");
    assert_eq!(r["policy_id"], file["policy_id"]);
    assert!(
        r["rules"]
            .as_array()
            .unwrap()
            .iter()
            .any(|x| x["id"] == "foil" && x["evidence"] == "접착 불량")
    );
    assert_eq!(r["rules"].as_array().unwrap().len(), 3);
    assert!(!r.to_string().contains("유광"));
    assert_eq!(r["verification"]["deployment"], "unknown");
    assert_eq!(get(&p, &["history"]), before);
    assert_eq!(
        get(&p, &["brief", "--path", "book.rs"])["policy_id"],
        file["policy_id"]
    );
    assert!(!get(&p, &["trace"]).to_string().contains("겉장"));
}
#[test]
fn uncertain_grounding_never_picks_a_scope_or_accepts_an_excluded_or_stale_source() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let k = owner(&p);
    print_rules(&p, &k);
    let alt = json!({"source":"insert","pairs":[["겉장","속지"],["빛이 반사","유광"]]});
    let r = interpret(&p, bind(&p, Q, json!([candidate(), alt])));
    assert_eq!(r["state"], "clarify");
    assert!(r.get("rules").is_none());
    let req = bind(&p, Q, json!([candidate()]));
    for (q, source, pairs) in [
        (
            "겉장 말고 빛이 반사된 벽면",
            "cover",
            json!([["겉장", "표지"], ["빛이 반사", "무광"]]),
        ),
        (Q, "cover", json!([["겉장", "표지"], ["없는 표현", "무광"]])),
        (
            Q,
            "cover",
            json!([["겉장", "표지"], ["빛이 반사", "코팅하지 않음"]]),
        ),
        (Q, "cover", json!([["겉장", "표지"], ["겉장에", "무광"]])),
        (Q, "cover", json!([["겉장", "표지"], ["빛이 반사", "표지"]])),
        (Q, "cover", json!([["겉장", "표지"]])),
        (
            "속지 말고 겉장에 빛이 반사",
            "insert",
            json!([["겉장", "속지"], ["빛이 반사", "유광"]]),
        ),
        (
            "insert.rs 겉장 빛이 반사",
            "cover",
            json!([["겉장", "표지"], ["빛이 반사", "무광"]]),
        ),
        (
            Q,
            "prop-cover",
            json!([["겉장", "표지"], ["빛이 반사", "무광"]]),
        ),
    ] {
        let unknown = interpret(&p, bind(&p, q, json!([{"source":source,"pairs":pairs}])));
        assert_eq!(unknown["state"], "clarify", "{q} {unknown}");
        assert!(unknown.get("rules").is_none());
    }
    for opts in [
        vec!["--private"],
        vec!["--target", "book"],
        vec!["--audience", "customer"],
    ] {
        let mut flags = vec!["recall", "--action", "interpret"];
        flags.extend(opts);
        call(&p, &flags, req.clone(), false);
    }
    let mut extra = req.clone();
    extra["authoritative"] = json!(true);
    call(&p, &["recall", "--action", "interpret"], extra, false);
    withdraw(&p, &k, "foil");
    let stale = interpret(&p, req);
    assert_eq!(stale["state"], "stale");
    assert!(stale.get("rules").is_none());
    withdraw(&p, &k, "cover");
    assert_eq!(
        interpret(&p, bind(&p, Q, json!([candidate()])))["state"],
        "clarify"
    );
}
#[test]
fn candidate_can_show_a_live_handoff_but_never_start_work_or_hide_a_conflict() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let k = owner(&p);
    let task = |owner: &str| json!({"target":"trail","claim":"repair","category":"task","work_state":"open","owner":owner,"value":"데크 침하 점검","evidence":"현장 사진","next":"지반 측정"});
    approve(&p, &k, "field", task("현장반"));
    let lookup = || {
        bind(
            &p,
            "산책하다 나무판이 푹 꺼졌대",
            json!([{"source":"field","pairs":[["나무판","데크"],["푹 꺼졌","침하"]]}]),
        )
    };
    let v = interpret(&p, lookup());
    assert_eq!(v["state"], "candidate");
    assert_eq!(v["team_work"][0]["owner"], "현장반");
    assert_eq!(v["team_work"][0]["proposal_evidence"], "현장 사진");
    assert_eq!(v["team_work"][0]["next"], "지반 측정");
    assert!(v.get("checkpoint").is_none());
    // A second local approval on the same replica is correctly rejected.
    // Two workspaces that haven't exchanged updates can still diverge.
    let peer = d.path().join("field-office");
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
    approve(&peer, &k, "other", task("건설반"));
    call(
        &p,
        &["team", "--action", "receive"],
        get(&peer, &["team", "--action", "publish", "--key", &k]),
        true,
    );
    let v = interpret(&p, lookup());
    assert_eq!(v["state"], "review");
    assert!(!v["work_conflicts"].as_array().unwrap().is_empty());
    assert_eq!(v["team_work"].as_array().unwrap().len(), 2);
}

#[test]
fn an_observation_in_another_domain_recalls_reviewed_evidence_and_counterexamples() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let k = owner(&p);
    let entry = |id: &str, keys: &[&str]| {
        json!({"target":id,"category":"experience","claim":"warning",
        "value":"냉동창고 카메라 점검","evidence":"전원을 꺼도 장시간 서리가 남았다","next":"내부와 외부의 온도 차 점검",
        "links":keys.iter().map(|s|json!({"relation":"signal","to":s})).collect::<Vec<_>>()})
    };
    approve(
        &p,
        &k,
        "lens",
        entry("shed", &["phase.change", "vision.loss"]),
    );
    approve(
        &p,
        &k,
        "other",
        entry("shed2", &["phase.change", "brittle"]),
    );
    approve(
        &p,
        &k,
        "different",
        json!({"target":"case","claim":"check","value":"바람이 강한 환경은 추가 실험 필요","evidence":"실험실","links":[{"relation":"refutes","to":"lens"}]}),
    );
    let q = "안경에 김이 꼈는데 앞이 흐릿해";
    let read = || json!({"catalog":topics(&p)["catalog"],"query":q,"signals":[["김이 꼈","phase.change"],["앞이 흐릿","vision.loss"]]});
    assert!(
        topics(&p)["signals"]
            .as_array()
            .unwrap()
            .contains(&json!("vision.loss"))
    );
    let before = get(&p, &["history"]);
    let prior = read();
    let r = interpret(&p, prior.clone());
    assert_eq!(r["state"], "analogy", "{r}");
    assert_eq!(r["lessons"].as_array().unwrap().len(), 1);
    let l = &r["lessons"][0];
    assert_eq!(l["source"], "lens");
    assert_eq!(l["state"], "contested");
    assert_eq!(l["counterevidence"][0]["id"], "different");
    assert_eq!(l["evidence"], "전원을 꺼도 장시간 서리가 남았다");
    assert_eq!(l["next"], "내부와 외부의 온도 차 점검");
    assert!(r.get("rules").is_none() && r.get("decisions").is_none());
    assert_eq!(get(&p, &["history"]), before);
    assert_eq!(get(&p, &["recall", "--query", q])["lessons"], json!([]));
    let mut bad = read();
    bad["signals"][1][1] = json!("nonexistent");
    assert_eq!(interpret(&p, bad)["state"], "clarify");
    let mut overlap = read();
    overlap["signals"][1][0] = json!("김이");
    assert_eq!(interpret(&p, overlap)["state"], "clarify");
    let mut mixed = read();
    mixed["signals"][0][1] = json!("brittle");
    assert_eq!(interpret(&p, mixed)["state"], "clarify");
    withdraw(&p, &k, "lens");
    assert_eq!(interpret(&p, prior)["state"], "stale");
    assert_eq!(interpret(&p, read())["state"], "clarify");
}

#[test]
fn unsigned_experience_only_exposes_pattern_names_until_the_host_provides_clues() {
    let d = tempdir().unwrap();
    let p = project(&d);
    get(&p, &["init"]);
    get(&p, &["init", "--private"]);
    let e = |value: &str| json!({"id":"card","kind":"experience","target":"compressor","claim":"field","value":value,"evidence":"압축과 메모리 부족 사례","next":"용량 측정"});
    call(&p, &["record", "--private"], e("비공개 사례"), true);
    assert!(!topics(&p).to_string().contains("data.compression"));
    call(&p, &["record"], e("원래 실험 결과"), true);
    let list = topics(&p);
    assert!(list.to_string().contains("data.compression"));
    assert!(!list.to_string().contains("원래 실험 결과"));
    let req = json!({"catalog":list["catalog"],"query":"램이 꽉 차서 그림을 더 작게 인코딩할까?","signals":[["램이 꽉","memory.limit"],["작게 인코딩","data.compression"]]});
    let r = interpret(&p, req);
    assert_eq!(r["lessons"][0]["provenance"], "reported");
    assert_eq!(r["lessons"][0]["value"], "원래 실험 결과");
    assert!(!r.to_string().contains("비공개 사례"));
    assert_eq!(r["can_enforce"], false);
}

#[test]
fn identical_clues_across_files_cannot_be_disambiguated_by_omitting_a_source() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let k = owner(&p);
    print_rules(&p, &k);
    approve(
        &p,
        &k,
        "back",
        json!({"target":"binding","path":"back.rs","claim":"finish","category":"policy","value":"표지 일부만 무광","evidence":"샘플"}),
    );
    let first = interpret(&p, bind(&p, Q, json!([candidate()])));
    assert_eq!(first["state"], "clarify");
    assert!(first.get("rules").is_none());
    let direct = interpret(&p, bind(&p, &format!("book.rs {Q}"), json!([candidate()])));
    assert_eq!(direct["state"], "candidate");
    assert_eq!(direct["path"], "book.rs");
}
#[test]
fn reviewing_a_host_analogy_preserves_feedback_without_preserving_the_excerpt() {
    let d = tempdir().unwrap();
    let p = project(&d);
    let k = owner(&p);
    approve(
        &p,
        &k,
        "old",
        json!({"target":"salon","category":"experience","claim":"incident","value":"컬러가 고르지 않음","evidence":"제품 조사",
        "links":[{"relation":"signal","to":"shade"},{"relation":"signal","to":"uneven"}]}),
    );
    let q = "벽화의 색조가 얼룩덜룩해";
    let input = json!({"catalog":topics(&p)["catalog"],"query":q,"signals":[["색조","shade"],["얼룩덜룩","uneven"]]});
    let row = interpret(&p, input.clone());
    let review = json!({"id":row["lessons"][0]["id"],"status":"not-applicable","reason":"원인이 다름","interpretation":input});
    let r = call(&p, &["reflect"], review.clone(), true);
    assert_eq!(r["approval"], false);
    assert!(!get(&p, &["history"]).to_string().contains("벽화"));
    assert_eq!(interpret(&p, input.clone())["state"], "clarify");
    let mut second = input.clone();
    second["query"] = json!("다른 재료의 색조가 얼룩덜룩해");
    assert_eq!(interpret(&p, second)["state"], "analogy");
    call(&p, &["reflect", "--private"], review.clone(), false);
    withdraw(&p, &k, "old");
    call(&p, &["reflect"], review, false);
}
