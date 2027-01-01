use anyhow::{Result, ensure};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
pub fn hash(bytes: impl AsRef<[u8]>) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
pub fn now() -> String {
    Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Nanos, true)
}
pub fn time(s: &str) -> Result<String> {
    Ok(DateTime::parse_from_rfc3339(s)?
        .to_utc()
        .to_rfc3339_opts(chrono::SecondsFormat::Nanos, true))
}
// Project paths and event IDs have different grammars.
pub fn project_path(s: &str) -> bool {
    let s = s.strip_suffix('/').unwrap_or(s);
    !s.is_empty()
        && s.len() <= 4096
        && s.split('/').all(|part| {
            !part.is_empty()
                && part.trim() == part
                && !part.ends_with('.')
                && part
                    .chars()
                    .all(|ch| ch.is_alphanumeric() || "._-@ +()[]{}$#,".contains(ch))
        })
}
pub fn safe(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 256
        && s.chars()
            .all(|c| c.is_alphanumeric() || "._-@/".contains(c))
        && !s.split('/').any(|x| x == ".." || x == "." || x.is_empty())
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Edge {
    pub relation: String,
    pub to: String,
}
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(default, deny_unknown_fields)]
pub struct Event {
    pub id: String,
    pub kind: String,
    pub target: String,
    pub claim: String,
    pub value: String,
    pub unit: String,
    pub category: String,
    pub path: String,
    pub evidence: String,
    pub source: String,
    pub revision: String,
    pub subject: String,
    pub replaces: String,
    pub effective: String,
    pub occurred: String,
    pub conditions: Vec<String>,
    pub links: Vec<Edge>,
    pub owner: String,
    pub next: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub legacy_status: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub work_state: String,
}
impl Event {
    /// An explicitly tagged team lesson is advisory even after review.
    /// Older knowledge policies without signals keep their original semantics.
    pub fn advisory(&self) -> bool {
        !self.work_state.is_empty()
            || matches!(self.category.as_str(), "experience" | "knowledge")
                && self.links.iter().any(|l| l.relation == "signal")
    }
    pub fn validate(&self) -> Result<()> {
        if !self.work_state.is_empty() {
            ensure!(
                self.category == "task"
                    && matches!(self.kind.as_str(), "proposal" | "adopt" | "withdraw")
                    && matches!(self.work_state.as_str(), "handoff" | "open" | "resolved")
                    && !self.owner.trim().is_empty()
                    && self.owner.chars().count() <= 96
                    && (self.work_state == "resolved" || !self.next.trim().is_empty())
                    && self.next.chars().count() <= 512
                    && !self.next.chars().any(char::is_control)
                    && !self.owner.chars().any(char::is_control)
                    && self
                        .links
                        .iter()
                        .all(|l| matches!(l.relation.as_str(), "signal" | "related" | "alias")),
                "team work needs a task, owner, state and a next check"
            );
            ensure!(
                self.kind != "adopt" || self.work_state != "resolved" || !self.replaces.is_empty(),
                "resolution requires an open team task"
            );
        }
        if self.claim == "signal.alias" && self.advisory() {
            ensure!(
                self.category == "knowledge"
                    && self.path.is_empty()
                    && self.conditions.is_empty()
                    && self.links.len() == 1
                    && self.value.chars().count() <= 80
                    && self.value.chars().filter(|c| c.is_alphanumeric()).count() >= 2,
                "a vocabulary entry requires one signal and a short project phrase"
            );
        }
        ensure!(
            safe(&self.id) && safe(&self.target) && safe(&self.claim),
            "invalid identity"
        );
        ensure!(
            self.path.is_empty() || project_path(&self.path),
            "invalid path"
        );
        ensure!(
            self.value.len() <= 8192
                && self.evidence.len() <= 8192
                && !self.value.trim().is_empty()
                && !self.evidence.trim().is_empty(),
            "missing statement or evidence"
        );
        ensure!(
            self.links.len() <= 256
                && self.links.iter().all(|e| safe(&e.to)
                    && matches!(
                        e.relation.as_str(),
                        "alias"
                            | "signal"
                            | "mitigates"
                            | "context"
                            | "depends"
                            | "governs"
                            | "exception"
                            | "related"
                            | "supports"
                            | "refutes"
                            | "alternative"
                            | "implements"
                            | "affects"
                            | "verifies"
                            | "explains"
                            | "supersedes"
                    )),
            "invalid relation"
        );
        ensure!(
            self.links
                .iter()
                .filter(|l| matches!(l.relation.as_str(), "signal" | "mitigates"))
                .all(|l| l.to.len() <= 64 && !l.to.contains(['/', '@'])),
            "invalid signal"
        );
        ensure!(self.conditions.iter().all(|c| safe(c)), "invalid condition");
        for date in [&self.occurred, &self.effective] {
            if !date.is_empty() {
                time(date)?;
            }
        }
        ensure!(
            self.category.is_empty()
                || matches!(
                    self.category.as_str(),
                    "policy"
                        | "convention"
                        | "design"
                        | "knowledge"
                        | "requirement"
                        | "roadmap"
                        | "task"
                        | "experience"
                        | "decision"
                        | "exception"
                        | "evidence"
                        | "log"
                        | "issue"
                        | "plan"
                ),
            "unknown category"
        );
        Ok(())
    }
}
#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct Fact {
    pub event: Event,
    pub actor: String,
    pub recorded: String,
    pub effective: String,
    pub scope: String,
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn contract() {
        assert!(!safe("../b"));
        assert!(safe("결제/재시도"));
        assert!(serde_json::from_str::<Event>(r#"{"actor":"human"}"#).is_err());
        assert_eq!(
            time("2027-01-01T09:00:00+09:00").unwrap(),
            "2027-01-01T00:00:00.000000000Z"
        );
    }
}
