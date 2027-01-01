mod approval;
mod brief;
mod host;
mod memory;
mod ontology;
mod policy;
mod relations;
// Keep the standalone Wasm build's cdylib-only optimization profile.
#[path = "../search-evidence/src/lib.rs"]
mod search_evidence;
mod store;
mod sync;
mod workspace;

use anyhow::{Result, bail, ensure};
use serde::Deserialize;
use serde_json::{Value, json};
use std::io::{self, Read};

const COMMANDS: &[&str] = &[
    "workspace",
    "ontology",
    "host",
    "verify-project",
    "verify-team",
    "team-rules",
    "publish-team",
    "sync-team",
    "brief",
    "context",
    "record",
    "recall",
    "reference",
    "export",
    "restore",
];

// The shared result is computed independently of the opt-in private lookups.
// Only named read operations are allowed. No nested command or partial write.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Context {
    protocol: u8,
    brief: brief::Input,
    recall: store::Input,
    reference: Option<store::Input>,
}

fn context(req: Context) -> Result<Value> {
    ensure!(
        req.protocol == 1 && req.brief.target == req.recall.target,
        "context"
    );
    let shared = brief::project(req.brief)?;
    let local = store::run("recall", req.recall)?;
    let mut result = json!({"protocol":1,"brief":shared,"localMemory":local});
    if let Some(reference) = req.reference {
        result["localReference"] = store::run("reference", reference)?;
    }
    Ok(result)
}

fn dispatch(command: &str, bytes: &[u8]) -> Result<Value> {
    match command {
        "ontology" => ontology::project(serde_json::from_slice(bytes)?),
        "host" => host::run(serde_json::from_slice(bytes)?),
        "verify-project" | "verify-team" => approval::run(command, bytes),
        "team-rules" => policy::resolve(serde_json::from_slice(bytes)?),
        "publish-team" => sync::publish(serde_json::from_slice(bytes)?),
        "sync-team" => sync::sync(serde_json::from_slice(bytes)?),
        "workspace" => workspace::run(serde_json::from_slice(bytes)?),
        "brief" => brief::project(serde_json::from_slice(bytes)?),
        "context" => context(serde_json::from_slice(bytes)?),
        "record" | "recall" | "reference" | "export" | "restore" => {
            store::run(command, serde_json::from_slice(bytes)?)
        }
        _ => bail!("arguments"),
    }
}

fn run() -> Result<Value> {
    let mut args = std::env::args().skip(1);
    let command = args.next().unwrap_or_default();
    ensure!(args.next().is_none(), "arguments");
    match command.as_str() {
        "--version" => {
            return Ok(
                json!({"engine":"siloroot","version":env!("CARGO_PKG_VERSION"),"protocol":1}),
            );
        }
        "" | "--help" => {
            return Ok(
                json!({"protocol":1,"stdin":"JSON","commands":COMMANDS,"plugin":["scripts/brief.mjs","scripts/memory.mjs"]}),
            );
        }
        name if COMMANDS.contains(&name) => (),
        _ => bail!("arguments"),
    }
    let mut bytes = Vec::new();
    const LIMIT: u64 = 32 * 1024 * 1024;
    io::stdin().take(LIMIT + 1).read_to_end(&mut bytes)?;
    ensure!(bytes.len() as u64 <= LIMIT, "input-limit");
    dispatch(&command, &bytes)
}

fn main() {
    match run() {
        Ok(value) => println!("{value}"),
        Err(err) => {
            // Never echo input or file contents to a host's error channel.
            let code = if err.is::<serde_json::Error>() {
                "invalid-json"
            } else if err.is::<io::Error>() {
                "storage-error"
            } else {
                "invalid-request"
            };
            eprintln!("{}", json!({"error":code}));
            std::process::exit(2)
        }
    }
}
