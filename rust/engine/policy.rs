use anyhow::{Result, ensure};
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Team {
    protocol: u8,
    today: String,
    areas: BTreeSet<String>,
    rules: Vec<TeamRule>,
}

#[derive(Deserialize)]
struct TeamRule {
    id: String,
    area: String,
    mode: String,
    text: String,
    until: Option<String>,
}

// Return indices into the signed release so the host keeps its original
// property order when computing the rule fingerprint.
pub fn resolve(team: Team) -> Result<Value> {
    ensure!(team.protocol == 1, "protocol");
    let mut positions = BTreeMap::new();
    let mut selected = Vec::new();
    let mut unresolved = Vec::new();
    for (i, r) in team.rules.iter().enumerate().filter(|(_, r)| r.area == "*") {
        positions.insert(&r.id, selected.len());
        selected.push(i);
    }
    for (i, r) in team.rules.iter().enumerate() {
        if !team.areas.contains(&r.area)
            || (r.mode == "exception" && r.until.as_ref().is_none_or(|end| end < &team.today))
        {
            continue;
        }
        if let Some(&slot) = positions.get(&r.id) {
            let parent = &team.rules[selected[slot]];
            if parent.mode == "default" && r.mode == "exception" {
                selected[slot] = i;
            } else if parent.text != r.text {
                unresolved.push(json!({"policy_id":r.id,"reason":"team-policy-conflict","areas":[parent.area,r.area]}));
            }
        } else {
            positions.insert(&r.id, selected.len());
            selected.push(i);
        }
    }
    Ok(json!({"protocol":1,"selected":selected,"unresolved":unresolved}))
}

#[derive(Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Baseline {
    rules: BTreeMap<String, String>,
    config: Option<String>,
}

#[derive(Deserialize)]
struct Rule {
    path: String,
    hash: String,
}

#[derive(Deserialize)]
pub struct Check {
    rule: String,
    pub passed: bool,
}

#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Scope {
    required: Vec<Rule>,
    authority: Option<Baseline>,
    current: Option<Baseline>,
    team: BTreeMap<String, String>,
    incomplete: bool,
}

pub struct Judgment<'a> {
    pub mismatch: bool,
    pub rows: Vec<Value>,
    pub approved: BTreeMap<&'a str, &'a str>,
}

impl Scope {
    // Path selection and document safety belong to the host. Never infer
    // approval from a check, a reference, or an inherited document name.
    pub fn judge(&self, checks: &[Check]) -> Result<Judgment<'_>> {
        let mut mismatch = self.authority.is_some() && self.authority != self.current;
        let mut counts = BTreeMap::new();
        for check in checks {
            let (total, failed) = counts.entry(&check.rule).or_insert((0usize, 0usize));
            *total += 1;
            *failed += usize::from(!check.passed);
        }
        let mut rows = Vec::new();
        let mut approved = BTreeMap::new();
        for rule in &self.required {
            let path = rule
                .path
                .strip_prefix("@workspace/")
                .and_then(|s| s.split_once('/'))
                .map_or(rule.path.as_str(), |(_, p)| p);
            let kind = match path.split('/').take(2).collect::<Vec<_>>().as_slice() {
                ["@team", _] => "policy",
                ["shared", "conventions"] => "convention",
                ["shared", "decisions"] => "decision",
                ["shared", "design"] => "design",
                _ => anyhow::bail!("rule-scope"),
            };
            let expected = if kind == "policy" || rule.path.starts_with("@workspace/") {
                self.team.get(&rule.path)
            } else {
                self.authority
                    .as_ref()
                    .and_then(|a| a.rules.get(&rule.path))
            };
            let (checked, failed) = counts.get(&rule.path).copied().unwrap_or_default();
            let state = if failed > 0 {
                "mismatch"
            } else if checked > 0 {
                "checked-target-only"
            } else {
                "unverified"
            };
            if self.authority.is_some()
                && !rule.path.starts_with("@workspace/")
                && expected != Some(&rule.hash)
            {
                mismatch = true;
            }
            if self.authority.is_some() && expected == Some(&rule.hash) {
                approved.insert(rule.path.as_str(), rule.hash.as_str());
            }
            rows.push(
                json!({"kind":kind,"implementation":state,"checked":checked,"failed":failed}),
            );
        }
        if self.incomplete || mismatch {
            approved.clear();
        }
        for (row, rule) in rows.iter_mut().zip(&self.required) {
            row["approval"] = json!(if approved.contains_key(rule.path.as_str()) {
                "verified"
            } else {
                "unverified"
            });
        }
        Ok(Judgment {
            mismatch,
            rows,
            approved,
        })
    }
}
