//! Derive references to original lines, never signed decisions or observed events.
//! No free text is persisted. Authorization is recomputed by policy::judge.
use anyhow::{Result, ensure};
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::BTreeSet;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Input {
    protocol: u8,
    scope: String,
    documents: Vec<Document>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Document {
    path: String,
    kind: String,
    status: Option<String>,
    date: Option<String>,
    hash: String,
    text: String,
    edges: Vec<Edge>,
    invalid: bool,
}
#[derive(Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
struct Edge {
    relation: String,
    target: String,
    line: Option<usize>,
}

fn section(name: &str) -> Option<&'static str> {
    match name.split(" (").next()?.trim().trim_end_matches('#').trim() {
        "결정" | "결정 사항" | "결정 내용" | "정한 것" | "규칙" | "Decision" | "Rules" => {
            Some("statement")
        }
        "예외" | "예외사항" | "예외 사항" | "예외 조건" | "Exceptions" | "Exception" => {
            Some("exception")
        }
        "적용 조건" | "제약" | "제약 조건" | "전제 조건" => Some("condition"),
        "근거" | "이유" | "선택 이유" | "결정 이유" | "검증 결과" | "확인한 결과" | "Rationale" => {
            Some("evidence")
        }
        "대안" | "검토한 대안" | "기각한 대안" | "Alternatives" => Some("alternative"),
        "요구사항" | "완료 조건" | "성공 기준" | "수용 기준" => Some("requirement"),
        "남은 일" | "다음 작업" | "할 일" => Some("task"),
        _ => None,
    }
}
fn lines(doc: &Document) -> (Vec<Value>, bool) {
    let mut out = vec![];
    let mut invalid = doc.invalid;
    let mut marker = None;
    let mut section_kind = None;
    let mut fence = None;
    let mut comment = false;
    let mut meta = doc.text.starts_with("---\n");
    for (i, line) in doc.text.lines().enumerate() {
        let t = line.trim();
        if meta {
            if i > 0 && t == "---" {
                meta = false;
            }
            continue;
        }
        if let Some(raw) = marker.take() {
            if let Some(declaration) = crate::brief::declared_claim(raw, line) {
                out.push(json!({"kind":"claim","line":i+1,"declaration":declaration}));
                continue;
            }
            invalid = true;
        }
        if let Some((c, n)) = fence {
            if t.len() >= n && t.chars().all(|s| s == c) {
                fence = None;
            }
            continue;
        }
        if comment {
            comment = !t.contains("-->");
            continue;
        }
        if t.starts_with("~~~") || t.starts_with("\u{60}\u{60}\u{60}") {
            let c = t.chars().next().unwrap();
            fence = Some((c, t.chars().take_while(|ch| *ch == c).count()));
            continue;
        }
        if doc.kind == "decision" && line.starts_with("<!-- siloroot:claim") {
            marker = Some(t);
            continue;
        }
        if t.contains("<!--") {
            comment = !t.contains("-->");
            continue;
        }
        if t.is_empty() || line.starts_with("    ") || line.starts_with('\t') {
            continue;
        }
        if t.starts_with('#') {
            section_kind = section(t.trim_start_matches('#'));
            continue;
        }
        let bullet = t.starts_with("- ") || t.starts_with("* ") || t.starts_with("+ ");
        let kind = match (doc.kind.as_str(), section_kind) {
            ("log", _) if bullet => Some("event-reference"),
            ("plan", _) if t.starts_with("- [") => Some("task"),
            ("decision" | "convention" | "design" | "requirement" | "plan" | "issue", kind) => kind,
            _ => None,
        };
        if let Some(kind) = kind {
            out.push(json!({"kind":kind,"line":i+1}));
        }
    }
    (
        out,
        invalid || meta || marker.is_some() || fence.is_some() || comment,
    )
}

pub fn project(input: Input) -> Result<Value> {
    ensure!(
        input.protocol == 1 && matches!(input.scope.as_str(), "shared" | "private"),
        "scope"
    );
    let mut seen = BTreeSet::new();
    let mut nodes = Vec::new();
    for d in input.documents {
        ensure!(
            d.path.starts_with(&(input.scope.clone() + "/"))
                && !d.path.contains(['\\', ':'])
                && d.path
                    .split('/')
                    .all(|p| !p.is_empty() && !p.starts_with('.'))
                && seen.insert(d.path.clone())
                && d.hash.len() == 64
                && d.hash.bytes().all(|c| c.is_ascii_hexdigit()),
            "invalid-document"
        );
        for e in &d.edges {
            ensure!(
                matches!(
                    e.relation.as_str(),
                    "related"
                        | "depends"
                        | "governed-by"
                        | "supersedes"
                        | "references"
                        | "mentions-code"
                        | "applies-to"
                ) && !e.target.contains(['\\', ':'])
                    && !e.target.split('/').any(|p| p.starts_with('.'))
                    && (input.scope == "private" || !e.target.starts_with("private/")),
                "edge"
            );
        }
        let (statements, invalid) = lines(&d);
        nodes.push(
            json!({"path":d.path,"kind":d.kind,"status":d.status,"created":d.date,"hash":d.hash,
            "relations":d.edges,"statements":statements,"review":invalid}),
        );
    }
    Ok(json!({"protocol":1,"scope":input.scope,"nodes":nodes}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn source_locations_have_no_implicit_authority() {
        let doc=Document{path:"shared/decisions/a.md".into(),kind:"decision".into(),status:Some("확정".into()),date:None,
            hash:"a".repeat(64),text:"## 결정\n- A\n~~~\n- hidden\n~~~\n### 예외 사항\n- B\n<!-- siloroot:claim {\"id\":\"rows\",\"version\":1,\"state\":\"adopted\"} -->\n- C\n".into(),edges:vec![],invalid:false};
        let (items, invalid) = lines(&doc);
        assert!(!invalid);
        assert_eq!(items.len(), 3);
        assert_eq!(items[1], json!({"kind":"exception","line":7}));
        assert_eq!(items[2]["declaration"]["id"], "rows");
        assert!(
            items
                .iter()
                .all(|v| v.get("text").is_none() && v.get("approval").is_none())
        );
    }
}
