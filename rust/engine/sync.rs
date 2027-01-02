//! Only the host may select configured transports. Native publication is
//! append-only, and sync never installs a remote policy or extends its TTL.
use crate::approval::{Pin, publication};
use anyhow::{Result, ensure};
use chrono::{DateTime, SecondsFormat};
use serde::Deserialize;
use serde_json::{Value, json, value::RawValue};
use std::{
    collections::BTreeSet,
    fs,
    io::{ErrorKind, Write},
    path::PathBuf,
};
use tempfile::NamedTempFile;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Publication<'a> {
    protocol: u8,
    pin: Pin,
    #[serde(borrow)]
    bundle: &'a RawValue,
    dirs: Vec<PathBuf>,
}

pub fn publish(p: Publication) -> Result<Value> {
    ensure!(
        p.protocol == 1 && (1..=2).contains(&p.dirs.len()),
        "protocol"
    );
    let bytes = p.bundle.get().as_bytes();
    ensure!(bytes.len() <= 2 * 1024 * 1024, "bundle-size");
    let (namespace, head, version) = publication(p.bundle, &p.pin)?;
    for dir in &p.dirs {
        ensure!(
            dir.is_absolute()
                && dir.ends_with("releases")
                && dir.parent().is_some_and(|p| p.ends_with(&namespace)),
            "release-path"
        );
        for d in dir.ancestors().take(3) {
            ensure!(d.symlink_metadata()?.is_dir(), "unsafe-directory");
        }
    }
    for dir in p.dirs {
        // Canonical Windows paths retain the extended-length prefix when the
        // 64-character release ID pushes the destination past MAX_PATH.
        let dir = dir.canonicalize()?;
        let dest = dir.join(format!("{head}.json"));
        let mut tmp = NamedTempFile::new_in(dir)?;
        tmp.write_all(bytes)?;
        tmp.as_file().sync_all()?;
        if let Err(e) = tmp.persist_noclobber(&dest)
            && e.error.kind() != ErrorKind::AlreadyExists
            && dest.symlink_metadata().is_err()
        {
            return Err(e.error.into());
        }
        let meta = dest.symlink_metadata()?;
        if !meta.is_file() || meta.len() != bytes.len() as u64 || fs::read(dest)? != bytes {
            return Ok(json!({"protocol":1,"error":"publication-conflict"}));
        }
    }
    Ok(json!({"protocol":1,"published":head,"version":version}))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Release {
    head: String,
    version: u64,
    history: BTreeSet<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Input {
    protocol: u8,
    now: i64,
    max_age: i64,
    approved_at: Option<i64>,
    confirmed_at: Option<i64>,
    installed: Release,
    releases: Vec<Release>,
    issues: bool,
}

fn iso(ms: i64) -> Result<String> {
    Ok(DateTime::from_timestamp_millis(ms)
        .ok_or_else(|| anyhow::anyhow!("time"))?
        .to_rfc3339_opts(SecondsFormat::Millis, true))
}

pub fn sync(input: Input) -> Result<Value> {
    ensure!(
        input.protocol == 1 && (1..=86400).contains(&input.max_age) && input.releases.len() <= 1025,
        "protocol"
    );
    let current = &input.installed;
    ensure!(current.history.contains(&current.head), "installed");
    let (freshness, age_status) = if let Some(at) = input.confirmed_at.or(input.approved_at) {
        let until = at
            .checked_add(input.max_age * 1000)
            .ok_or_else(|| anyhow::anyhow!("age"))?;
        let valid = at <= input.now && input.now < until;
        (
            json!({"basis":if input.confirmed_at.is_some() {"operator"} else {"approval"},
            "confirmedAt":iso(at)?,"expiresAt":iso(until)?,"valid":valid}),
            if valid { "current" } else { "expired" },
        )
    } else {
        (json!({"basis":"unverified","valid":false}), "cached")
    };
    let mut ancestors = BTreeSet::new();
    for r in &input.releases {
        ensure!(r.history.contains(&r.head), "history");
        ancestors.extend(r.history.iter().filter(|h| **h != r.head));
    }
    let tips: Vec<_> = input
        .releases
        .iter()
        .filter(|r| !ancestors.contains(&r.head))
        .collect();
    let mut heads: Vec<_> = tips.iter().map(|r| &r.head).collect();
    heads.sort();
    let mut out = json!({"protocol":1,"freshness":freshness,"tips":heads});
    let status = match tips.as_slice() {
        [] if input.issues => "unavailable",
        [] => "unpublished",
        [tip] => {
            out["head"] = json!(tip.head);
            out["version"] = json!(tip.version);
            if tip.head != current.head && tip.history.contains(&current.head) {
                "pending"
            } else if !current.history.contains(&tip.head) {
                "diverged"
            } else if input.issues {
                "unavailable"
            } else if tip.head != current.head {
                "behind"
            } else {
                age_status
            }
        }
        _ => {
            out["heads"] = json!(heads);
            "diverged"
        }
    };
    out["status"] = json!(status);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn branches_and_freshness() {
        let run = |history: Vec<&str>, now: i64, at: Option<i64>, issues: bool| {
            let row = |s: &str| json!({"head":s.chars().last().unwrap(),"version":s.len(),"history":s.chars().collect::<Vec<_>>()});
            sync(serde_json::from_value(json!({"protocol":1,"now":now,"approvedAt":at,"maxAge":1,
                "installed":row("ab"),"releases":history.into_iter().map(row).collect::<Vec<_>>(),"issues":issues})).unwrap()).unwrap()
        };
        assert_eq!(
            run(vec!["ab", "ac"], 100, None, false)["heads"],
            json!(["b", "c"])
        );
        assert_eq!(run(vec!["a"], 100, None, false)["status"], "behind");
        assert_eq!(run(vec!["ab", "abc"], 100, None, true)["status"], "pending");
        assert_eq!(run(vec!["ab"], 100, None, false)["status"], "cached");
        assert_eq!(run(vec!["ab"], 100, Some(101), false)["status"], "expired");
        assert_eq!(run(vec!["ab"], 1099, Some(100), false)["status"], "current");
        assert_eq!(run(vec!["ab"], 1100, Some(100), false)["status"], "expired");
    }
}
