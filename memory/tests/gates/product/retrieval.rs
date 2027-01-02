//! Disposable examples for the cross-platform product gate. No benchmark corpus or model.
use super::*;

#[test]
fn measured_evidence_survives_a_crowded_section_without_a_numeric_keyword() {
    let d = tempdir().unwrap();
    let p = d.path();
    get(p, &["init"]);
    let notes = [
        "# Station",
        "- reservoir weekly volume forecast",
        "- reservoir weekly volume map",
        "- reservoir weekly volume form",
        "- reservoir weekly volume report",
        "- reservoir weekly volume guideline",
        "- reservoir weekly volume record",
        "- reservoir weekly 850 L (estimate)",
        "- archived in 2025-01-05",
        "- 37석의 운행 기준",
        "- 노선 437석의 운행 기준",
    ]
    .join("\n");
    import(p, &[("reservoir.md", &notes)]);
    for q in [
        "reservoir weekly volume",
        "how much water per week at reservoir",
    ] {
        let response = get(p, &["recall", "--query", q]);
        assert!(
            response["candidates"]
                .as_array()
                .unwrap()
                .iter()
                .any(|f| f["event"]["value"] == "reservoir weekly 850 L (estimate)")
        );
        assert!(response["decisions"].as_array().unwrap().is_empty());
    }
    let amount = get(p, &["recall", "--query", "37석"]);
    assert_eq!(amount["candidates"].as_array().unwrap().len(), 1);
    assert_eq!(
        amount["candidates"][0]["event"]["value"],
        "37석의 운행 기준"
    );
}

#[test]
fn execution_trace_does_not_claim_registration_or_verification() {
    let d = tempdir().unwrap();
    let p = d.path();
    let doctor = || get(p, &["doctor"]);
    assert_eq!(doctor()["hook_activity"]["status"], "uninitialized");
    get(p, &["init"]);
    assert_eq!(doctor()["hook_activity"]["status"], "not_observed");
    call(
        p,
        &["hook", "--host", "claude"],
        json!({"cwd":p,"session_id":"operator","hook_event_name":"UserPromptSubmit","prompt":"inspect the turbine"}),
        true,
    );
    let report = doctor();
    assert_eq!(report["registration_source"], "codex_config");
    assert_eq!(
        report["hook_activity"]["recent"]["claude"]["event"],
        "UserPromptSubmit"
    );
    assert!(!report.to_string().contains("turbine"));
    let check = get(p, &["audit", "--path", "guide.md"]);
    assert_eq!(check["coverage"], "includes_unscoped");
    assert_eq!(check["complete"], false);
    assert_eq!(check["enforced"], false);
    assert_eq!(check["counts"]["mismatch"], 0);
}

#[test]
fn rare_subject_beats_repeated_background_terms_in_other_sources() {
    let d = tempdir().unwrap();
    let p = d.path();
    get(p, &["init"]);
    let mut docs = vec![(
        "coast.md",
        "# Maintenance\n- Tidepool needs a technician\n- Tidepool requires a carbon filter\n",
    )];
    let other: Vec<_> = (0..25).map(|i| format!("fleet-{i}.md")).collect();
    for x in &other {
        docs.push((
            x.as_str(),
            "# Repair servicing\n- Repair window servicing\n- Repair window\n",
        ));
    }
    import(p, &docs);
    let v = get(p, &["recall", "--query", "Tidepool repair servicing"]);
    for f in &v["candidates"].as_array().unwrap()[..2] {
        assert!(f["event"]["value"].as_str().unwrap().contains("Tidepool"));
    }
    assert_eq!(v["retrieval"]["status"], "truncated");
    assert!(v["retrieval"]["omitted"].as_u64().unwrap() > 0);
}

fn import(root: &Path, docs: &[(&str, &str)]) {
    let dir = root.join(".siloroot/shared/design");
    std::fs::create_dir_all(&dir).unwrap();
    for (name, body) in docs {
        std::fs::write(dir.join(name), body).unwrap();
    }
    let src = root.to_str().unwrap();
    let plan = get(root, &["migrate", "--source", src, "--action", "plan"]);
    assert_eq!(plan["converted"], docs.len());
    get(
        root,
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
}

#[test]
fn specific_passages_keep_their_place_even_when_many_sources_share_a_header() {
    let d = tempdir().unwrap();
    let p = d.path();
    get(p, &["init"]);
    let mut docs = vec![(
        "kiln.md",
        "# 도자기실\n## 공방 운영\n- 도자기실 서가 안내\n- 도자기실 접수 안내\n- 도자기실 매주 소성량은 추가 검증 필요\n- 도자기실 매주 소성량 산정에는 휴관일 제외\n",
    )];
    let other: Vec<_> = (0..17).map(|i| format!("notes-{i}.md")).collect();
    for x in &other {
        docs.push((
            x.as_str(),
            "# 공방 잡지\n- 매주 다른 주제로 열림\n- 도자기실 안내판\n",
        ));
    }
    import(p, &docs);
    let find = |q: &str| get(p, &["recall", "--query", q]);
    let specific = find("도자기실 매주 소성량");
    let top = &specific["candidates"].as_array().unwrap()[..2];
    assert!(
        top.iter()
            .all(|f| f["event"]["value"].as_str().unwrap().contains("소성량")),
        "{top:?}"
    );
    let natural = find("도자기실 일주일에 몇 점이 나와?");
    assert!(
        natural["candidates"][0]["event"]["value"]
            .as_str()
            .unwrap()
            .contains("소성량")
    );
    assert_eq!(natural["candidate_status"], "unverified");
    assert_eq!(natural["decisions"], json!([]));
}

#[test]
fn full_measurements_survive_spaces_and_compound_symbols() {
    let d = tempdir().unwrap();
    let p = d.path();
    get(p, &["init"]);
    let rows = [
        "11 km",
        "11km/h",
        "11 m",
        "11 m²",
        "11 m³",
        "11 m/s",
        "11 m/s²",
        "11 hours",
        "11 seconds",
        "11시간",
        "11분",
        "11 °C",
        "11 °F",
    ];
    let source = format!("# Readings\n- {}", rows.join("\n- "));
    import(p, &[("readings.md", &source)]);
    for (query, expected) in [
        ("11 km", "11 km"),
        ("11 km/h", "11km/h"),
        ("11 m²", "11 m²"),
        ("11m/s", "11 m/s"),
        ("11\u{202f}m/s²", "11 m/s²"),
        ("11 hours", "11 hours"),
        ("11 시간", "11시간"),
        ("11 °C", "11 °C"),
    ] {
        let found = get(p, &["recall", "--query", query]);
        let values: Vec<_> = found["candidates"]
            .as_array()
            .unwrap()
            .iter()
            .map(|f| f["event"]["value"].as_str().unwrap())
            .collect();
        assert_eq!(values, [expected], "{query}");
    }
}

#[test]
fn numbers_are_not_substrings_or_unrelated_identifiers() {
    let d = tempdir().unwrap();
    let p = d.path();
    get(p, &["init"]);
    import(
        p,
        &[(
            "freight.md",
            "# Manifest\n- pallet 814kg\n- pallet 14 kg\n- 14.8 kg\n- 0.75%\n- 70.75%\n- 18,000원\n- 118,000원\n- 2027-11-03\n- 2027-11-04\n- 14km\n- -14kg\n",
        )],
    );
    for (q, v) in [
        ("14kg", "pallet 14 kg"),
        ("0.75%", "0.75%"),
        ("18000원", "18,000원"),
        ("2027-11-04", "2027-11-04"),
        ("2027-11-04 manifest", "2027-11-04"),
    ] {
        let got = get(p, &["recall", "--query", q]);
        let rows = got["candidates"].as_array().unwrap();
        assert_eq!(
            rows.iter()
                .map(|f| &f["event"]["value"])
                .collect::<Vec<_>>(),
            vec![&json!(v)],
            "{q}"
        );
    }
    let no = get(p, &["recall", "--query", "4kg"]);
    assert_eq!(no["candidates"], json!([]));
    assert_eq!(no["retrieval"]["status"], "no_exact_number");
}

#[test]
fn content_links_are_current_advisory_and_do_not_make_a_rule() {
    let d = tempdir().unwrap();
    let p = d.path();
    get(p, &["init"]);
    let doc = "# Port capacity\n- Pending review 62 tonnes\n";
    import(
        p,
        &[("port.md", doc), ("unrelated.md", "# Different\n- Other\n")],
    );
    let path = "docs/port.md";
    std::fs::create_dir(p.join("docs")).unwrap();
    std::fs::write(
        p.join(path),
        format!("\u{feff}{}", doc.replace('\n', "\r\n")),
    )
    .unwrap();
    let read = |path: &str| get(p, &["brief", "--path", path]);
    let same = read(path);
    assert_eq!(same["document_link"]["state"], "same_content");
    assert_eq!(same["candidate_status"], "unverified");
    assert_eq!(same["candidates"].as_array().unwrap().len(), 2);
    assert_eq!(same["decisions"], json!([]));
    let scoped = get(p, &["recall", "--query", "Other", "--path", path]);
    assert!(scoped["candidates"].as_array().unwrap().iter().all(|f| {
        f["event"]["source"]
            .as_str()
            .unwrap()
            .starts_with("shared/design/port.md#L")
    }));
    std::fs::rename(p.join(path), p.join("docs/renamed.md")).unwrap();
    assert_eq!(
        read("docs/renamed.md")["document_link"]["state"],
        "same_content"
    );
    std::fs::write(p.join(path), doc.replace("62", "71")).unwrap();
    let changed = read(path);
    assert_eq!(changed["document_link"]["state"], "different_content");
    assert_eq!(changed["decisions"], json!([]));
    assert_eq!(changed["blockers"], json!([]));
    assert_eq!(changed["policy_id"], same["policy_id"]);
    let out = call(
        p,
        &["hook", "--host", "claude"],
        json!({"cwd":p,"session_id":"test","hook_event_name":"PreToolUse","tool_name":"Edit","tool_input":{"file_path":path}}),
        true,
    );
    assert!(out.to_string().contains("원문"));
    assert!(!out.to_string().contains("deny"));
    assert!(
        read("docs/missing.md")["candidates"]
            .as_array()
            .unwrap()
            .is_empty()
    );
}

#[test]
fn ambiguous_and_private_lookalikes_do_not_pick_an_import() {
    let d = tempdir().unwrap();
    let p = d.path();
    get(p, &["init"]);
    let body = "# Storage\n- 12 shelves\n";
    import(p, &[("north.md", body), ("south.md", body)]);
    std::fs::write(p.join("near.md"), body).unwrap();
    let got = get(p, &["brief", "--path", "near.md"]);
    assert_eq!(got["document_link"]["state"], "ambiguous");
    assert_eq!(got["candidates"], json!([]));
    let hidden = ".siloroot/private/north.md";
    std::fs::create_dir_all(p.join(".siloroot/private")).unwrap();
    std::fs::write(p.join(hidden), "not public").unwrap();
    let secret = get(p, &["brief", "--path", hidden]);
    assert!(secret["document_link"].is_null());
    assert_eq!(secret["candidates"], json!([]));
}
