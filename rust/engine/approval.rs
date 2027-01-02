//! The host reads protected files and signs. Verify the exact v1 JSON bytes,
//! including property order, before interpreting any release or receipt.
use base64::{Engine, engine::general_purpose::STANDARD};
use ring::signature::{ED25519, UnparsedPublicKey};
use serde::Deserialize;
use serde_json::{Value, json, value::RawValue};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};

type Checked<T> = Result<T, &'static str>;

fn verify(domain: &[u8], key: &str, body: &RawValue, signature: &str) -> Checked<String> {
    const INVALID: &str = "invalid-signature";
    let der = STANDARD.decode(key).map_err(|_| INVALID)?;
    // RFC 8410 Ed25519 SubjectPublicKeyInfo, as exported by the v1 host.
    let raw = der
        .strip_prefix(b"\x30\x2a\x30\x05\x06\x03\x2b\x65\x70\x03\x21\x00")
        .ok_or(INVALID)?;
    let sig = STANDARD.decode(signature).map_err(|_| INVALID)?;
    let bytes = body.get().as_bytes();
    UnparsedPublicKey::new(&ED25519, raw)
        .verify(&[domain, bytes].concat(), &sig)
        .map_err(|_| INVALID)?;
    Ok(format!("{:x}", Sha256::digest(bytes)))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Receipt<'a> {
    #[serde(borrow)]
    record: &'a RawValue,
    signature: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Project<'a> {
    protocol: u8,
    project: String,
    schema: u64,
    layout: String,
    mode: String,
    key: String,
    #[serde(borrow)]
    receipts: Vec<Receipt<'a>>,
}

fn project(request: Project) -> Checked<Value> {
    if request.protocol != 1 || request.mode != "project" || request.receipts.is_empty() {
        return Err("invalid-project");
    }
    let mut head = Value::Null;
    let mut rules = BTreeMap::<String, String>::new();
    let mut updated = BTreeMap::new();
    let mut config = Value::Null;
    for (revision, row) in request.receipts.iter().enumerate() {
        let next = verify(
            b"SiloRoot decision approval v1\n",
            &request.key,
            row.record,
            &row.signature,
        )?;
        let r: Value = serde_json::from_str(row.record.get()).map_err(|_| "invalid-record")?;
        if r["project"] != request.project
            || r["revision"] != revision
            || r.get("previous") != Some(&head)
        {
            return Err("invalid-history");
        }
        if revision == 0 {
            if r["schema"] != request.schema || r["layout"] != request.layout {
                return Err("invalid-workspace");
            }
            rules = serde_json::from_value(r["rules"].clone()).map_err(|_| "invalid-rules")?;
            config = r.get("config").ok_or("invalid-config")?.clone();
        } else {
            let target = r["target"].as_str().ok_or("invalid-target")?;
            let before = rules.get_mut(target).ok_or("unknown-rule")?;
            if r["before"] != *before {
                return Err("invalid-before");
            }
            *before = r["after"].as_str().ok_or("invalid-after")?.to_owned();
            updated.insert(
                target.to_owned(),
                r["approvedAt"].as_u64().ok_or("invalid-time")?,
            );
        }
        head = Value::String(next);
    }
    Ok(
        json!({"head":head,"revision":request.receipts.len()-1,"rules":rules,"config":config,"updated":updated}),
    )
}

#[derive(Deserialize)]
pub(crate) struct Pin {
    id: String,
    key: String,
    repo: String,
    version: u64,
    head: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Team<'a> {
    protocol: u8,
    pin: Pin,
    #[serde(borrow)]
    bundle: Bundle<'a>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Bundle<'a> {
    #[serde(borrow)]
    releases: Vec<Release<'a>>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Release<'a> {
    #[serde(borrow)]
    body: &'a RawValue,
    signature: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Body<'a> {
    key: String,
    previous: Value,
    policy: Value,
    #[serde(borrow, default)]
    merge: Option<&'a RawValue>,
}

// A delegate may change only local rules and hashes of already assigned
// documents. All other fields (including future policy fields) stay reserved.
fn reserved(mut p: Value, areas: &[Value]) -> Checked<Vec<u8>> {
    p["version"] = json!(0);
    p["rules"]
        .as_array_mut()
        .ok_or("invalid-team-policy")?
        .retain(|r| r["mode"] != "local" || !areas.contains(&r["area"]));
    for w in p["workspaces"]
        .as_array_mut()
        .ok_or("invalid-team-policy")?
    {
        for d in w["documents"].as_array_mut().ok_or("invalid-team-policy")? {
            if areas.contains(&d["area"]) {
                d["hash"] = Value::Null;
            }
        }
    }
    // v1 also compares the order of keys in the remaining policy.
    serde_json::to_vec(&p).map_err(|_| "invalid-team-policy")
}

struct History {
    head: String,
    version: u64,
    hashes: Vec<String>,
}

fn team(bundle: Bundle, pin: &Pin, depth: usize) -> Checked<History> {
    if depth >= 16 {
        return Err("history-depth");
    }
    let version = bundle.releases.len() as u64;
    let mut hashes = BTreeSet::new();
    let mut ordered = Vec::new();
    let mut head = None;
    let mut first = None;
    let mut policy = Value::Null;
    for (i, row) in bundle.releases.iter().enumerate() {
        let body: Body = serde_json::from_str(row.body.get()).map_err(|_| "invalid-release")?;
        let hash = verify(
            b"SiloRoot team policy v1\n",
            &body.key,
            row.body,
            &row.signature,
        )?;
        let next = body.policy;
        if next["id"] != pin.id || next["version"] != i + 1 || body.previous != json!(head) {
            return Err("invalid-history");
        }
        if body.key != pin.key {
            let areas = policy["delegates"]
                .as_array()
                .and_then(|ds| ds.iter().find(|d| d["key"] == body.key))
                .and_then(|d| d["areas"].as_array())
                .ok_or("not-authorized")?;
            if reserved(policy.clone(), areas)? != reserved(next.clone(), areas)? {
                return Err("not-authorized");
            }
        }
        if let Some(merge) = body.merge {
            if body.key != pin.key || i == 0 {
                return Err("not-authorized");
            }
            let side = team(
                serde_json::from_str(merge.get()).map_err(|_| "invalid-merge")?,
                pin,
                depth + 1,
            )?;
            if side.version >= (i + 1) as u64
                || !first.as_ref().is_some_and(|f| side.hashes.contains(f))
                || hashes.contains(&side.head)
            {
                return Err("invalid-merge");
            }
            ordered.extend(side.hashes.into_iter().filter(|h| hashes.insert(h.clone())));
        }
        first.get_or_insert_with(|| hash.clone());
        if hashes.insert(hash.clone()) {
            ordered.push(hash.clone());
        }
        head = Some(hash);
        policy = next;
    }
    let head = head.ok_or("empty-bundle")?;
    if depth == 0 && version < pin.version {
        return Err("rollback");
    }
    if depth == 0 && pin.version > 0 && !pin.head.as_ref().is_some_and(|h| hashes.contains(h)) {
        return Err("forked-history");
    }
    if !policy["workspaces"]
        .as_array()
        .is_some_and(|ws| ws.iter().any(|w| w["repo"] == pin.repo && w["path"] == ""))
    {
        return Err("unknown-repository");
    }
    Ok(History {
        head,
        version,
        hashes: ordered,
    })
}

// Publishing requires the exact installed revision, not merely a descendant.
pub(crate) fn publication(raw: &RawValue, pin: &Pin) -> anyhow::Result<(String, String, u64)> {
    let history = team(serde_json::from_str(raw.get())?, pin, 0).map_err(anyhow::Error::msg)?;
    anyhow::ensure!(
        pin.version == history.version && pin.head.as_ref() == Some(&history.head),
        "stale-pin"
    );
    let namespace = Sha256::digest(serde_json::to_vec(&[&pin.id, &pin.key])?);
    Ok((
        format!("siloroot-{}", &format!("{namespace:x}")[..32]),
        history.head,
        history.version,
    ))
}

pub fn run(command: &str, bytes: &[u8]) -> anyhow::Result<Value> {
    let result = if command == "verify-team" {
        let input: Team = serde_json::from_slice(bytes)?;
        anyhow::ensure!(input.protocol == 1, "protocol");
        team(input.bundle, &input.pin, 0)
            .map(|h| json!({"head":h.head,"version":h.version,"history":h.hashes}))
    } else {
        project(serde_json::from_slice(bytes)?)
    };
    Ok(match result {
        Ok(state) => json!({"protocol":1,"verified":true,"state":state}),
        Err(code) => json!({"protocol":1,"verified":false,"error":code}),
    })
}
