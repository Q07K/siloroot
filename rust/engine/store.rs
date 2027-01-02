use crate::memory::{self, Entry, Event};
use anyhow::{Result, bail, ensure};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{ErrorKind, Write},
    path::{Path, PathBuf},
};
use tempfile::NamedTempFile;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Archive {
    protocol: u8,
    scope: String,
    target: String,
    entries: Vec<Entry>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Input {
    protocol: u8,
    root: PathBuf,
    pub(crate) target: String,
    event: Option<Event>,
    archive: Option<Archive>,
    claim: Option<String>,
    as_of: Option<DateTime<Utc>>,
}

fn hash(data: impl AsRef<[u8]>) -> String {
    format!("{:x}", Sha256::digest(data))
}
fn identity(e: &Event) -> Result<String> {
    Ok(hash(serde_json::to_vec(e)?))
}

fn directory(root: &Path, target: &str, write: bool) -> Result<Option<PathBuf>> {
    let mut dir = root.canonicalize()?;
    for part in [".siloroot", "state", "memory-v1", &hash(target)] {
        dir.push(part);
        if write && part != ".siloroot" {
            match fs::create_dir(&dir) {
                Ok(()) => (),
                Err(e) if e.kind() == ErrorKind::AlreadyExists => (),
                Err(e) => return Err(e.into()),
            }
        }
        match dir.symlink_metadata() {
            Ok(m) => ensure!(m.is_dir() && !m.is_symlink(), "unsafe-directory"),
            Err(e) if !write && part != ".siloroot" && e.kind() == ErrorKind::NotFound => {
                return Ok(None);
            }
            Err(e) => return Err(e.into()),
        }
        if part == ".siloroot" {
            let cfg =
                crate::workspace::load(root)?.ok_or_else(|| anyhow::anyhow!("missing-config"))?;
            ensure!(
                cfg["mode"] == "project" && matches!(cfg["schema"].as_u64(), Some(3 | 4)),
                "project"
            );
        }
    }
    Ok(Some(dir))
}

fn validate(row: &Entry, target: &str) -> Result<()> {
    row.event.validate(target)?;
    ensure!(
        row.id == identity(&row.event)?
            && row.event.occurred_at <= row.recorded_at
            && row.recorded_at <= Utc::now(),
        "invalid-entry"
    );
    Ok(())
}

fn read(file: &Path, target: &str) -> Result<Entry> {
    let attr = file.symlink_metadata()?;
    ensure!(attr.is_file() && attr.len() <= 128 * 1024, "unsafe-file");
    let row: Entry = serde_json::from_slice(&fs::read(file)?)?;
    validate(&row, target)?;
    ensure!(
        file.file_stem().and_then(|s| s.to_str()) == Some(row.id.as_str()),
        "invalid-id"
    );
    Ok(row)
}

fn persist(dir: &Path, row: &Entry) -> Result<bool> {
    let dest = dir.join(format!("{}.json", row.id));
    let mut tmp = NamedTempFile::new_in(dir)?;
    tmp.write_all(&serde_json::to_vec(row)?)?;
    tmp.as_file().sync_all()?;
    match tmp.persist_noclobber(&dest) {
        Ok(_) => Ok(true),
        Err(e) if e.error.kind() == ErrorKind::AlreadyExists => {
            read(&dest, &row.event.target)?;
            Ok(false)
        }
        Err(e) => Err(e.error.into()),
    }
}

fn load_entries(root: &Path, target: &str) -> Result<Vec<Entry>> {
    let mut entries = vec![];
    if let Some(dir) = directory(root, target, false)? {
        for item in fs::read_dir(dir)? {
            let path = item?.path();
            if path.extension().is_some_and(|ext| ext == "json") {
                entries.push(read(&path, target)?)
            }
        }
    }
    entries.sort_by(|a, b| (a.recorded_at, &a.id).cmp(&(b.recorded_at, &b.id)));
    Ok(entries)
}

pub fn run(command: &str, input: Input) -> Result<Value> {
    let Input {
        protocol,
        root,
        target,
        event,
        archive,
        claim,
        as_of,
    } = input;
    ensure!(
        protocol == 1 && !target.trim().is_empty() && target.len() <= 1024,
        "protocol"
    );
    ensure!(
        (command == "record") == event.is_some()
            && (command == "reference") == claim.is_some()
            && (command == "restore") == archive.is_some()
            && (command == "recall" || as_of.is_none()),
        "arguments"
    );
    match command {
        "reference" => {
            let id = claim.unwrap();
            ensure!(!id.trim().is_empty() && id.len() <= 512, "claim");
            let mut rows = load_entries(&root, &target)?;
            rows.retain(|r| r.event.matches_claim(&id));
            memory::reference(&rows)
        }
        "record" => {
            let e = event.unwrap();
            let row = Entry {
                id: identity(&e)?,
                recorded_at: Utc::now(),
                event: e,
            };
            validate(&row, &target)?;
            if !row.event.replaces.is_empty() {
                let existing = load_entries(&root, &target)?;
                memory::ordered(existing.iter().chain([&row]))?;
            }
            let dir = directory(&root, &target, true)?.unwrap();
            let created = persist(&dir, &row)?;
            Ok(json!({"scope":"local","id":row.id,"created":created}))
        }
        "restore" => {
            let data = archive.unwrap();
            ensure!(
                data.protocol == 1 && data.scope == "local" && data.target == target,
                "archive"
            );
            for row in &data.entries {
                validate(row, &target)?
            }
            let existing = load_entries(&root, &target)?;
            let order = memory::ordered(existing.iter().chain(&data.entries))?;
            let known: std::collections::BTreeSet<_> = existing.iter().map(|r| &r.id).collect();
            let dir = directory(&root, &target, true)?.unwrap();
            let mut added = 0;
            for (row, _) in order {
                if !known.contains(&row.id) && persist(&dir, row)? {
                    added += 1
                }
            }
            Ok(json!({"scope":"local","added":added,"total":data.entries.len()}))
        }
        "recall" | "export" => {
            let entries = load_entries(&root, &target)?;
            if command == "export" {
                memory::ordered(&entries)?;
                Ok(json!({"protocol":1,"scope":"local","target":target,"entries":entries}))
            } else {
                memory::recall(&entries, as_of.unwrap_or_else(Utc::now))
            }
        }
        _ => bail!("arguments"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::thread;

    #[test]
    fn concurrent_duplicate_record_is_visible_once() -> Result<()> {
        let root = tempfile::tempdir()?;
        let config = root.path().join(".siloroot");
        fs::create_dir(&config)?;
        fs::write(
            config.join("config.json"),
            br#"{"mode":"project","schema":4}"#,
        )?;
        let mut request = json!({"protocol":1,"root":root.path(),"target":"ui/view.rs"});
        let mut recorded = request.clone();
        recorded["event"] = json!({"target":"ui/view.rs","actor":"ai","source":"discussion",
            "claim":"render","version":1,"kind":"proposal","text":"500","occurredAt":"2025-01-01T00:00:00Z"});
        let tasks: Vec<_> = (0..4)
            .map(|_| {
                let data = recorded.clone();
                thread::spawn(move || run("record", serde_json::from_value(data).unwrap()))
            })
            .collect();
        let mut created = 0;
        for t in tasks {
            if t.join().unwrap()?["created"] == true {
                created += 1
            }
        }
        assert_eq!(created, 1);
        let archive = run("export", serde_json::from_value(request.clone())?)?;
        assert_eq!(archive["entries"].as_array().unwrap().len(), 1);
        request["archive"] = archive;
        request["archive"]["entries"][0]["event"]["version"] = json!(2);
        assert!(run("restore", serde_json::from_value(request)?).is_err());
        Ok(())
    }
}
