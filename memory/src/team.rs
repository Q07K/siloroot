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
    let mut expected = proposal.clone();
    expected.id = e.id.clone();
    expected.evidence = e.evidence.clone();
    expected.kind = e.kind.clone();
    expected.subject = e.subject.clone();
    expected.effective = e.effective.clone();
    expected.replaces = e.replaces.clone();
    ensure!(expected == e, "decision must bind exact version");
    if !e.replaces.is_empty() {
        ensure!(
            history.iter().any(|f| {
                let old = &f.event;
                old.id == e.replaces
                    && old.target == e.target
                    && old.claim == e.claim
                    && old.path == e.path
                    && matches!(old.kind.as_str(), "adopt" | "defer")
                    && (e.effective.is_empty()
                        || time(&e.effective).is_ok_and(|x| x >= f.effective))
            }),
            "invalid predecessor"
        );
    } else {
        ensure!(e.kind != "withdraw", "withdraw requires predecessor");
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
    let (packet, report) = match a.get("action") {
        "publish" => {
            let mut query =
                tx.prepare("SELECT v FROM settings WHERE k LIKE 'proof/%' ORDER BY rowid")?;
            let mut proofs = Vec::new();
            for item in query.query_map([], |r| r.get::<_, String>(0))? {
                proofs.push(serde_json::from_str::<Value>(&item?)?)
            }
            let packet = sign(a, &tx, json!({"parent":head,"proofs":proofs}))?;
            (packet.clone(), packet)
        }
        "receive" => {
            let packet = input()?;
            let data = verify(&tx, &packet)?;
            ensure!(data["parent"] == head, "fork or stale team bundle");
            let items = data["proofs"]
                .as_array()
                .ok_or_else(|| anyhow::anyhow!("invalid bundle"))?;
            let mut received = 0;
            for proof in items {
                let obj = verify(&tx, proof)?;
                let p: Event = serde_json::from_value(obj["proposal"].clone())?;
                let e: Event = serde_json::from_value(obj["decision"].clone())?;
                ensure!(
                    matches!(p.kind.as_str(), "proposal" | "candidate")
                        && matches!(e.kind.as_str(), "adopt" | "withdraw" | "defer")
                        && e.subject == p.id
                        && e.claim == p.claim
                        && e.value == p.value
                        && e.target == p.target
                        && e.path == p.path,
                    "bad transfer"
                );
                // The signed decision carries its complete version. Never import local notes or a recipient's proposal from the wire.
                let actor = format!("owner:{}", setting(&tx, "owner")?);
                if insert(&tx, &e, &actor, "").map_err(|err| {
                    if err.to_string()=="event id collision" {
                        anyhow::anyhow!("event id collision at {}. Local history preserved. Replay the signed chain from the first bundle in a separate workspace with the same team and owner.",e.id)
                    }else{err}
                })? {
                    received += 1;
                }
                tx.execute(
                    "INSERT OR IGNORE INTO settings VALUES(?,?)",
                    ["proof/".to_owned() + &e.id, proof.to_string()],
                )?;
            }
            let id = hash(packet["payload"].to_string());
            (
                packet,
                json!({"received":received,"head":id,"implementation":"unverified"}),
            )
        }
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
            return Ok(status);
        }
        _ => anyhow::bail!("publish, receive, status"),
    };
    let id = hash(packet["payload"].to_string());
    tx.execute(
        "INSERT OR REPLACE INTO settings VALUES('last-transfer',?)",
        [a.get("action")],
    )?;
    tx.execute("INSERT OR REPLACE INTO settings VALUES('head',?)", [id])?;
    tx.execute(
        "INSERT INTO settings VALUES(?,?)",
        [
            "bundle/".to_owned() + &hash(packet["payload"].to_string()),
            packet.to_string(),
        ],
    )?;
    tx.commit()?;
    Ok(report)
}
