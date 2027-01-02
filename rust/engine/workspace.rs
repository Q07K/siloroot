use anyhow::{Result, bail, ensure};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    fs,
    io::{ErrorKind, Write},
    path::{Path, PathBuf},
};
use tempfile::NamedTempFile;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Input {
    protocol: u8,
    action: String,
    root: PathBuf,
    #[serde(default)]
    data: Value,
}

fn normalized(root: &Path, raw: &Value) -> Result<Value> {
    ensure!(raw.is_object(), "invalid-workspace");
    let wrapped = raw["layout"] == "wrapped";
    let control = root.join(".siloroot");
    let docs = if wrapped { control.as_path() } else { root };
    let mut dirs = json!({"log":"01-log","study":"02-study","ideas":"03-ideas","feedback":"04-feedback","profile":"05-profile"});
    if let Some(extra) = raw["dirs"].as_object() {
        dirs.as_object_mut().unwrap().extend(extra.clone());
    }
    let port = raw["port"]
        .as_i64()
        .or_else(|| raw["port"].as_str()?.trim().parse().ok())
        .filter(|&n| n != 0)
        .unwrap_or(4180);
    Ok(
        json!({"root":root,"docsRoot":docs,"layout":if wrapped {"wrapped"}else{"flat"},
        "port":port,"dirs":dirs,"stateDir":control.join("state"),
        "metrics":raw["metrics"]!=false,"schema":raw["schema"].as_i64().unwrap_or(if wrapped {2}else{1}),
        "plugin":raw["plugin"].as_str(),"hold":raw["hold"].as_i64(),
        "tracked":raw["tracked"]==true,"solo":raw["solo"]==true,
        "mode":if raw["mode"]=="home" {"home"} else {"project"}}),
    )
}

fn metadata(file: &Path) -> Result<Option<fs::Metadata>> {
    match file.symlink_metadata() {
        Ok(m) => Ok(Some(m)),
        Err(e) if matches!(e.kind(), ErrorKind::NotFound | ErrorKind::NotADirectory) => Ok(None),
        Err(e) => Err(e.into()),
    }
}

fn raw(root: &Path) -> Result<Option<Vec<u8>>> {
    let dir = root.join(".siloroot");
    let Some(m) = metadata(&dir)? else {
        return Ok(None);
    };
    ensure!(m.is_dir() && !m.is_symlink(), "unsafe-workspace");
    let file = dir.join("config.json");
    let Some(m) = metadata(&file)? else {
        return Ok(None);
    };
    ensure!(m.is_file() && !m.is_symlink(), "unsafe-workspace");
    Ok(Some(fs::read(file)?))
}

fn decode(bytes: &[u8]) -> Result<Value> {
    let data: Value = serde_json::from_slice(bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(bytes))?;
    ensure!(data.is_object(), "invalid-workspace");
    Ok(data)
}

pub fn load(root: &Path) -> Result<Option<Value>> {
    raw(root)?
        .map(|bytes| normalized(root, &decode(&bytes)?))
        .transpose()
}

// Report every level, including gaps. The host must check external approval pins
// before using the result, even for a directory with no local config file.
fn chain(start: &Path) -> Result<Value> {
    let mut levels = Vec::new();
    for root in start.ancestors() {
        if metadata(root)?.is_none() {
            continue;
        }
        let cfg = load(root)?;
        let boundary = cfg
            .as_ref()
            .is_some_and(|c| c["mode"] != "project" || c["schema"].as_i64().unwrap_or(0) < 3);
        let shared = cfg.is_none() && metadata(&root.join(".siloroot/shared"))?.is_some();
        levels.push(json!({"root":root,"config":cfg,"shared":shared}));
        if boundary || metadata(&root.join(".git"))?.is_some() {
            break;
        }
    }
    Ok(json!({"levels":levels}))
}

// Only patch the top level. Never silently replace malformed configuration.
fn write(root: &Path, data: &Value, patch: bool) -> Result<Value> {
    let fields = data
        .as_object()
        .ok_or_else(|| anyhow::anyhow!("invalid-data"))?;
    let dir = root.join(".siloroot");
    let file = dir.join("config.json");
    let before = raw(root)?;
    let mut body = match before.as_deref() {
        Some(bytes) => decode(bytes)?,
        None if !patch => json!({}),
        None => bail!("missing-config"),
    };
    if patch {
        let object = body.as_object_mut().unwrap();
        for (k, v) in fields {
            if v.is_null() {
                object.remove(k);
            } else {
                object.insert(k.clone(), v.clone());
            }
        }
    } else {
        body = json!({"version":1});
        for k in ["port", "layout", "dirs", "schema", "plugin", "mode"] {
            if let Some(v) = fields.get(k)
                && !v.is_null()
                && (k != "layout" || v == "wrapped")
            {
                body[k] = v.clone();
            }
        }
    }
    let cfg = normalized(root, &body)?;
    if before.is_none() {
        fs::create_dir_all(&dir)?;
    }
    ensure!(dir.symlink_metadata()?.is_dir(), "unsafe-directory");
    let mut tmp = NamedTempFile::new_in(&dir)?;
    serde_json::to_writer_pretty(&mut tmp, &body)?;
    tmp.write_all(b"\n")?;
    if before.is_some() {
        tmp.as_file()
            .set_permissions(file.symlink_metadata()?.permissions())?;
    }
    tmp.as_file().sync_all()?;
    ensure!(raw(root)? == before, "concurrent-config-change");
    if before.is_some() {
        tmp.persist(file)?;
    } else {
        tmp.persist_noclobber(file)?;
    }
    Ok(cfg)
}

pub fn run(req: Input) -> Result<Value> {
    ensure!(req.protocol == 1 && req.root.is_absolute(), "protocol");
    match req.action.as_str() {
        "chain" => chain(&req.root),
        "normalize" => normalized(&req.root, &req.data),
        "read" => Ok(load(&req.root)?.unwrap_or(Value::Null)),
        "write" | "patch" => write(&req.root, &req.data, req.action == "patch"),
        _ => bail!("workspace-action"),
    }
}
