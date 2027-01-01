//! Host adapters keep process handles, paths and filesystem permissions.
//! The same engine makes decisions for both plugin registrations.
use anyhow::{Result, ensure};
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Deserialize)]
pub struct Request {
    protocol: u8,
    #[serde(flatten)]
    command: Command,
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "kebab-case", deny_unknown_fields)]
enum Command {
    Rpc {
        method: String,
        server: String,
        tool: Option<String>,
        binding: Option<Binding>,
        turn: Option<String>,
        thread: Option<String>,
        bound: Option<Binding>,
    },
    Trail {
        text: String,
    },
    Register {
        base: String,
        names: BTreeSet<String>,
    },
    Migrations {
        from: u32,
        to: u32,
        steps: Vec<[u32; 2]>,
    },
    Restore {
        // v1 backup manifests use null for a file moved away by migration.
        after: BTreeMap<String, Option<String>>,
        current: Vec<(String, String)>,
    },
}

#[derive(Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Binding {
    root: String,
    session: String,
}

fn identifier(s: &str) -> bool {
    (1..=128).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

pub fn run(request: Request) -> Result<Value> {
    ensure!(request.protocol == 1, "protocol");
    let result = match request.command {
        Command::Rpc {
            method,
            server,
            tool,
            binding,
            turn,
            thread,
            bound,
        } => {
            ensure!(matches!(server.as_str(), "search" | "prompt"), "server");
            let route = match method.as_str() {
                "initialize" | "tools/list" | "ping" => method.as_str(),
                "tools/call" if server == "search" && tool.as_deref() == Some("lookup") => "lookup",
                "tools/call" if server == "prompt" => {
                    if tool.as_deref() == Some("siloroot_turn")
                        && binding.as_ref().is_some_and(|b| {
                            identifier(&b.session)
                                && thread.as_ref() == Some(&b.session)
                                && turn.as_deref().is_some_and(identifier)
                                && !b.root.contains('\0')
                                && std::path::Path::new(&b.root).is_absolute()
                                && bound.as_ref().is_none_or(|prev| prev == b)
                        })
                    {
                        "turn"
                    } else {
                        "denied"
                    }
                }
                _ => "unknown",
            };
            json!(route)
        }
        Command::Trail { text } => {
            let mut items = Vec::new();
            let mut matches = None;
            for line in text.lines() {
                let Ok(row) = serde_json::from_str::<Value>(line) else {
                    continue;
                };
                match row["kind"].as_str() {
                    Some("read" | "edit") if row["path"].is_string() => items.push(row),
                    Some("search") => {
                        if let Some(paths) = row["paths"].as_array() {
                            matches = Some(
                                paths
                                    .iter()
                                    .filter_map(Value::as_str)
                                    .take(5)
                                    .map(str::to_owned)
                                    .collect::<Vec<_>>(),
                            );
                        }
                    }
                    _ => (),
                }
            }
            json!({"items":items,"matches":matches})
        }
        Command::Register { base, names } => {
            ensure!(!base.is_empty(), "name");
            let mut name = base.clone();
            let mut suffix = 2;
            while name == "home" || names.contains(&name) {
                name = format!("{base}-{suffix}");
                suffix += 1;
            }
            json!(name)
        }
        Command::Migrations { from, to, steps } => {
            let mut order = Vec::new();
            for n in from..to {
                let mut choices = steps.iter().enumerate().filter(|(_, s)| **s == [n, n + 1]);
                let (i, _) = choices
                    .next()
                    .ok_or_else(|| anyhow::anyhow!("missing-step"))?;
                ensure!(choices.next().is_none(), "duplicate-step");
                order.push(i);
            }
            json!(order)
        }
        Command::Restore { after, current } => {
            let changed = current
                .into_iter()
                .filter_map(|(path, hash)| {
                    (after.get(&path).and_then(Option::as_ref) != Some(&hash)).then_some(path)
                })
                .collect::<Vec<_>>();
            json!(changed)
        }
    };
    Ok(json!({"protocol":1,"result":result}))
}
