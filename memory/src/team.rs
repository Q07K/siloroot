use crate::{Args, db::*, model::*};
use anyhow::{Result, ensure};
use ring::{
    rand::SystemRandom,
    signature::{ED25519, Ed25519KeyPair, KeyPair, UnparsedPublicKey},
};
use rusqlite::{Connection, TransactionBehavior};
use serde_json::{Value, json};
use std::{fs, io::Write, path::Path};
pub fn hex(s: &[u8]) -> String {
    s.iter().map(|b| format!("{b:02x}")).collect()
}
fn bytes(s: &str) -> Result<Vec<u8>> {
    ensure!(s.is_ascii() && s.len() % 2 == 0, "bad bytes");
    (0..s.len())
        .step_by(2)
        .map(|i| Ok(u8::from_str_radix(&s[i..i + 2], 16)?))
        .collect()
}
fn load(a: &Args) -> Result<Ed25519KeyPair> {
    let p = Path::new(a.get("key"));
    regular(p)?;
    ensure!(
        !p.canonicalize()?.starts_with(&a.root),
        "keep key outside project"
    );
    Ed25519KeyPair::from_pkcs8(&fs::read(p)?).map_err(|_| anyhow::anyhow!("invalid signer"))
}
fn sign(a: &Args, c: &Connection, data: Value) -> Result<Value> {
    let key = load(a)?;
    let signer = hex(key.public_key().as_ref());
    ensure!(signer == setting(c, "owner")?, "untrusted signer");
    let payload =
        json!({"domain":"siloroot/v1","team":setting(c,"team")?,"scope":scope(a),"data":data});
    let signature = hex(key.sign(&serde_json::to_vec(&payload)?).as_ref());
    Ok(json!({"payload":payload,"signature":signature}))
}
pub fn verify(c: &Connection, packet: &Value) -> Result<Value> {
    let payload = &packet["payload"];
    let owner = setting(c, "owner")?;
    ensure!(
        !owner.is_empty()
            && payload["domain"] == "siloroot/v1"
            && payload["team"] == setting(c, "team")?
            && payload["scope"] == setting(c, "scope")?,
        "wrong authority domain"
    );
    UnparsedPublicKey::new(&ED25519, bytes(&owner)?)
        .verify(
            &serde_json::to_vec(payload)?,
            &bytes(packet["signature"].as_str().unwrap_or_default())?,
        )
        .map_err(|_| anyhow::anyhow!("signature rejected"))?;
    Ok(payload["data"].clone())
}
fn compatible(old: &Event, e: &Event) -> bool {
    old.id == e.replaces
        && old.target == e.target
        && old.claim == e.claim
        && old.path == e.path
        && old.advisory() == e.advisory()
        && old.work_state.is_empty() == e.work_state.is_empty()
        && (e.work_state != "resolved" || e.kind == "withdraw" || old.work_state == "open")
        && matches!(old.kind.as_str(), "adopt" | "defer")
}
fn check_binding(proposal: &Event, e: &Event) -> Result<()> {
    proposal.validate()?;
    e.validate()?;
    ensure!(
        matches!(proposal.kind.as_str(), "proposal" | "candidate")
            && matches!(e.kind.as_str(), "adopt" | "defer" | "withdraw")
            && e.subject == proposal.id
            && (e.kind != "withdraw" || !e.replaces.is_empty()),
        "invalid decision binding"
    );
    let mut expected = proposal.clone();
    expected.id = e.id.clone();
    expected.evidence = e.evidence.clone();
    expected.kind = e.kind.clone();
    expected.subject = e.subject.clone();
    expected.effective = e.effective.clone();
    expected.replaces = e.replaces.clone();
    ensure!(expected == *e, "decision must bind exact version");
    Ok(())
}

pub fn decide(c: &mut Connection, packet: Value) -> Result<Value> {
    let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let data = verify(&tx, &packet)?;
    let e: Event = serde_json::from_value(data["decision"].clone())?;
    ensure!(
        matches!(e.kind.as_str(), "adopt" | "defer" | "withdraw"),
        "decision kind"
    );
    let history = facts(&tx, &now(), "9999")?;
    let proposal = &history
        .iter()
        .find(|f| f.event.id == e.subject)
        .ok_or_else(|| anyhow::anyhow!("unknown proposal"))?
        .event;
    ensure!(
        matches!(proposal.kind.as_str(), "proposal" | "candidate")
            && json!(proposal) == data["proposal"],
        "proposal mismatch"
    );
    check_binding(proposal, &e)?;
    if !e.replaces.is_empty() {
        ensure!(
            history.iter().any(|f| {
                let old = &f.event;
                compatible(old, &e)
                    && (e.effective.is_empty()
                        || time(&e.effective).is_ok_and(|x| x >= f.effective))
            }),
            "invalid predecessor"
        );
    } else {
        ensure!(e.kind != "withdraw", "withdraw requires predecessor");
    }
    if !e.work_state.is_empty() {
        crate::resume::check_sensitive(&Args::default(), &data)?;
        let retired = retired_ids(&history);
        let live: Vec<_> = history
            .iter()
            .map(|f| &f.event)
            .filter(|w| {
                w.kind == "adopt"
                    && !w.work_state.is_empty()
                    && w.target == e.target
                    && w.path == e.path
                    && w.claim == e.claim
                    && !retired.contains(&w.id)
            })
            .collect();
        ensure!(
            history.iter().any(|f| f.event == e)
                || (live.is_empty() && e.replaces.is_empty())
                || live.iter().any(|old| old.id == e.replaces),
            "inspect the current work item and name the version to replace"
        );
    }
    let signer = setting(&tx, "owner")?;
    let added = insert(&tx, &e, &format!("owner:{signer}"), "")?;
    tx.execute(
        "INSERT OR IGNORE INTO settings VALUES(?,?)",
        ["proof/".to_owned() + &e.id, packet.to_string()],
    )?;
    tx.commit()?;
    Ok(json!({"id":e.id,"added":added,"state":e.kind}))
}
pub fn command(a: &Args) -> Result<Value> {
    if a.cmd == "keygen" {
        let key = Ed25519KeyPair::generate_pkcs8(&SystemRandom::new())
            .map_err(|_| anyhow::anyhow!("key generation failed"))?;
        let p = Path::new(a.get("out"));
        let parent = p
            .parent()
            .ok_or_else(|| anyhow::anyhow!("absolute path required"))?;
        ensure!(
            p.is_absolute() && !parent.canonicalize()?.starts_with(&a.root),
            "store outside workspace"
        );
        let mut options = fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        options.open(p)?.write_all(key.as_ref())?;
        let signer =
            Ed25519KeyPair::from_pkcs8(key.as_ref()).map_err(|_| anyhow::anyhow!("signer"))?;
        return Ok(json!({"owner":hex(signer.public_key().as_ref())}));
    }
    let mut c = open(a, false)?;
    let data = input()?;
    if a.cmd == "decide" {
        return decide(&mut c, data);
    }
    let find = |s: &str| data[s].as_str().unwrap_or_default().to_owned();
    let all = facts(&c, &now(), "9999")?;
    let p = &all
        .iter()
        .find(|f| f.event.id == find("subject"))
        .ok_or_else(|| anyhow::anyhow!("unknown proposal"))?
        .event;
    let mut e = p.clone();
    e.id = find("id");
    e.kind = find("kind");
    e.evidence = find("evidence");
    e.effective = find("effective");
    e.subject = p.id.clone();
    e.replaces = find("replaces");
    e.validate()?;
    let packet = sign(a, &c, json!({"proposal":p,"decision":e}))?;
    if a.cmd == "sign" {
        Ok(packet)
    } else {
        decide(&mut c, packet)
    }
}

// Read an already-published chain without a signing key or a network
// connection. A receiver can request the next page using its new head.
fn catch_up(c: &Connection, head: &str, revision: &str) -> Result<Value> {
    let start = if revision == "start" {
        ""
    } else {
        ensure!(
            revision.len() == 64 && revision.bytes().all(|x| x.is_ascii_hexdigit()),
            "expected a team head or start"
        );
        revision
    };
    let mut cursor = head.to_owned();
    let mut history = Vec::new();
    let mut seen = std::collections::BTreeSet::new();
    while cursor != start {
        ensure!(
            !cursor.is_empty() && seen.insert(cursor.clone()),
            "requested head is not an ancestor"
        );
        let raw = setting(c, &format!("bundle/{cursor}"))?;
        let packet: Value = serde_json::from_str(&raw)?;
        ensure!(
            hash(packet["payload"].to_string()) == cursor,
            "bundle identity mismatch"
        );
        let data = verify(c, &packet)?;
        history.push((cursor, raw.len()));
        cursor = data["parent"]
            .as_str()
            .ok_or_else(|| anyhow::anyhow!("missing parent"))?
            .to_owned();
    }
    let mut size = 0;
    let mut bundles = vec![];
    let mut through = start.to_owned();
    for (id, bytes) in history.iter().rev() {
        if size + bytes > 15 * 1024 * 1024 || bundles.len() >= 32 {
            break;
        }
        size += bytes;
        let packet: Value = serde_json::from_str(&setting(c, &format!("bundle/{id}"))?)?;
        bundles.push(signed_envelope(&packet));
        through.clone_from(id);
    }
    ensure!(
        history.is_empty() || !bundles.is_empty(),
        "bundle too large"
    );
    Ok(json!({"from":start,"through":through,"more":history.len()>bundles.len(),"bundles":bundles}))
}

// Never replay unsigned annotations a sender placed beside an envelope.
fn signed_envelope(packet: &Value) -> Value {
    json!({"payload":packet["payload"],"signature":packet["signature"]})
}

fn remember(c: &Connection, action: &str, packet: &Value) -> Result<String> {
    let id = hash(packet["payload"].to_string());
    c.execute(
        "INSERT OR REPLACE INTO settings VALUES('last-transfer',?)",
        [action],
    )?;
    c.execute("INSERT OR REPLACE INTO settings VALUES('head',?)", [&id])?;
    c.execute(
        "INSERT INTO settings VALUES(?,?)",
        [
            "bundle/".to_owned() + &id,
            signed_envelope(packet).to_string(),
        ],
    )?;
    Ok(id)
}

fn accept(c: &Connection, head: &str, packet: &Value, log: &mut Vec<Value>) -> Result<usize> {
    let data = verify(c, packet)?;
    ensure!(data["parent"] == head, "fork or stale team bundle");
    let items = data["proofs"]
        .as_array()
        .ok_or_else(|| anyhow::anyhow!("invalid bundle"))?;
    let actor = format!("owner:{}", setting(c, "owner")?);
    let mut received = 0;
    for proof in items {
        let obj = verify(c, proof)?;
        let p: Event = serde_json::from_value(obj["proposal"].clone())?;
        let e: Event = serde_json::from_value(obj["decision"].clone())?;
        check_binding(&p, &e)?;
        if !e.replaces.is_empty() {
            let raw: String = c.query_row(
                "SELECT body FROM events WHERE id=? AND actor=? AND batch=''",
                rusqlite::params![&e.replaces, &actor],
                |r| r.get(0),
            )?;
            let old: Event = serde_json::from_str(&raw)?;
            ensure!(
                compatible(&old, &e)
                    && (e.effective.is_empty()
                        || old.effective.is_empty()
                        || time(&e.effective)? >= time(&old.effective)?),
                "invalid predecessor"
            );
        }
        let key = format!("proof/{}", e.id);
        if insert(c,&e,&actor,"").map_err(|err| {
            if err.to_string()=="event id collision" {
                anyhow::anyhow!("event id collision at {}. Local history preserved. Replay the signed chain from the first bundle in a separate workspace with the same team and owner.",e.id)
            }else{err}
        })? {
            received+=1;
            log.push(json!({"id":e.id,"subject":e.subject,"kind":e.kind,"replaces":e.replaces,"target":e.target,
                "claim":e.claim,"path":e.path,"reason":e.evidence,"proposal_evidence":p.evidence,
                "effective":e.effective,"work_state":e.work_state}));
            c.execute("INSERT INTO settings VALUES(?,?)",[key,proof.to_string()])?;
        } else {
            ensure!(serde_json::from_str::<Value>(&setting(c,&key)?)? == *proof,"signed proof conflict");
        }
    }
    Ok(received)
}

fn snapshot(c: &Connection) -> Result<std::collections::BTreeMap<String, Event>> {
    let at = now();
    let rows = filtered(c, &at, &at, Some(&[]))?;
    let retired = retired_ids(&rows);
    Ok(rows
        .iter()
        .filter(|f| {
            matches!(f.event.kind.as_str(), "adopt" | "defer") && !retired.contains(&f.event.id)
        })
        .map(|f| (f.event.id.clone(), f.event.clone()))
        .collect())
}

fn file_status(a: &Args, c: &Connection) -> Result<Value> {
    if a.get("path").is_empty() {
        return Ok(Value::Null);
    }
    let mut args = Args {
        cmd: "brief".into(),
        root: a.root.clone(),
        ..Default::default()
    };
    args.opts.insert("path".into(), a.get("path").into());
    let v = crate::query::view(c, &args)?;
    // File identity must survive even when the file has no JSON checks.
    // Dot paths and directory scopes only participate in policy matching.
    let path = a.get("path");
    let fingerprint = if path.ends_with('/') || path.split('/').any(|part| part.starts_with('.')) {
        None
    } else {
        Some(crate::resume::fingerprint(a, path)?)
    };
    let checks=v["decisions"].as_array().unwrap().iter().map(|r|
        json!({"id":r["decision"]["event"]["id"],"state":r["check"]["state"],"revision":r["check"]["revision"]})).collect::<Vec<_>>();
    Ok(
        json!({"policy_id":v["policy_id"],"work_id":v["work_id"],"work_conflicts":v["work_conflicts"],
        "fingerprint":fingerprint,"scope_only":fingerprint.is_none(),"blockers":v["blockers"],"checks":checks,
        "matched":v["verification"]["matched"],"mismatched":v["verification"]["mismatched"],
        "unchecked":v["verification"]["unchecked"],"review":v["verification"]["review"]}),
    )
}

// Inspection and application use the same transaction body. A failed
// proof or stale revision rolls back the entire page, including the head.
fn receive(a: &Args, tx: rusqlite::Transaction<'_>, head: String) -> Result<Value> {
    let input = input()?;
    let page = input.get("bundles").is_some();
    let inspect = a.get("action") == "inspect";
    ensure!(!inspect || !a.has("revision"), "inspect without a revision");
    let packets = if page {
        ensure!(
            input["from"] == head && input.get("payload").is_none(),
            "fork or stale page"
        );
        let packets = input["bundles"]
            .as_array()
            .ok_or_else(|| anyhow::anyhow!("invalid page"))?;
        ensure!((1..=32).contains(&packets.len()), "empty or excessive page");
        packets.as_slice()
    } else {
        std::slice::from_ref(&input)
    };
    let old = snapshot(&tx)?;
    let before = file_status(a, &tx)?;
    let mut cursor = head.clone();
    let mut received = 0;
    let mut timeline = vec![];
    for packet in packets {
        received += accept(&tx, &cursor, packet, &mut timeline)?;
        cursor = remember(&tx, "receive", packet)?;
    }
    ensure!(!page || input["through"] == cursor, "incomplete page");
    let current = snapshot(&tx)?;
    let after = file_status(a, &tx)?;
    ensure!(
        before["fingerprint"] == after["fingerprint"],
        "file changed during review"
    );
    let diff = |left: &std::collections::BTreeMap<String, Event>,
                right: &std::collections::BTreeMap<String, Event>| {
        left.keys()
            .filter(|id| !right.contains_key(*id))
            .cloned()
            .collect::<Vec<_>>()
    };
    let added = diff(&current, &old);
    let retired = diff(&old, &current);
    let items=added.iter().map(|id|&current[id]).chain(retired.iter().map(|id|&old[id])).map(|e|
        json!({"id":e.id,"target":e.target,"claim":e.claim,"state":if current.contains_key(&e.id){&e.kind}else{"retired"},"advisory":e.advisory(),"path":e.path,"value":e.value,"unit":e.unit,"reason":e.evidence,"owner":e.owner,"work_state":e.work_state,"next":e.next,"replaces":e.replaces})).collect::<Vec<_>>();
    let changes = json!({"added":added,"retired":retired,"items":items,"timeline":timeline});
    let file = json!({"path":a.get("path"),"before":before,"after":after});
    let revision = hash(serde_json::to_vec(&(
        "inspect/v2",
        setting(&tx, "team")?,
        setting(&tx, "owner")?,
        &head,
        &cursor,
        &changes,
        &file,
    ))?);
    if inspect {
        tx.rollback()?;
        return Ok(
            json!({"scope":"preview","from":head,"through":cursor,"changes":changes,"file":file,
            "new_events":received,"revision":revision,"applied":false,"peer_current":"unknown"}),
        );
    }
    ensure!(
        (!page && !a.has("revision") && !a.has("path")) || a.get("revision") == revision,
        "inspect this page and file again before applying"
    );
    tx.commit()?;
    Ok(
        json!({"head":cursor,"received":received,"applied":true,"implementation":"unverified","peer_current":"unknown","changes":changes,"file":file}),
    )
}

pub fn sync(a: &Args) -> Result<Value> {
    use rusqlite::OptionalExtension;
    ensure!(!a.has("private"), "private export forbidden");
    let mut c = open(a, false)?;
    ensure!(!setting(&c, "team")?.is_empty(), "team required");
    let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let head = tx
        .query_row("SELECT v FROM settings WHERE k='head'", [], |r| {
            r.get::<_, String>(0)
        })
        .optional()?
        .unwrap_or_default();
    match a.get("action") {
        "publish" => {
            let mut query =
                tx.prepare("SELECT v FROM settings WHERE k LIKE 'proof/%' ORDER BY rowid")?;
            let mut proofs = Vec::new();
            for item in query.query_map([], |r| r.get::<_, String>(0))? {
                proofs.push(serde_json::from_str::<Value>(&item?)?)
            }
            drop(query);
            let packet = sign(a, &tx, json!({"parent":head,"proofs":proofs}))?;
            remember(&tx, "publish", &packet)?;
            tx.commit()?;
            Ok(packet)
        }
        "receive" | "inspect" => receive(a, tx, head),
        "catch-up" => catch_up(&tx, &head, a.get("revision")),
        "status" => {
            let last: Option<String> = tx
                .query_row("SELECT v FROM settings WHERE k='last-transfer'", [], |r| {
                    r.get(0)
                })
                .optional()?;
            let pending: i64 = tx.query_row(
                "SELECT count(*) FROM settings WHERE k LIKE 'proof/%' AND k NOT IN (
                 SELECT 'proof/' || json_extract(j.value,'$.payload.data.decision.id')
                 FROM settings b, json_each(b.v,'$.payload.data.proofs') j WHERE b.k=?)",
                [format!("bundle/{head}")],
                |r| r.get(0),
            )?;
            let mut status = json!({"local_head":head,"team":setting(&tx,"team")?,"peer_current":"unknown","last_transfer":last,"pending_transfer":pending});
            if !a.get("path").is_empty() {
                let mut args = Args {
                    cmd: "brief".into(),
                    root: a.root.clone(),
                    ..Default::default()
                };
                args.opts.insert("path".into(), a.get("path").into());
                let view = crate::query::view(&tx, &args)?;
                let rev = a.get("revision");
                ensure!(
                    rev.is_empty()
                        || (rev.len() == 64 && rev.bytes().all(|x| x.is_ascii_hexdigit())),
                    "expected peer policy_id"
                );
                status["policy_id"] = view["policy_id"].clone();
                status["work_id"] = view["work_id"].clone();
                status["work_conflicts"] = view["work_conflicts"].clone();
                status["blockers"] = view["blockers"].clone();
                status["comparison"] = json!(if rev.is_empty() {
                    "unknown"
                } else if view["policy_id"] == rev {
                    "same"
                } else {
                    "different"
                });
            } else {
                ensure!(!a.has("revision"), "provide a file to compare");
            }
            Ok(status)
        }
        _ => anyhow::bail!("publish, receive, inspect, catch-up, status"),
    }
}
