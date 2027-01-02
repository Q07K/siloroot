use anyhow::{Result, ensure};
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet, VecDeque};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Node {
    path: String,
    kind: String,
    related: Vec<String>,
    depends: Vec<String>,
    governed: Vec<String>,
    #[serde(default)]
    seed: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Graph {
    hops: usize,
    nodes: Vec<Node>,
    partial: bool,
}

fn valid(node: &Node) -> bool {
    let folder = match node.kind.as_str() {
        "requirement" => "requirements",
        "plan" => "plans",
        "design" => "design",
        "issue" => "issues",
        "decision" => "decisions",
        "convention" => "conventions",
        _ => return false,
    };
    node.path.starts_with(&format!("shared/{folder}/"))
        && node.path.len() <= 512
        && !node.path.contains(['\\', ':'])
        && !node
            .path
            .split('/')
            .any(|part| part.is_empty() || part.starts_with(['.', '_']))
}

// This graph contains only visible endpoints. Traversing it never modifies the
// applicable rule set. Incoming declared dependencies merit review; an ordinary
// related link in either direction is just a reference.
pub fn trace(graph: &Graph, decisions: &BTreeSet<&String>) -> Result<Value> {
    ensure!(
        (1..=4).contains(&graph.hops) && graph.nodes.len() <= 1024,
        "budget"
    );
    let mut index = BTreeMap::new();
    for node in &graph.nodes {
        ensure!(
            valid(node) && index.insert(&node.path, node).is_none(),
            "node"
        );
    }
    let mut edges = BTreeMap::new();
    let mut queue = VecDeque::new();
    let mut seen = BTreeSet::new();
    let mut stops = BTreeSet::new();
    if graph.partial {
        stops.insert("source-limit");
    }
    for (&path, node) in &index {
        if node.seed || decisions.contains(path) {
            if queue.len() < 12 {
                queue.push_back((path, 0, true));
                seen.insert(path);
            } else {
                stops.insert("seed-limit");
            }
        }
        let links = node
            .governed
            .iter()
            .map(|p| (0, p))
            .chain(node.depends.iter().map(|p| (1, p)))
            .chain(node.related.iter().map(|p| (2, p)));
        for (i, (kind, other)) in links
            .filter(|(_, p)| index.contains_key(p) && *p != path)
            .enumerate()
        {
            if i >= 64 {
                stops.insert("link-limit");
                break;
            }
            edges
                .entry(path)
                .or_insert_with(BTreeSet::new)
                .insert((kind, false, other));
            edges
                .entry(other)
                .or_insert_with(BTreeSet::new)
                .insert((kind, true, path));
        }
    }
    let seeds = seen.clone();
    let mut rows = vec![];
    let mut checked = 0;
    let mut bytes = 0;
    // Process declared downstream dependencies before any ordinary relation,
    // even when a shortcut to the same endpoint exists.
    let mut references = VecDeque::new();
    'walk: while let Some((from, depth, dependency)) =
        queue.pop_front().or_else(|| references.pop_front())
    {
        let Some(links) = edges.get(from) else {
            continue;
        };
        if dependency {
            references.push_back((from, depth, false));
        }
        for &(kind, reverse, to) in links {
            if dependency && !(reverse && kind < 2) {
                continue;
            }
            if kind == 2 && index[from].kind == "convention" {
                continue;
            }
            if checked >= 256 {
                stops.insert("edge-limit");
                break 'walk;
            }
            checked += 1;
            if seen.contains(to) {
                continue;
            }
            if depth == graph.hops {
                stops.insert("hop-limit");
                continue;
            }
            let impact = dependency;
            let row = json!({"from":from,"path":to,"type":index[to].kind,"hop":depth+1,
                "relation":(["governed-by","depends","related"][kind]),
                "direction":if reverse {"incoming"} else {"outgoing"},
                "reason":if impact {"check-dependent"}else{"reference"}});
            bytes += row.to_string().len();
            if rows.len() >= 16 || bytes > 4096 {
                stops.insert("response-limit");
                break 'walk;
            }
            seen.insert(to);
            rows.push(row);
            if impact {
                queue.push_back((to, depth + 1, true));
            } else {
                references.push_back((to, depth + 1, false));
            }
        }
    }
    Ok(
        json!({"seeds":seeds,"paths":rows,"visited":seen.len(),"checkedEdges":checked,"maxHops":graph.hops,
        "stops":stops,"authority":"none"}),
    )
}
