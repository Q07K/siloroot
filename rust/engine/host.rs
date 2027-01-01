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
    Viewer {
        body: Value,
    },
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
        Command::Viewer { body } => viewer_options(body),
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

// The HTTP bridge supplies a JSON body, never a root or a CLI argument list.
// Shared-only is the default even if the client omits the checkbox.
fn viewer_options(mut body: Value) -> Value {
    let Some(data) = body.as_object_mut() else {
        return Value::Null;
    };
    if data
        .keys()
        .any(|k| !matches!(k.as_str(), "target" | "feature" | "memory" | "query"))
        || !data
            .get("target")
            .and_then(Value::as_str)
            .is_some_and(|p| !p.is_empty() && p.encode_utf16().count() <= 1024)
        || data.get("feature").is_some_and(|v| !v.is_string())
        || data
            .get("query")
            .is_some_and(|v| !v.as_str().is_some_and(|q| q.encode_utf16().count() <= 2000))
        || data.get("memory").is_some_and(|v| !v.is_boolean())
    {
        return Value::Null;
    }
    let personal = data.get("memory") == Some(&Value::Bool(true));
    data.insert("sharedOnly".into(), json!(!personal));
    data.insert("hops".into(), json!(2));
    body
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn viewer_scope_is_chosen_by_the_engine() {
        assert_eq!(viewer_options(json!({"target":"a.rs"}))["sharedOnly"], true);
        assert_eq!(
            viewer_options(json!({"target":"a.rs","memory":true}))["sharedOnly"],
            false
        );
        for body in [
            json!({"target":"a.rs","memory":1}),
            json!({"target":"a.rs","sharedOnly":false}),
            json!({"target":"a.rs","from-project":"other"}),
        ] {
            assert!(viewer_options(body).is_null());
        }
    }
}
