mod audit;
mod concepts;
mod customer;
mod db;
mod delivery;
mod experience;
mod grounding;
mod intent;
mod learning;
mod migrate;
mod model;
mod onboarding;
mod package;
mod plugin;
mod portable;
mod practice;
mod preference;
mod premise;
mod query;
mod questions;
mod relevance;
mod resume;
mod retrieval;
mod team;
mod web;
use anyhow::{Result, bail, ensure};
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    env,
    path::{Path, PathBuf},
};
pub const BUILD: &str = match option_env!("SILOROOT_BUILD") {
    Some(v) => v,
    None => env!("CARGO_PKG_VERSION"),
};
#[derive(Default)]
pub struct Args {
    pub cmd: String,
    pub root: PathBuf,
    pub opts: BTreeMap<String, String>,
}
impl Args {
    pub fn get(&self, k: &str) -> &str {
        self.opts.get(k).map(String::as_str).unwrap_or_default()
    }
    pub fn has(&self, k: &str) -> bool {
        self.opts.contains_key(k)
    }
    fn parse() -> Result<Self> {
        let mut it = env::args().skip(1);
        let mut a = Self {
            cmd: it.next().unwrap_or_else(|| "doctor".into()),
            ..Default::default()
        };
        while let Some(k) = it.next() {
            let value = match k.as_str() {
                "--private" | "--json" => "true".into(),
                "--root" | "--target" | "--query" | "--as-of" | "--known-at" | "--revision"
                | "--owner" | "--source" | "--key" | "--action" | "--audience" | "--port"
                | "--out" | "--host" | "--team" | "--schema" | "--path" | "--limit" | "--scope"
                | "--cursor" => it.next().ok_or_else(|| anyhow::anyhow!("missing option"))?,
                _ => bail!("unsupported option"),
            };
            ensure!(
                a.opts.insert(k[2..].into(), value).is_none(),
                "duplicate option"
            );
        }
        ensure!(
            !a.has("schema") || a.get("schema") == "1",
            "unsupported schema"
        );
        ensure!(
            !a.has("cursor") || (a.cmd == "recall" && a.get("action") == "topics"),
            "cursor requires recall --action topics"
        );
        a.root = if a.has("root") {
            PathBuf::from(a.get("root")).canonicalize()?
        } else {
            locate(&env::current_dir()?)?
        };
        ensure!(a.root.is_dir(), "root required");
        if !a.has("root") && a.has("path") {
            let relative = a.get("path");
            ensure!(model::project_path(relative), "unsafe path");
            let file = env::current_dir()?.canonicalize()?.join(relative);
            let p = file
                .strip_prefix(&a.root)?
                .to_string_lossy()
                .replace('\\', "/");
            a.opts.insert("path".into(), p);
        }
        Ok(a)
    }
}
pub fn locate(dir: &Path) -> Result<PathBuf> {
    let dir = dir.canonicalize()?;
    for p in dir.ancestors() {
        if p.join(".siloroot-memory/shared.sqlite3").is_file() {
            return Ok(p.into());
        }
        if p.join(".git").exists() {
            break;
        }
    }
    Ok(dir)
}
fn run(a: &Args) -> Result<Value> {
    match a.cmd.as_str() {
        "doctor" | "--version" => {
            let initialized = a.root.join(".siloroot-memory/shared.sqlite3").is_file();
            let mut result = json!({"engine":"siloroot-rust","build":BUILD,"binary":env::current_exe()?,"root":a.root,"registration":plugin::registration(),"storage":1,"initialized":initialized,"legacy":onboarding::legacy(&a.root).is_some()});
            if a.cmd == "doctor" {
                result["registration_source"] = json!("codex_config");
                result["hook_activity"] = if !initialized {
                    json!({"status":"uninitialized"})
                } else {
                    db::hook_activity(a).unwrap_or_else(|_| json!({"status":"unavailable"}))
                };
            }
            Ok(result)
        }
        "init" | "record" | "history" | "rebuild" => db::command(a),
        "audit" => audit::command(a),
        "reflect" => learning::reflect(a),
        "checkpoint" => resume::save(a, db::input()?),
        "question" | "questions" => questions::command(a),
        "personal" => portable::personal(a),
        "export" => portable::export(a),
        "resume" => resume::read(a),
        "explain" if matches!(a.get("action"), "practice" | "debrief") => practice::exercise(a),
        "brief" | "recall" | "check" | "trace" | "explain" => query::command(a),
        "keygen" | "decide" | "sign" | "approve" => team::command(a),
        "hook" => plugin::hook(a.get("host"), db::input()?),
        "package" => package::command(a),
        "migrate" => migrate::command(a),
        "team" if a.get("action") == "stage" => onboarding::stage(a),
        "team" => team::sync(a),
        "serve" => web::serve(a),
        _ => bail!("unknown command"),
    }
}
fn main() {
    match Args::parse().and_then(|a| run(&a)) {
        Ok(mut v) => {
            if !v.is_null() {
                if v.get("hookSpecificOutput").is_none() {
                    v["schema"] = json!(1);
                }
                if v["enforced"] == true && v["complete"] == false {
                    v["error"] = json!("final file check incomplete");
                    eprintln!("{v}");
                    std::process::exit(3);
                }
                println!("{v}");
            }
        }
        Err(e) => {
            eprintln!("{}", json!({"schema":1,"error":e.to_string()}));
            std::process::exit(2)
        }
    }
}
