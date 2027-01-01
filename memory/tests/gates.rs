use serde_json::{Value, json};
use std::{
    io::Write,
    path::Path,
    process::{Command, Stdio},
};
use tempfile::tempdir;
const BIN: &str = env!("CARGO_BIN_EXE_siloroot");
fn call(root: &Path, args: &[&str], body: Value, ok: bool) -> Value {
    let mut p = Command::new(BIN)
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
    assert_eq!(found["decisions"], json!([]));
    call(p, &["record"], event("retained", "proposal", "later"), true);
    get(p, &["migrate", "--action", "rollback"]);
    assert_eq!(get(p, &["history"])["events"].as_array().unwrap().len(), 1);
}
