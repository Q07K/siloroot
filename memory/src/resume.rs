//! Short project handoffs. Authority always comes from the live decision engine.
use crate::{Args, BUILD, db::*, model::*, query};
use anyhow::{Result, ensure};
use serde::Deserialize;
use serde_json::{Value, json};
use std::fs;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Checkpoint {
    target: String,
    summary: String,
    next: String,
    evidence: String,
    #[serde(default)]
    path: String,
    #[serde(default)]
    notes: Vec<Note>,
    #[serde(default)]
    refs: Vec<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Note {
    kind: String,
    claim: String,
    value: String,
    reason: String,
}

pub fn fingerprint(a: &Args, path: &str) -> Result<String> {
    ensure!(
        project_path(path) && !path.split('/').any(|x| x.starts_with('.')),
        "invalid project path"
    );
    let file = a.root.join(path);
    if !file.try_exists()? {
        return Ok("missing".into());
    }
    regular(&file)?;
    ensure!(
        file.canonicalize()? == file && file.metadata()?.len() <= 8_388_608,
        "unsafe or large file"
    );
    Ok(hash(fs::read(file)?))
}
pub fn check_sensitive(a: &Args, data: &Value) -> Result<()> {
    if !a.has("private") {
        let risk = crate::migrate::risk_pattern()?;
        ensure!(
            !risk.is_match(&data.to_string())
                && !risk.is_match(&data.to_string().replace("\\\"", "").replace('"', "")),
            "sensitive project handoff"
        );
    }
    Ok(())
}
pub fn save(a: &Args, data: Value) -> Result<Value> {
    check_sensitive(a, &data)?;
    let x: Checkpoint = serde_json::from_value(data.clone())?;
    ensure!(
        x.notes.len() <= 128
            && x.refs.len() <= 4
            && !x.next.trim().is_empty()
            && data.to_string().len() <= 65536,
        "short handoff and next step required"
    );
    let revision = if x.path.is_empty() {
        String::new()
    } else {
        fingerprint(a, &x.path)?
    };
    let mut c = open(a, false)?;
    let tx = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    for key in &x.refs {
        ensure!(
            reference(&tx, key)?.is_some(),
            "inactive or missing import reference"
        );
    }
    let (prior, _) = latest(&tx, &x.target, "", "")?;
    let key = hash(serde_json::to_vec(&(&data, &revision))?);
    if let Some(f) = prior
        .as_ref()
        .filter(|f| f.event.source == format!("checkpoint/{key}"))
    {
        return Ok(json!({"id":f.event.id,"added":0}));
    }
    let id = hash(format!(
        "{}:{key}",
        prior.as_ref().map_or("", |f| f.event.id.as_str())
    ));
    let mut e = Event {
        id: id.clone(),
        kind: "handoff".into(),
        claim: "work.progress".into(),
        target: x.target,
        path: x.path,
        revision,
        value: x.summary,
        next: x.next,
        evidence: x.evidence,
        source: format!("checkpoint/{key}"),
        ..Default::default()
    };
    if let Some(p) = prior {
        e.links.push(Edge {
            relation: "related".into(),
            to: p.event.id,
        });
    }
    for to in x.refs {
        e.links.push(Edge {
            relation: "supports".into(),
            to,
        });
    }
    let mut previous = crate::questions::list(&tx, &e.target)?
        .into_iter()
        .map(|x| crate::questions::identity(&x.question))
        .collect::<std::collections::BTreeSet<_>>();
    for (i, n) in x.notes.into_iter().enumerate() {
        ensure!(
            matches!(
                n.kind.as_str(),
                "question" | "proposal" | "inference" | "experience"
            ),
            "notes cannot authorize decisions"
        );
        let mut child = Event {
            id: format!("{id}-{i}"),
            kind: n.kind,
            target: e.target.clone(),
            claim: n.claim,
            value: n.value,
            evidence: n.reason,
            path: e.path.clone(),
            subject: id.clone(),
            ..Default::default()
        };
        if child.kind == "question" {
            let key = crate::questions::identity(&child);
            if !previous.insert(key.clone()) {
                continue;
            }
            child.id = format!("q-{key}");
            child.next = e.next.clone();
        }
        insert(&tx, &child, "ai", "")?;
        e.links.push(Edge {
            relation: "explains".into(),
            to: child.id,
        });
    }
    insert(&tx, &e, "ai", "")?;
    tx.commit()?;
    Ok(json!({"id":id,"added":1,"revision":e.revision,"approval":false}))
}
// Only a request without a topic can fall back to recency. Compare whole
// tokens, and never reward a topic the user explicitly excluded.
fn token(s: &str) -> &str {
    s.strip_suffix("이야")
        .filter(|t| t.chars().count() >= 2)
        .unwrap_or_else(|| crate::intent::base(s))
}
fn topic(
    q: &str,
) -> (
    std::collections::BTreeSet<&str>,
    std::collections::BTreeSet<&str>,
    bool,
) {
    let mut wanted = std::collections::BTreeSet::new();
    let mut excluded = std::collections::BTreeSet::new();
    let mut has_topic = false;
    for word in q
        .split(|c: char| !c.is_alphanumeric())
        .filter(|s| !s.is_empty())
    {
        if matches!(
            word,
            "말고" | "대신" | "제외하고" | "빼고" | "말구" | "아니고"
        ) {
            excluded.append(&mut wanted);
            has_topic = true;
            continue;
        }
        let w = token(word);
        if matches!(
            w,
            "거" | "것"
                | "그"
                | "거야"
                | "저번"
                | "저번에"
                | "이어서"
                | "이어"
                | "이어가"
                | "이어가자"
                | "계속"
                | "계속해"
                | "계속해줘"
                | "이전"
                | "작업"
                | "업무"
                | "어디까지"
                | "지난번"
                | "하던"
                | "하던거"
                | "어제"
                | "해줘"
                | "하자"
                | "했어"
                | "했지"
                | "했더라"
                | "재개"
                | "남은"
                | "진행"
                | "진행하자"
                | "진행해줘"
                | "해보자"
                | "다시"
                | "했던"
                | "마지막"
                | "마저"
                | "from"
                | "last"
                | "session"
                | "the"
                | "resume"
                | "continue"
                | "working"
                | "task"
                | "work"
                | "where"
                | "we"
                | "left"
                | "off"
                | "pick"
                | "up"
                | "please"
        ) {
            continue;
        }
        wanted.insert(w);
        has_topic = true;
    }
    (wanted, excluded, has_topic)
}
// A review request can reach a work item through a structured PR target.
// Never choose a PR by recency, CI status, or words in an untrusted note.
pub fn reviewing(prompt: &str) -> bool {
    let q = prompt.to_lowercase();
    let words = q
        .split(|c: char| !c.is_alphanumeric())
        .collect::<std::collections::BTreeSet<_>>();
    let context = words.contains("ci")
        || words.contains("pr")
        || q.contains("pull request")
        || q.contains("브랜치");
    let merge = words.contains("merge")
        || words
            .iter()
            .any(|word| word.starts_with("병합") || word.starts_with("머지"));
    (merge
        && ![
            "파일",
            "데이터",
            "문서",
            "csv",
            "셀",
            "배열",
            "files",
            "sort",
        ]
        .iter()
        .any(|x| q.contains(x)))
        || (context
            && (merge
                || ["합쳐", "합칠", "합치", "합해", "승인해", "리뷰", "검토해"]
                    .iter()
                    .any(|x| q.contains(x))))
}
fn pr_numbers(q: &str) -> std::collections::BTreeSet<&str> {
    static IDS: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
        regex::Regex::new(r"(?i)(?:^|[^a-z0-9])(?:pr[ #./-]*|pull request[ #]*|#)([0-9]+)").unwrap()
    });
    IDS.captures_iter(q)
        .map(|s| s.get(1).unwrap().as_str())
        .collect()
}
fn latest(
    c: &rusqlite::Connection,
    target: &str,
    path: &str,
    prompt: &str,
) -> Result<(Option<Fact>, &'static str)> {
    let at = now();
    let history = filtered(c, &at, &at, Some(&[]))?;
    let retired = retired_ids(&history);
    let mut stmt = c.prepare(
        "SELECT body,actor,recorded,effective FROM events
    WHERE batch='' AND json_extract(body,'$.kind') IN ('handoff','report','adopt','defer')
    AND effective<=?1 AND (?2='' OR json_extract(body,'$.target')=?2)
    AND (?3='' OR json_extract(body,'$.path')=?3)
    ORDER BY json_extract(body,'$.kind')='handoff' DESC, rowid DESC",
    )?;
    let mut rows = stmt.query(rusqlite::params![at, target, path])?;
    let scope = setting(c, "scope")?;
    let request = crate::intent::Request::parse(prompt);
    let q = request.positive.to_lowercase();
    let negative = request.excluded.to_lowercase();
    let (terms, mut excluded, named) = topic(&q);
    let specific = named || !negative.is_empty();
    excluded.extend(topic(&negative).0.difference(&terms));
    let review = reviewing(&q);
    let numbers = pr_numbers(&q);
    let select_pr = review || (!numbers.is_empty() && (terms.contains("pr") || q.contains("pr#")));
    if select_pr && numbers.len() > 1 {
        return Ok((None, "ambiguous"));
    }
    let files = crate::relevance::file_hints(&request.positive);
    if files.len() > 1 {
        return Ok((None, "ambiguous"));
    }
    let mut tied = false;
    let mut best = None;
    let mut seen = std::collections::BTreeSet::new();
    let mut high = 0;
    while let Some(row) = rows.next()? {
        let e: Event = serde_json::from_str(&row.get::<_, String>(0)?)?;
        if (e.advisory() && e.work_state.is_empty()) || retired.contains(&e.id) {
            continue;
        }
        if select_pr {
            let name = e.target.to_lowercase();
            let Some(id) = name
                .strip_prefix("pr-")
                .or_else(|| name.strip_prefix("pr/"))
                .filter(|s| !s.is_empty() && s.bytes().all(|d| d.is_ascii_digit()))
            else {
                continue;
            };
            if !numbers.is_empty() && !numbers.contains(id) {
                continue;
            }
        }
        if let Some(name) = files.first() {
            if !crate::relevance::file_matches(&e.path, name) {
                continue;
            }
        }
        if !seen.insert((
            e.target.clone(),
            if files.is_empty() {
                String::new()
            } else {
                e.path.clone()
            },
        )) {
            continue;
        }
        let text = format!("{} {} {}", e.target, e.value, e.path).to_lowercase();
        let tokens = text
            .split(|c: char| !c.is_alphanumeric())
            .map(token)
            .collect::<std::collections::BTreeSet<_>>();
        if !tokens.is_disjoint(&excluded) {
            continue;
        }
        let score =
            if files.is_empty() && !select_pr && terms.contains(token(&e.target.to_lowercase())) {
                // Naming two work items must not pick the one with a longer summary.
                usize::MAX
            } else if files.is_empty() && !select_pr {
                terms.intersection(&tokens).count()
            } else {
                1
            };
        if specific && score == 0 {
            continue;
        }
        if score == high && best.is_some() {
            tied = true;
        }
        if best.is_none() || score > high {
            tied = false;
            high = score;
            best = Some(Fact {
                event: e,
                actor: row.get(1)?,
                recorded: row.get(2)?,
                effective: row.get(3)?,
                scope: scope.clone(),
            });
        }
        if !specific && !select_pr {
            break;
        }
    }
    if tied {
        return Ok((None, "ambiguous"));
    }
    if (specific || select_pr) && best.is_none() {
        return Ok((None, "unmatched"));
    }
    // A newer unassigned edit is not evidence that an older, unrelated
    // handoff should be resumed. An explicit target still wins.
    if target.is_empty()
        && path.is_empty()
        && !specific
        && !select_pr
        && files.is_empty()
        && let Some(f) = &best
        && f.event.kind == "handoff"
        && let Some(edit) = history
            .iter()
            .rev()
            .find(|x| x.actor == "system" && x.event.claim == "edit.result")
        && edit.recorded > f.recorded
        && edit.event.path != f.event.path
    {
        return Ok((None, "unassigned-edit"));
    }
    Ok((best, ""))
}
fn reference(c: &rusqlite::Connection, id: &str) -> Result<Option<Event>> {
    use rusqlite::OptionalExtension;
    let body:Option<String>=c.query_row("SELECT e.body FROM events e JOIN batches b ON b.id=e.batch AND b.active=1 WHERE e.id=? AND e.actor='import'",[id],|r|r.get(0)).optional()?;
    Ok(body.map(|s| serde_json::from_str(&s)).transpose()?)
}
// Keep the latest observed facts separate from the author of the handoff.
fn recent_edit(c: &rusqlite::Connection, chosen: &Fact) -> Result<Option<Value>> {
    use rusqlite::OptionalExtension;
    if chosen.event.path.is_empty() {
        return Ok(None);
    }
    let row=c.query_row("SELECT body, recorded FROM events WHERE actor='system' AND batch='' AND recorded>=?1
        AND json_extract(body,'$.path')=?2 AND json_extract(body,'$.claim')='edit.result' ORDER BY rowid DESC LIMIT 1",
        rusqlite::params![chosen.recorded,chosen.event.path],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?))).optional()?;
    let Some((body, at)) = row else {
        return Ok(None);
    };
    let e: Event = serde_json::from_str(&body)?;
    let evidence = serde_json::from_str::<Value>(&e.evidence).unwrap_or_default();
    Ok(Some(
        json!({"host":e.source,"recorded":at,"policy_id":e.subject,"evidence":evidence,"meaning":"unreported","event":e.id}),
    ))
}
pub fn read(a: &Args) -> Result<Value> {
    ensure!(
        !a.has("audience") && !a.has("as-of") && !a.has("known-at") && !a.has("revision"),
        "resume is current project context only"
    );
    let c = open(a, false)?;
    let tx = c.unchecked_transaction()?;
    let (mut selected, mut reason) = latest(&tx, a.get("target"), a.get("path"), a.get("query"))?;
    // A rule whose text happens to match is a weaker continuation than
    // a named checkpoint. If it points to an outstanding task through an
    // explicit reviewed relationship, show both and let the user choose.
    let q = a.get("query");
    let text_only = selected.as_ref().is_some_and(|f| {
        f.event.kind == "adopt"
            && f.event.work_state.is_empty()
            && !q.is_empty()
            && !topic(&crate::intent::Request::parse(q).positive.to_lowercase())
                .0
                .contains(token(&f.event.target.to_lowercase()))
    });
    let mut context = None;
    if (reason == "unmatched" || text_only)
        && !a.has("private")
        && !reviewing(q)
        && pr_numbers(q).is_empty()
        && a.get("path").is_empty()
        && a.get("target").is_empty()
        && crate::relevance::file_hints(q).is_empty()
    {
        let mut hint = Args {
            root: a.root.clone(),
            cmd: "resume".into(),
            ..Default::default()
        };
        hint.opts.insert("query".into(), q.into());
        let v = query::view(&tx, &hint)?;
        if let Some(f) = &selected
            && (v["work_ambiguous"] == true
                || v["work_via_relation"]
                    .as_object()
                    .into_iter()
                    .flat_map(|links| links.values())
                    .flat_map(|ids| ids.as_array().into_iter().flatten())
                    .any(|id| id == &f.event.id))
        {
            reason = if v["work_ambiguous"] == true {
                "ambiguous"
            } else {
                "related-work"
            };
            selected = None;
        }
        context = Some(v);
    }
    let Some(f) = selected else {
        let state = if reason.is_empty() {
            "empty"
        } else {
            "clarify"
        };
        let detail =
            json!({"build":BUILD,"command":a.cmd,"state":state,"reason":reason,"checkpoint":null});
        let mut result = json!({"build":BUILD,"state":state,"reason":reason,"scope":scope(a),"decisions":[],"blockers":[]});
        // A reviewed handoff can supply a clarification hint. Never let
        // discovery choose a checkpoint or authorize an edit.
        if let Some(v) = context {
            if reason == "related-work" {
                result["related_decisions"] = v["related_decisions"].clone();
                result["unresolved_exceptions"] = v["unresolved_exceptions"].clone();
            }
            if v["work_ambiguous"] == true {
                result["work_ambiguous"] = json!(true);
            }
            if v["team_work"].as_array().is_some_and(|a| a.len() == 1)
                && v["work_conflicts"] == json!([])
            {
                result["work_hint"] = json!(true);
                result["team_work"] = v["team_work"].clone();
                for key in [
                    "vocabulary_matches",
                    "work_via_observation",
                    "work_via_relation",
                ] {
                    if let Some(info) = v.get(key) {
                        result[key] = info.clone()
                    }
                }
            }
        }
        tx.commit()?;
        c.execute("INSERT INTO trace(detail) VALUES(?)", [detail.to_string()])?;
        return Ok(result);
    };
    let e = &f.event;
    let recent = recent_edit(&tx, &f)?;
    let mut args = Args {
        root: a.root.clone(),
        cmd: "resume".into(),
        ..Default::default()
    };
    if a.has("private") {
        args.opts.insert("private".into(), "true".into());
    }
    args.opts.insert("target".into(), e.target.clone());
    args.opts.insert("path".into(), e.path.clone());
    let mut view = query::view(&tx, &args)?;
    view["review"] = json!(reviewing(a.get("query")));
    let mut refs = vec![];
    let mut stale = false;
    for link in e.links.iter().filter(|l| l.relation == "supports").take(4) {
        let source = reference(&tx, &link.to)?;
        stale |= source.is_none();
        refs.push(json!({"id":link.to,"status":if source.is_some(){"unverified"}else{"inactive"},"event":source}));
    }
    view["references"] = json!(refs);
    let mut notes = vec![];
    for link in e.links.iter().filter(|l| l.relation == "explains") {
        let mut st =
            tx.prepare("SELECT body FROM events WHERE id=? AND batch='' AND actor='ai'")?;
        let mut rs = st.query([&link.to])?;
        if let Some(r) = rs.next()? {
            let n: Event = serde_json::from_str(&r.get::<_, String>(0)?)?;
            if n.subject == e.id && n.target == e.target && n.kind != "question" {
                notes.push(n)
            }
        }
    }
    let questions = crate::questions::list(&tx, &e.target)?;
    notes.extend(
        questions
            .iter()
            .filter(|q| q.open())
            .map(|q| q.question.clone()),
    );
    view["questions"] = json!(questions);
    let baseline = match e.kind.as_str() {
        "handoff" if e.source.starts_with("checkpoint/") => e.revision.as_str(),
        "report" if f.actor == "system" => e.value.as_str(),
        _ => "",
    };
    let revision = if e.path.is_empty() {
        None
    } else {
        fingerprint(a, &e.path).ok()
    };
    let change = match revision.as_deref() {
        Some("missing") => "missing",
        Some(r) if !baseline.is_empty() => {
            if r == baseline {
                "unchanged"
            } else {
                "changed"
            }
        }
        _ => "unknown",
    };
    let action = if view["blockers"].as_array().is_some_and(|b| !b.is_empty()) {
        "resolve"
    } else if view["decisions"]
        .as_array()
        .unwrap()
        .iter()
        .any(|d| d["implementation"] == "mismatch")
    {
        "reconcile"
    } else if view["work_conflicts"] != json!([])
        || recent.is_some()
        || stale
        || matches!(change, "changed" | "missing" | "unknown")
    {
        "inspect"
    } else {
        "continue"
    };
    view.as_object_mut().unwrap().remove("work");
    view.as_object_mut().unwrap().remove("candidates");
    view["state"] = json!(action);
    view["file"] = json!({"change":change,"revision":revision});
    view["checkpoint"] = json!(f);
    view["notes"] = json!(notes);
    if let Some(edit) = recent {
        view["recent_edit"] = edit;
    }
    tx.commit()?;
    let detail = json!({"build":BUILD,"command":a.cmd,"decision":view["decision_id"],"checkpoint":e.id,"state":action});
    c.execute("INSERT INTO trace(detail) VALUES(?)", [detail.to_string()])?;
    Ok(view)
}
