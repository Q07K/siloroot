//! The unit of omission is a whole rule family, never a substring.
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
const LIMIT: usize = 1800;

pub fn rules(v: &Value) -> Vec<String> {
    let mut lines = BTreeMap::new();
    let mut neighbors: BTreeMap<&str, BTreeSet<&str>> = BTreeMap::new();
    let mut order = vec![];
    let direct = v["decisions"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|d| (&d["decision"]["event"], Some(d)));
    let related = v["related_decisions"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|f| (&f["event"], None));
    for (e, state) in direct.chain(related) {
        let id = e["id"].as_str().unwrap();
        let mut line = format!(
            "{} {} · {} = {} {} · {} {}",
            if state.is_some() {
                "채택"
            } else {
                "관련 채택(적용 범위 확인 필요)"
            },
            id,
            e["claim"],
            e["value"],
            e["unit"].as_str().unwrap_or(""),
            e["target"],
            e["path"]
        );
        if let Some(d) = state {
            line.push_str(&format!(" · 구현 {}", d["implementation"]));
            if let Some(x) = d["check"]
                .get("actual")
                .filter(|x| x.is_boolean() || x.is_number())
            {
                line.push_str(&format!(" · 현재 값 {x}"));
            }
            if v.get("checkpoint").is_some() {
                line.push_str(&format!(" · 이유 {}", e["evidence"]));
            }
        }
        if let Some(owner) = e["owner"].as_str().filter(|x| !x.is_empty()) {
            line.push_str(&format!(" · 담당 {owner}"));
        }
        if e["conditions"].as_array().is_some_and(|a| !a.is_empty()) {
            line.push_str(&format!(" · 조건 {}", e["conditions"]));
        }
        for edge in e["links"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|l| l["relation"] == "exception")
        {
            let base = edge["to"].as_str().unwrap();
            line.push_str(&format!(" · 예외 → {base}"));
            neighbors.entry(base).or_default().insert(id);
            neighbors.entry(id).or_default().insert(base);
        }
        order.push(id);
        lines.insert(id, line);
    }
    let mut blocks = vec![];
    for id in order {
        let mut stack = vec![id];
        let mut group = vec![];
        while let Some(next) = stack.pop() {
            if let Some(line) = lines.remove(next) {
                group.push(line);
                if let Some(edges) = neighbors.get(next) {
                    stack.extend(edges);
                }
            }
        }
        if !group.is_empty() {
            blocks.push(group.join("\n"));
        }
    }
    blocks
}

// Return exactly which blocks were rendered. Callers may suppress repeat
// suggestions only for those blocks, never because a query selected them.
pub fn render(notes: &[String]) -> (String, BTreeSet<usize>) {
    let total =
        notes.iter().map(|s| s.chars().count()).sum::<usize>() + notes.len().saturating_sub(1);
    let budget = if total <= LIMIT { LIMIT } else { LIMIT - 110 };
    let mut used = 0;
    let mut shown = BTreeSet::new();
    let mut output = vec![];
    for (i, note) in notes.iter().enumerate() {
        let size = note.chars().count() + usize::from(!output.is_empty());
        if used + size <= budget {
            output.push(note.as_str());
            shown.insert(i);
            used += size;
        }
    }
    let mut text = output.join("\n");
    if shown.len() != notes.len() {
        text.push_str(&format!("\n{}개 묶음 생략 · 작업 전 전체 조회 필요. recall --query <요청>, brief --path <파일>, 인계는 resume --target <업무>",notes.len()-shown.len()));
    }
    (text, shown)
}
