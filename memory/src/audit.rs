//! Evaluate the final file set with the same checks as a single brief.
//! Callers supply explicit, project-relative paths. No shell or git execution.
use crate::{Args, db::*, model::project_path, query};
use anyhow::{Result, ensure};
use rusqlite::Connection;
use serde_json::{Value, json};
use std::collections::BTreeSet;

pub fn inspect(c: &Connection, a: &Args, path: &str) -> Result<(Value, Option<String>)> {
    ensure!(
        project_path(path) && !path.ends_with('/'),
        "expected project-relative file"
    );
    let mut file = Args {
        cmd: "brief".into(),
        root: a.root.clone(),
        ..Default::default()
    };
    file.opts.insert("path".into(), path.into());
    let (v, snapshot) = query::checked_view(c, &file)?;
    let stats = &v["verification"];
    let state = if stats["blocked"] == true {
        "blocked"
    } else if stats["mismatched"] != 0 {
        "mismatch"
    } else if stats["review"] != 0 || stats["held"] != 0 {
        "review"
    } else if stats["approved"] == 0 {
        "unscoped"
    } else if stats["unchecked"] != 0 {
        "unverified"
    } else {
        "matched"
    };
    Ok((
        json!({"path":path,"state":state,"policy_id":v["policy_id"],"decision_id":v["decision_id"],"blockers":v["blockers"],"verification":stats,"document_link":v["document_link"]}),
        snapshot.revision().map(str::to_owned),
    ))
}

pub fn command(a: &Args) -> Result<Value> {
    ensure!(
        a.opts
            .keys()
            .all(|k| matches!(k.as_str(), "action" | "root" | "path" | "json" | "schema"))
            && matches!(a.get("action"), "" | "enforce"),
        "audit is for current shared files only"
    );
    let names: Vec<String> = if a.has("path") {
        vec![a.get("path").into()]
    } else {
        serde_json::from_value(input()?)?
    };
    ensure!(
        !names.is_empty() && names.len() <= 512,
        "provide 1 to 512 relative files"
    );
    let mut counts =
        json!({"blocked":0,"mismatch":0,"review":0,"unverified":0,"unscoped":0,"matched":0});
    let mut files = vec![];
    let c = open(a, false)?;
    let tx = c.unchecked_transaction()?;
    for path in names.into_iter().collect::<BTreeSet<_>>() {
        let (row, _) = inspect(&tx, a, &path)?;
        let n = &mut counts[row["state"].as_str().unwrap()];
        *n = json!(n.as_u64().unwrap() + 1);
        files.push(row);
    }
    tx.commit()?;
    let complete = counts["matched"] == files.len();
    Ok(
        json!({"files":files,"counts":counts,"complete":complete,"deployment":"unknown","enforced":a.has("action"),"coverage":if counts["unscoped"]==0{"all_scoped"}else{"includes_unscoped"},"unscoped_means":"no applicable rule","strict_requires":"all_files_matched"}),
    )
}
