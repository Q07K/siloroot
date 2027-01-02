use serde_json::{Value, json};
use std::{
    io::Write,
    path::Path,
    process::{Command, Stdio},
};
use tempfile::tempdir;
const BIN: &str = env!("CARGO_BIN_EXE_siloroot");
#[path = "gates/product.rs"]
mod product;
#[path = "gates/retrieval.rs"]
mod retrieval;
fn call(root: &Path, args: &[&str], body: Value, ok: bool) -> Value {
    host_call(root, args, body, ok, None)
}
fn host_call(root: &Path, args: &[&str], body: Value, ok: bool, marker: Option<&str>) -> Value {
    let mut bin = Command::new(BIN);
    // Keep host fixtures independent of the terminal running cargo.
    bin.env_remove("NOVIFEX_INSIDE");
    if let Some(value) = marker {
        bin.env("NOVIFEX_INSIDE", value);
    }
    let mut p = bin
        .current_dir(root)
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    if !body.is_null() {
        let _ = p
            .stdin
            .take()
            .unwrap()
            .write_all(body.to_string().as_bytes());
    }
    let out = p.wait_with_output().unwrap();
    assert_eq!(
        out.status.success(),
        ok,
        "{args:?} {} {}",
        String::from_utf8_lossy(&out.stderr),
        String::from_utf8_lossy(&out.stdout)
    );
    let bytes = if ok { out.stdout } else { out.stderr };
    if bytes.is_empty() {
        return Value::Null;
    }
    serde_json::from_slice(&bytes).unwrap()
}
fn get(root: &Path, args: &[&str]) -> Value {
    call(root, args, Value::Null, true)
}
#[test]
fn gate0() {
    let d = tempdir().unwrap();
    let r = get(d.path(), &["doctor"]);
    assert_eq!(r["schema"], 1);
    assert_eq!(r["engine"], "siloroot-rust");
    assert!(Path::new(r["binary"].as_str().unwrap()).is_file());
    call(d.path(), &["doctor", "--schema", "2"], json!(null), false);
    assert_eq!(d.path().read_dir().unwrap().count(), 0);
}

#[test]
fn gate8() {
    let d = tempdir().unwrap();
    let root = project(&d);
    let p = root.as_path();
    let key = owner(p);
    assert_eq!(get(p, &["resume"])["state"], "empty");
    let config = p.join("settings.json");
    std::fs::write(&config, r#"{"tries":2}"#).unwrap();
    let mut proposal = event("spec", "proposal", "3");
    proposal["path"] = json!("settings.json");
    proposal["source"] = json!("json:/tries");
    let mut later = event("store", "proposal", "Redis");
    later["claim"] = json!("storage");
    call(p, &["record"], json!([proposal, later]), true);
    for (id, kind, subject, reason) in [
        ("yes", "adopt", "spec", "일시 오류"),
        ("wait", "defer", "store", "운영 비용"),
    ] {
        call(
            p,
            &["approve", "--key", &key],
            json!({"id":id,"kind":kind,"subject":subject,"evidence":reason}),
            true,
        );
    }
    let data = json!({"target":"payment","path":"settings.json","summary":"결제 재시도","evidence":"설정 검사","next":"경계값 테스트","notes":[{"kind":"question","claim":"limit","value":"3회가 많을까?","reason":"검토"}]});
    let first = call(p, &["checkpoint"], data.clone(), true);
    assert_eq!(call(p, &["checkpoint"], data.clone(), true)["added"], 0);
    let mut bad = data.clone();
    bad["notes"][0]["kind"] = json!("adopt");
    call(p, &["checkpoint"], bad, false);
    let v = get(p, &["resume"]);
    assert_eq!(v["checkpoint"]["event"]["id"], first["id"]);
    assert_eq!(v["state"], "reconcile");
    assert_eq!(v["decisions"][0]["check"]["actual"], 2);
    assert_eq!(v["deferred"][0]["event"]["evidence"], "운영 비용");
    assert_eq!(v["notes"][0]["kind"], "question");
    assert_eq!(v["file"]["change"], "unchanged");
    std::fs::write(&config, r#"{"tries":3}"#).unwrap();
    let v = get(p, &["resume"]);
    assert_eq!(v["file"]["change"], "changed");
    assert_eq!(v["decisions"][0]["implementation"], "match");
    assert_eq!(v["state"], "inspect");
    call(p, &["checkpoint"], data.clone(), true);
    get(p, &["init", "--private"]);
    let mut other = data.clone();
    other["summary"] = json!("private-only");
    call(p, &["checkpoint", "--private"], other.clone(), true);
    assert!(!get(p, &["resume"]).to_string().contains("private-only"));
    other["target"] = json!("elsewhere");
    other["path"] = json!("");
    call(p, &["checkpoint"], other, true);
    assert_eq!(
        get(p, &["resume", "--target", "payment"])["state"],
        "continue"
    );
    std::fs::remove_file(config).unwrap();
    assert_eq!(
        get(p, &["resume", "--target", "payment"])["file"]["change"],
        "missing"
    );
}

#[test]
fn gate9() {
    let d = tempdir().unwrap();
    let root = project(&d);
    let p = root.as_path();
    get(p, &["init"]);
    let docs = d.path().join(".siloroot/shared");
    std::fs::create_dir_all(&docs).unwrap();
    let path = docs.join("rules.md");
    let src = d.path().to_str().unwrap();
    let apply = |content: &str| {
        std::fs::write(&path, content).unwrap();
        let plan = get(p, &["migrate", "--source", src, "--action", "plan"]);
        get(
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
    };
    apply(
        "# CSV\n## 기준\n- 3000행\n### 예외 사항\n#### 운영자\n- 5000행\n## 다른 기능\n- 7000행\n- 예전 예외를 확인함",
    );
    let find = |s: &str| get(p, &["recall", "--query", s, "--limit", "1"]);
    let before = find("3000행");
    let first = chrono::Utc::now().to_rfc3339();
    let historical = |t: &str| {
        get(
            p,
            &[
                "recall",
                "--query",
                "3000행",
                "--known-at",
                t,
                "--as-of",
                t,
                "--limit",
                "1",
            ],
        )
    };
    let handoff = json!({"target":"csv","summary":"CSV 한도 검토","next":"관리자 확인","evidence":"기준 대조","refs":[before["candidates"][0]["event"]["id"]]});
    call(p, &["checkpoint"], handoff.clone(), true);
    assert_eq!(
        get(p, &["resume"])["references"][0]["event"]["value"],
        "3000행"
    );
    assert_eq!(before["linked_candidates"][0]["event"]["value"], "5000행");
    assert_eq!(before["linked_candidates"][0]["relation"], "exception");
    assert_eq!(find("7000행")["linked_candidates"], json!([]));
    apply("# CSV\n\n## 기준\n- 3000행\n### 예외 사항\n- 6000행");
    std::fs::remove_file(path).unwrap();
    let now = find("6000행");
    let second = chrono::Utc::now().to_rfc3339();
    get(p, &["rebuild"]);
    let h = historical(&first);
    assert_eq!(h["import_history"]["status"], "replayed");
    assert_eq!(h["candidates"], before["candidates"]);
    assert_eq!(h["linked_candidates"], before["linked_candidates"]);
    assert_eq!(get(p, &["resume"])["references"][0]["status"], "inactive");
    call(p, &["checkpoint"], handoff, false);
    assert_eq!(
        now["linked_candidates"][0]["event"]["source"],
        "shared/rules.md#L4"
    );
    assert_eq!(
        now["linked_candidates"][0]["event"]["claim"],
        before["candidates"][0]["event"]["claim"]
    );
    assert_eq!(now["decisions"], json!([]));
    assert_eq!(
        find("3000행")["linked_candidates"][0]["event"]["value"],
        "6000행"
    );
    get(p, &["migrate", "--action", "rollback"]);
    assert_eq!(
        historical(&second)["linked_candidates"][0]["event"]["value"],
        "6000행"
    );
    assert_eq!(
        historical(&first)["linked_candidates"],
        before["linked_candidates"]
    );
    assert_eq!(
        find("3000행")["linked_candidates"],
        before["linked_candidates"]
    );
}

#[test]
fn gate10() {
    let d = tempdir().unwrap();
    let root = project(&d);
    let p = root.as_path();
    let key = owner(p);
    let hook = |host: &str, q: &str| {
        call(
            p,
            &["hook", "--host", host],
            json!({"cwd":p,"hook_event_name":"UserPromptSubmit","session_id":"new","prompt":q}),
            true,
        )["hookSpecificOutput"]["additionalContext"]
            .as_str()
            .unwrap()
            .to_owned()
    };
    assert!(hook("codex", "이어서").contains("없습니다"));
    let path = "policy.json";
    std::fs::write(p.join(path), r#"{"count":2}"#).unwrap();
    let mut rule = event("rule", "proposal", "3");
    rule["source"] = json!("json:/count");
    rule["path"] = json!(path);
    let mut store = event("cache", "proposal", "Redis");
    store["claim"] = json!("storage");
    call(p, &["record"], json!([rule, store]), true);
    for (id, kind, subject, why) in [
        ("go", "adopt", "rule", "재시도"),
        ("hold", "defer", "cache", "운영 비용"),
    ] {
        call(
            p,
            &["approve", "--key", &key],
            json!({"id":id,"kind":kind,"subject":subject,"evidence":why}),
            true,
        );
    }
    let checkpoint = json!({"target":"payment","path":path,"summary":"결제 재시도 구현","evidence":"설정 확인","next":"경계값 테스트","notes":[{"kind":"question","claim":"count","value":"3회가 많을까?","reason":"재검토"}]});
    let mut bad = checkpoint.clone();
    bad["summary"] = json!("token=secret");
    call(p, &["checkpoint"], bad, false);
    call(p, &["checkpoint"], checkpoint.clone(), true);
    for host in ["codex", "claude"] {
        let r = hook(host, "저번에 하던 거 이어서 하자");
        for s in [
            "채택",
            "보류 Redis",
            "운영 비용",
            "mismatch",
            "현재 값 2",
            "경계값 테스트",
            "미승인",
            "3회가 많을까?",
        ] {
            assert!(r.contains(s), "{s} in {r}")
        }
    }
    let mut other = checkpoint.clone();
    other["target"] = json!("search");
    other["summary"] = json!("검색 최적화");
    other["path"] = json!("");
    other["notes"] = json!([]);
    call(p, &["checkpoint"], other, true);
    assert!(hook("codex", "이어서").contains("검색 최적화"));
    for q in [
        "결제를 이어서 하자",
        "결제는 어디까지 했어?",
        "검색 말고 결제 이어서 하자",
    ] {
        let result = get(p, &["resume", "--query", q]);
        assert_eq!(result["target"], "payment", "{q}");
        for host in ["codex", "claude"] {
            let s = hook(host, q);
            assert!(
                s.contains("mismatch") && s.contains("현재 값 2") && !s.contains("검색 최적화"),
                "{q}: {s}"
            );
        }
    }
    for (q, reason) in [
        ("환불 작업 이어서 하자", "unmatched"),
        ("결제 검색 이어서 하자", "ambiguous"),
        ("검색 말고 이어서 하자", "unmatched"),
    ] {
        let v = get(p, &["resume", "--query", q]);
        assert_eq!(v["state"], "clarify");
        assert_eq!(v["reason"], reason);
        assert!(v.get("checkpoint").is_none() && v.get("target").is_none());
        for host in ["codex", "claude"] {
            let s = hook(host, q);
            assert!(
                s.contains("선택 보류") && !s.contains("이전 제안") && !s.contains("경계값"),
                "{q}: {s}"
            );
        }
    }
    std::fs::write(p.join(path), r#"{"count":3}"#).unwrap();
    let r = hook("codex", "결제 재시도 작업 이어서 해줘");
    assert!(
        r.contains("현재 값 3") && r.contains("changed") && !r.contains("검색 최적화"),
        "{r}"
    );
    assert!(!get(p, &["trace"]).to_string().contains("이어서 해줘"));
}

#[test]
fn gate11() {
    let d = tempdir().unwrap();
    let root = project(&d);
    let p = root.as_path();
    let key = owner(p);
    let pick = "pickup.json";
    let stock = "stock.json";
    let chilled = "cold.json";
    let approve = |id: &str, target: &str, file: &str, n: i32, links: Value| {
        let subject = format!("p-{id}");
        call(
            p,
            &["record"],
            json!({"id":subject,"kind":"proposal","target":target,"claim":"hold","value":n.to_string(),"path":file,"source":"json:/hold","links":links,"evidence":"review"}),
            true,
        );
        call(
            p,
            &["approve", "--key", &key],
            json!({"id":id,"kind":"adopt","subject":subject,"evidence":"checked"}),
            true,
        );
    };
    for (file, n) in [(pick, 90), (stock, 45), (chilled, 12)] {
        std::fs::write(p.join(file), json!({"hold":n}).to_string()).unwrap();
    }
    approve("pickup90", "pickup", pick, 90, json!([]));
    approve(
        "stock45",
        "inventory",
        stock,
        45,
        json!([{"relation":"governs","to":"stock"}]),
    );
    approve("cold12", "inventory", chilled, 12, json!([]));
    let brief = |file: &str| get(p, &["brief", "--path", file]);
    let checkpoint = |target: &str, file: &str| {
        call(
            p,
            &["checkpoint"],
            json!({"target":target,"path":file,"summary":"비교","next":"검토","evidence":"test"}),
            true,
        );
    };
    let pre = |host: &str| {
        let input = if host == "codex" {
            json!({"command":"*** Begin Patch\n*** Update File: pickup.json\n*** End Patch"})
        } else {
            json!({"file_path":p.join(pick)})
        };
        call(
            p,
            &["hook", "--host", host],
            json!({"cwd":p,"hook_event_name":"PreToolUse","tool_input":input}),
            true,
        )
    };
    let id = brief(pick)["decision_id"].clone();
    let unchanged = || {
        let v = brief(pick);
        assert_eq!(v["decision_id"], id);
        assert_eq!(v["decisions"].as_array().unwrap().len(), 1);
        for host in ["claude", "codex"] {
            let r = pre(host);
            assert_ne!(r["hookSpecificOutput"]["permissionDecision"], "deny");
            assert!(r.to_string().contains("pickup90"));
        }
    };
    unchanged();
    checkpoint("stock", pick);
    unchanged();
    assert_eq!(get(p, &["resume"])["decision_id"], id);
    call(
        p,
        &["record"],
        json!({"kind":"question","id":"q","claim":"hold","target":"stock","path":pick,"value":"적용?","evidence":"unconfirmed"}),
        true,
    );
    unchanged();
    for file in [stock, chilled] {
        checkpoint("inventory", file);
        let v = get(p, &["resume"]);
        assert_eq!(v["decision_id"], brief(file)["decision_id"]);
        assert_eq!(v["state"], "continue");
        assert_eq!(v["decisions"].as_array().unwrap().len(), 1);
        assert_eq!(v["decisions"][0]["implementation"], "match");
    }
    approve("other", "pickup", pick, 60, json!([]));
    assert_eq!(brief(pick)["blockers"], json!(["claim-conflict"]));
    for host in ["codex", "claude"] {
        assert_eq!(
            pre(host)["hookSpecificOutput"]["permissionDecision"],
            "deny"
        );
    }
}

fn event(id: &str, kind: &str, value: &str) -> Value {
    json!({"id":id,"kind":kind,"target":"payment","claim":"retries","value":value,"unit":"times","evidence":"review #42","path":"src/pay.rs"})
}
#[test]
fn gate1() {
    let d = tempdir().unwrap();
    let p = d.path();
    get(p, &["init"]);
    let x = event("p", "proposal", "3");
    let y = event("bad", "adopt", "3");
    call(p, &["record"], json!([x, y]), false);
    assert_eq!(get(p, &["history"])["events"], json!([]));
    let h = (0..4)
        .map(|_| {
            let root = p.to_owned();
            let x = x.clone();
            std::thread::spawn(move || call(&root, &["record"], x, true))
        })
        .collect::<Vec<_>>();
    assert_eq!(
        h.into_iter()
            .map(|j| j.join().unwrap()["added"].as_i64().unwrap())
            .sum::<i64>(),
        1
    );
    call(p, &["record"], event("p", "proposal", "4"), false);
    get(p, &["init", "--private"]);
    call(
        p,
        &["record", "--private"],
        event("secret", "question", "hidden"),
        true,
    );
    let before = get(p, &["history"]);
    assert_eq!(before["events"].as_array().unwrap().len(), 1);
    get(p, &["rebuild"]);
    assert_eq!(before, get(p, &["history"]));
    assert!(!before.to_string().contains("hidden"));
}

fn owner(p: &Path) -> String {
    let k = p
        .parent()
        .unwrap()
        .join(format!("{}.key", p.file_name().unwrap().to_str().unwrap()));
    let k = k.to_str().unwrap();
    let o = get(p, &["keygen", "--out", k]);
    get(
        p,
        &[
            "init",
            "--owner",
            o["owner"].as_str().unwrap(),
            "--team",
            "shop",
        ],
    );
    k.into()
}
fn project(d: &tempfile::TempDir) -> std::path::PathBuf {
    let p = d.path().join("app");
    std::fs::create_dir(&p).unwrap();
    p
}
#[test]
fn gate2() {
    let d = tempdir().unwrap();
    let root = project(&d);
    let p = root.as_path();
    let key = owner(p);
    let mut storage = event("redis", "proposal", "redis");
    storage["claim"] = json!("storage");
    call(
        p,
        &["record"],
        json!([event("v1", "proposal", "3"), storage]),
        true,
    );
    let decision =
        json!({"id":"a","kind":"adopt","subject":"v1","evidence":"approved retries only"});
    call(p, &["decide"], decision.clone(), false);
    let mut forged = call(p, &["sign", "--key", &key], decision.clone(), true);
    forged["payload"]["data"]["decision"]["value"] = json!("10");
    call(p, &["decide"], forged, false);
    call(p, &["approve", "--key", &key], decision, true);
    call(
        p,
        &["approve", "--key", &key],
        json!({"id":"hold","kind":"defer","subject":"redis","evidence":"more review"}),
        true,
    );
    let mut o = event("obs", "observation", "2");
    o["revision"] = json!("code-v4");
    o["subject"] = json!("a");
    call(
        p,
        &["record"],
        json!([
            event("q", "question", "too high?"),
            o,
            event("v2", "proposal", "2")
        ]),
        true,
    );
    let cmd = ["brief", "--target", "payment"];
    let v = get(p, &cmd);
    assert_eq!(v["decisions"].as_array().unwrap().len(), 1);
    assert_eq!(v["decisions"][0]["implementation"], "mismatch");
    assert_eq!(v["decisions"][0]["deployment"], "unknown");
    assert_eq!(v["deferred"][0]["event"]["claim"], "storage");
    let known = chrono::Utc::now().to_rfc3339();
    call(
        p,
        &["approve", "--key", &key],
        json!({"id":"b","kind":"adopt","subject":"v2","replaces":"a","effective":"2090-01-01T00:00:00Z","evidence":"next period"}),
        true,
    );
    get(p, &["rebuild"]);
    assert_eq!(get(p, &cmd)["decision_id"], v["decision_id"]);
    let future = [
        "brief",
        "--target",
        "payment",
        "--as-of",
        "2091-01-01T00:00:00Z",
    ];
    assert_eq!(
        get(p, &future)["decisions"][0]["decision"]["event"]["value"],
        "2"
    );
    assert_eq!(
        get(p, &[&future[..], &["--known-at", &known]].concat())["decision_id"],
        v["decision_id"]
    );
    assert_eq!(p.read_dir().unwrap().count(), 1);
}

#[test]
fn gate3() {
    let d = tempdir().unwrap();
    let root = project(&d);
    let p = root.as_path();
    get(p, &["init"]);
    let market = d.path().join("market");
    let opts = [
        "package",
        "--out",
        market.to_str().unwrap(),
        "--host",
        "codex",
    ];
    get(p, &opts);
    let plugin = market.join("plugins/siloroot-memory");
    assert!(plugin.join(".codex-plugin/plugin.json").is_file());
    let bin = plugin.join("bin").join(if cfg!(windows) {
        "siloroot.exe"
    } else {
        "siloroot"
    });
    let home = d.path().join("profile");
    std::fs::create_dir(&home).unwrap();
    let config = home.join("config.toml");
    std::fs::write(
        &config,
        "[plugins.\"siloroot-memory@siloroot-memory\"]\nenabled = true\n",
    )
    .unwrap();
    let run = |event: &str| {
        let mut child = Command::new(&bin)
            .env("CODEX_HOME", &home)
            .current_dir(p)
            .args(["hook", "--host", "codex"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let input = json!({"cwd":p,"hook_event_name":event,"prompt":"payment","tool_name":"apply_patch","tool_input":{"patch":"*** Begin Patch\n*** Update File: src/pay.rs\n*** End Patch"}});
        child
            .stdin
            .take()
            .unwrap()
            .write_all(input.to_string().as_bytes())
            .unwrap();
        let output = child.wait_with_output().unwrap();
        assert!(output.status.success());
        String::from_utf8(output.stdout).unwrap()
    };
    assert!(run("SessionStart").contains("single-configured"));
    call(p, &["record"], event("p", "proposal", "3"), true);
    assert!(run("UserPromptSubmit").contains("retries"));
    assert!(run("PreToolUse").contains("brief"));
    run("PostToolUse");
    assert_eq!(get(p, &["history"])["events"][1]["event"]["kind"], "report");
    assert!(get(p, &["trace"]).to_string().contains("codex/PostToolUse"));
    std::fs::write(&config,"[plugins.\"siloroot-memory@siloroot-memory\"]\nenabled = true\n[plugins.\"siloroot@siloroot\"]\nenabled = true\n").unwrap();
    assert!(run("SessionStart").contains("duplicate"));
}

#[test]
fn gate4() {
    let d = tempdir().unwrap();
    let root = project(&d);
    let p = root.as_path();
    get(p, &["init"]);
    let source = d.path().join("original");
    let docs = source.join(".siloroot/shared");
    std::fs::create_dir_all(&docs).unwrap();
    let file = docs.join("limit.md");
    let text = "---\ntype: decision\nstatus: 확정\n---\n# CSV\n## 결정\n- 3000행\n### 예외 사항\n- 관리자 5000행\n";
    std::fs::write(&file, text).unwrap();
    std::fs::write(docs.join("skip.md"), "private/test.md").unwrap();
    std::fs::write(docs.join("img.jpg"), "x").unwrap();
    let src = source.to_str().unwrap();
    let plan = get(p, &["migrate", "--source", src, "--action", "plan"]);
    assert_eq!(plan["files"], 3);
    assert_eq!(plan["converted"], 1);
    let rev = plan["revision"].as_str().unwrap();
    let apply = [
        "migrate",
        "--source",
        src,
        "--action",
        "apply",
        "--revision",
        rev,
    ];
    std::fs::write(&file, "changed").unwrap();
    call(p, &apply, json!(null), false);
    std::fs::write(&file, text).unwrap();
    assert_eq!(get(p, &apply)["added"], 3);
    assert_eq!(get(p, &apply)["added"], 0);
    assert_eq!(std::fs::read_to_string(&file).unwrap(), text);
    std::fs::rename(&source, d.path().join("detached")).unwrap();
    let found = get(p, &["recall", "--query", "5000행"]);
    assert_eq!(found["candidates"][0]["event"]["category"], "exception");
    assert_eq!(found["candidates"][0]["event"]["legacy_status"], "확정");
    let natural = get(p, &["recall", "--query", "관리자는 5000행만 가능한가요"]);
    assert_eq!(natural["candidates"][0]["event"]["value"], "관리자 5000행");
    assert_eq!(found["decisions"], json!([]));
    call(p, &["record"], event("retained", "proposal", "later"), true);
    get(p, &["migrate", "--action", "rollback"]);
    assert_eq!(get(p, &["history"])["events"].as_array().unwrap().len(), 1);
}

#[test]
fn gate5() {
    let d = tempdir().unwrap();
    let root = project(&d);
    let a = root.as_path();
    let key = owner(a);
    let b = d.path().join("member");
    std::fs::create_dir(&b).unwrap();
    let owner = get(a, &["init"]);
    get(
        &b,
        &[
            "init",
            "--team",
            "shop",
            "--owner",
            owner["owner"].as_str().unwrap(),
        ],
    );
    let mut policy = event("v1", "proposal", "3");
    policy["category"] = json!("policy");
    policy["path"] = json!("src/pay.json");
    policy["source"] = json!("json:/max");
    call(a, &["record"], policy, true);
    call(
        a,
        &["approve", "--key", &key],
        json!({"id":"a","kind":"adopt","subject":"v1","evidence":"signed"}),
        true,
    );
    let mut design = event("v2", "proposal", "DangerDialog");
    design["category"] = json!("design");
    design["claim"] = json!("confirm");
    design["path"] = json!("ui/");
    design["links"] = json!([{"relation":"governs","to":"a"}]);
    call(a, &["record"], design, true);
    call(
        a,
        &["approve", "--key", &key],
        json!({"id":"b","kind":"adopt","subject":"v2","evidence":"approved"}),
        true,
    );
    let packet = get(a, &["team", "--action", "publish", "--key", &key]);
    let receive = ["team", "--action", "receive"];
    let mut fake = packet.clone();
    fake["payload"]["data"]["proofs"] = json!([]);
    call(&b, &receive, fake, false);
    assert_eq!(call(&b, &receive, packet.clone(), true)["received"], 2);
    call(&b, &receive, packet, false);
    let dir = b.join("src");
    std::fs::create_dir(&dir).unwrap();
    std::fs::write(dir.join("pay.json"), r#"{"max":2,"color":"blue"}"#).unwrap();
    let mut handoff = event("work", "handoff", "pending");
    handoff["path"] = json!("src/pay.json");
    handoff["next"] = json!("check retries");
    handoff["owner"] = json!("backend");
    call(&b, &["record"], handoff, true);
    let r = get(&b, &["check", "--path", "src/pay.json"]);
    assert_eq!(r["work"][0]["event"]["owner"], "backend");
    assert_eq!(
        get(&dir, &["brief", "--path", "pay.json"])["decision_id"],
        r["decision_id"]
    );
    let results = r["decisions"].as_array().unwrap();
    assert_eq!(results.len(), 2);
    assert!(results.iter().any(|d| d["implementation"] == "mismatch"));
    assert!(results.iter().any(|d| d["implementation"] == "unverified"));
    let mut fork = event("v3", "proposal", "5");
    fork["path"] = json!("src/");
    call(a, &["record"], fork, true);
    call(
        a,
        &["approve", "--key", &key],
        json!({"id":"fork","kind":"adopt","subject":"v3","evidence":"conflicting"}),
        true,
    );
    let next = get(a, &["team", "--action", "publish", "--key", &key]);
    call(&b, &receive, next, true);
    for _ in 0..2 {
        assert_eq!(
            get(&dir, &["brief", "--path", "pay.json"])["blockers"],
            json!(["claim-conflict"])
        );
    }
}

#[test]
fn gate6() {
    use std::io::{BufRead, BufReader, Read};
    let d = tempdir().unwrap();
    let root = project(&d);
    let p = root.as_path();
    let key = owner(p);
    let mut x = event("search", "experience", "method B");
    x["conditions"] = json!(["memory", "recovery"]);
    x["next"] = json!("measure recovery");
    call(p, &["record"], x, true);
    let cmd = ["brief", "--target", "payment"];
    assert_eq!(get(p, &cmd)["reconsider"], json!([]));
    let mut change = event("new", "condition", "resolved");
    change["claim"] = json!("memory");
    call(p, &["record"], change, true);
    let result = get(p, &cmd);
    assert_eq!(result["reconsider"][0]["remaining"], json!(["recovery"]));
    assert_eq!(result["decisions"], json!([]));
    let msg = json!({"cwd":p,"hook_event_name":"UserPromptSubmit","prompt":"payment"});
    let hook = ["hook", "--host", "codex"];
    assert!(
        call(p, &hook, msg.clone(), true)
            .to_string()
            .contains("recovery")
    );
    assert!(!call(p, &hook, msg, true).to_string().contains("recovery"));
    struct Server(std::process::Child);
    impl Drop for Server {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }
    let mut server = Server(
        Command::new(BIN)
            .arg("serve")
            .current_dir(p)
            .stdout(Stdio::piped())
            .spawn()
            .unwrap(),
    );
    let line = BufReader::new(server.0.stdout.take().unwrap())
        .lines()
        .next()
        .unwrap()
        .unwrap();
    let url = serde_json::from_str::<Value>(&line).unwrap()["url"]
        .as_str()
        .unwrap()
        .to_owned();
    let host = url.trim_start_matches("http://");
    let request = |method: &str, path: &str, origin: &str, body: &str| {
        let mut socket = std::net::TcpStream::connect(host).unwrap();
        // A rejected origin can close the connection before a separately
        // written body arrives. Send one frame and read the declared body,
        // without relying on a clean TCP shutdown after an HTTP response.
        let frame = format!(
            "{method} {path} HTTP/1.1\r\nHost: {host}\r\nOrigin: {origin}\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
            body.len()
        );
        socket
            .set_read_timeout(Some(std::time::Duration::from_secs(10)))
            .unwrap();
        socket.write_all(frame.as_bytes()).unwrap();
        let mut input = BufReader::new(socket);
        let mut headers = String::new();
        while !headers.ends_with("\r\n\r\n") {
            assert!(
                input.read_line(&mut headers).unwrap() > 0,
                "truncated {method} {path}"
            );
        }
        let len = headers
            .lines()
            .find_map(|line| {
                let (key, val) = line.split_once(':')?;
                if key.eq_ignore_ascii_case("content-length") {
                    val.trim().parse::<usize>().ok()
                } else {
                    None
                }
            })
            .unwrap_or_else(|| panic!("missing response length for {method} {path}"));
        let mut response = vec![0; len];
        input.read_exact(&mut response).unwrap();
        headers + &String::from_utf8(response).unwrap()
    };
    let v = request("GET", "/api/brief?target=payment", &url, "");
    assert!(v.contains(result["decision_id"].as_str().unwrap()));
    assert!(request("GET", "/api/brief?private=true", &url, "").contains("400 Bad"));
    assert!(request("POST", "/api/decision", "http://foreign", "{}").contains("403 Forbidden"));
    assert!(request("POST", "/api/decision", &url, "{}").contains("403 Forbidden"));
    call(p, &["record"], event("prop", "proposal", "3"), true);
    let packet = call(
        p,
        &["sign", "--key", &key],
        json!({"id":"approved","kind":"adopt","subject":"prop","evidence":"checked"}),
        true,
    );
    assert!(request("POST", "/api/decision", &url, &packet.to_string()).contains("200 OK"));
    let r = request("GET", "/api/resume?query=refund", &url, "");
    assert!(r.contains("\"state\":\"clarify\"") && !r.contains("\"next\""));
    assert!(request("GET", "/api/resume?private=true", &url, "").contains("400 Bad"));
    let id = get(p, &["brief", "--path", "src/pay.rs"])["decision_id"].clone();
    for role in ["developer", "lead", "customer"] {
        let r = request(
            "GET",
            &format!("/api/brief?path=src%2Fpay.rs&audience={role}"),
            &url,
            "",
        );
        assert!(
            r.contains(id.as_str().unwrap()) && r.contains("verification"),
            "{role}"
        );
        if role == "customer" {
            assert!(!r.contains("review #42") && !r.contains("src/pay.rs"));
        }
    }
    assert!(request("GET", "/api/resume?target=payment", &url, "").contains(id.as_str().unwrap()));
    assert_eq!(
        get(p, &cmd)["decisions"][0]["decision"]["event"]["id"],
        "approved"
    );
}

#[test]
fn gate7() {
    use sha2::{Digest, Sha256};
    let d = tempdir().unwrap();
    let root = project(&d);
    let p = root.as_path();
    get(p, &["init"]);
    call(p, &["record"], event("v1", "proposal", "3"), true);
    for host in ["codex", "claude"] {
        for generation in 1..=2 {
            let out = d.path().join(format!("{host}-{generation}"));
            let info = get(
                p,
                &["package", "--out", out.to_str().unwrap(), "--host", host],
            );
            assert_eq!(info["host"], host);
            let base = out.join("plugins/siloroot-memory");
            let bin = base.join("bin").join(info["binary"].as_str().unwrap());
            assert_eq!(
                format!("{:x}", Sha256::digest(std::fs::read(&bin).unwrap())),
                info["sha256"]
            );
            let hooks = std::fs::read_to_string(base.join("hooks/hooks.json")).unwrap();
            assert!(!hooks.contains("node "));
            assert!(hooks.contains("PostToolUse"));
            let b = Command::new(&bin)
                .current_dir(p)
                .args(["brief", "--target", "payment"])
                .output()
                .unwrap();
            assert!(b.status.success());
            assert_eq!(
                serde_json::from_slice::<Value>(&b.stdout).unwrap()["candidates"][0]["event"]["id"],
                "v1"
            );
            let mut child = Command::new(&bin)
                .current_dir(p)
                .args(["hook", "--host", host])
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .spawn()
                .unwrap();
            child
                .stdin
                .take()
                .unwrap()
                .write_all(
                    json!({"cwd":p,"hook_event_name":"SessionStart"})
                        .to_string()
                        .as_bytes(),
                )
                .unwrap();
            let response = child.wait_with_output().unwrap();
            assert!(response.status.success());
            assert!(
                String::from_utf8(response.stdout)
                    .unwrap()
                    .contains("SiloRoot Rust")
            );
            std::fs::rename(&out, d.path().join(format!("retired-{host}-{generation}"))).unwrap();
            assert_eq!(get(p, &["history"])["events"][0]["event"]["id"], "v1");
        }
    }
}

#[test]
fn gate4_ranking() {
    let d = tempdir().unwrap();
    let root = project(&d);
    let p = root.as_path();
    get(p, &["init"]);
    let src = d.path().join("old");
    let docs = src.join(".siloroot/shared");
    std::fs::create_dir_all(&docs).unwrap();
    std::fs::write(docs.join("graph.md"),"---\ntype: decision\n---\n## 결정\n- 그래프 500개 제한\n### 예외\n- 그래프 500개 제한은 가속 실패 시 적용\n").unwrap();
    std::fs::write(
        docs.join("roadmap.md"),
        "---\ntype: roadmap\n---\n".to_string() + &"- 그래프 500개 제한 적용\n".repeat(12),
    )
    .unwrap();
    let source = src.to_str().unwrap();
    let plan = get(p, &["migrate", "--source", source, "--action", "plan"]);
    get(
        p,
        &[
            "migrate",
            "--source",
            source,
            "--action",
            "apply",
            "--revision",
            plan["revision"].as_str().unwrap(),
        ],
    );
    let r = get(p, &["recall", "--query", "그래프 500개 제한은 왜 생겼어"]);
    assert_eq!(r["candidates"][0]["event"]["category"], "exception");
    assert_ne!(
        r["candidates"][0]["event"]["target"],
        r["candidates"][1]["event"]["target"]
    );
    assert_eq!(r["partial"], true);
}
