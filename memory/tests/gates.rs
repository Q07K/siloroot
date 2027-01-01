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
