use crate::{Args, BUILD, db::*, model::*};
use anyhow::{Result, ensure};
use rusqlite::Connection;
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};
fn clock(s: &str, default: &str) -> Result<String> {
    if s.is_empty() {
        Ok(default.into())
    } else {
        time(s)
    }
}
pub fn applies(e: &Event, path: &str) -> bool {
    if path.is_empty() || e.path.is_empty() {
        return false;
    }
    let (mut p, mut k) = (path.to_string(), e.path.clone());
    if cfg!(windows) {
        p = p.to_lowercase();
        k = k.to_lowercase();
    }
    p == k || k.ends_with('/') && p.starts_with(&k)
}
fn score(e: &Event, terms: &[String]) -> usize {
    if terms.is_empty() {
        return 0;
    }
    let body = format!(
        "{} {} {} {} {}",
        e.claim, e.target, e.value, e.evidence, e.path
    )
    .to_lowercase()
    .replace(',', "");
    terms
        .iter()
        .map(|q| {
            let hit = if q.len() <= 3 && q.is_ascii() && q.bytes().all(|c| c.is_ascii_alphabetic())
            {
                body.split(|c: char| !c.is_ascii_alphanumeric())
                    .any(|s| s == q)
            } else {
                body.contains(q)
            };
            if hit {
                if e.target.contains(q) {
                    4
                } else if q.chars().next().is_some_and(|c| c.is_ascii_digit()) {
                    4
                } else {
                    2
                }
            } else {
                0
            }
        })
        .sum()
}
// File inspection and pre-edit projection must use the same comparison.
pub fn json_state(value: Option<&Value>, expected: &str) -> &'static str {
    match value {
        None => "unverified",
        Some(v)
            if v.as_str()
                .map(str::to_string)
                .unwrap_or_else(|| v.to_string())
                == expected =>
        {
            "match"
        }
        _ => "mismatch",
    }
}
// A single invocation of view checks one concrete path. Every bound field,
// prospective edit and audit fingerprint must describe those same bytes.
// Never serialize this value or carry it across hook invocations.
#[derive(Default)]
pub(crate) enum FileSnapshot {
    #[default]
    Unbound,
    Missing,
    Present {
        raw: Vec<u8>,
        parsed: Option<Value>,
        revision: String,
    },
}
impl FileSnapshot {
    pub(crate) fn revision(&self) -> Option<&str> {
        match self {
            Self::Present { revision, .. } => Some(revision),
            Self::Missing => Some("missing"),
            Self::Unbound => None,
        }
    }

    fn implementation(&mut self, a: &Args, e: &Event) -> Result<Option<Value>> {
        let Some(pointer) = e.source.strip_prefix("json:") else {
            return Ok(None);
        };
        let p = a.get("path");
        if p.is_empty()
            || !p.ends_with(".json")
            || p != e.path
            || !pointer.starts_with('/')
            || p.split('/').any(|s| s.starts_with('.'))
        {
            return Ok(None);
        }
        if matches!(self, Self::Unbound) {
            let file = a.root.join(p);
            *self = if file.try_exists()? {
                regular(&file)?;
                ensure!(
                    file.canonicalize()? == file && file.metadata()?.len() <= 2097152,
                    "unsafe check"
                );
                let raw = std::fs::read(&file)?;
                ensure!(raw.len() <= 2097152, "unsafe check");
                Self::Present {
                    parsed: serde_json::from_slice(&raw).ok(),
                    revision: hash(&raw),
                    raw,
                }
            } else {
                Self::Missing
            };
        }
        let Self::Present {
            parsed, revision, ..
        } = self
        else {
            return Ok(Some(json!({"state":"unverified","reason":"missing"})));
        };
        let value = parsed.as_ref().and_then(|d| d.pointer(pointer));
        let state = json_state(value, &e.value);
        let actual = value.filter(|v| v.is_number() || v.is_boolean());
        Ok(Some(
            json!({"state":state,"revision":revision,"claim":e.claim,"subject":e.id,"actual":actual}),
        ))
    }
}
// Adjacency inferred from headings is context only. Never use it in the
// authority traversal or import a result from a different snapshot.
fn neighbors(c: &Connection, refs: &[&Fact]) -> Result<(Vec<Value>, bool)> {
    let mut rows = Vec::new();
    let mut q = c.prepare(
        "SELECT e.body,edge.id,edge.dest FROM edges edge
        JOIN events e ON e.id=CASE WHEN edge.id=?1 THEN edge.dest ELSE edge.id END
        JOIN events origin ON origin.id=?1 AND origin.batch=e.batch
        JOIN batches b ON b.id=e.batch
        WHERE (edge.id=?1 OR edge.dest=?1) AND edge.relation='exception'
        ORDER BY e.rowid LIMIT 9",
    )?;
    for f in refs.iter().filter(|f| f.actor == "import") {
        let mut links = q.query([&f.event.id])?;
        while let Some(row) = links.next()? {
            if rows.len() == 8 {
                return Ok((rows, true));
            }
            let e: Event = serde_json::from_str(&row.get::<_, String>(0)?)?;
            rows.push(json!({"from":f.event.id,"relation":if e.id==row.get::<_,String>(1)? {"exception"}else{"base"},"event":e,"status":"inferred"}));
        }
    }
    Ok((rows, false))
}
pub fn view(c: &Connection, a: &Args) -> Result<Value> {
    build_view(c, a, &mut FileSnapshot::default())
}

pub(crate) fn checked_view(c: &Connection, a: &Args) -> Result<(Value, FileSnapshot)> {
    let mut file = FileSnapshot::default();
    let view = build_view(c, a, &mut file)?;
    Ok((view, file))
}

fn build_view(c: &Connection, a: &Args, file: &mut FileSnapshot) -> Result<Value> {
    ensure!(
        !a.has("private") || !a.has("audience"),
        "no private audience"
    );
    let target = a.get("target");
    let path = a.get("path");
    ensure!(path.is_empty() || project_path(path), "invalid path");
    let at = now();
    let known = clock(a.get("known-at"), &at)?;
    let asof = clock(a.get("as-of"), &at)?;
    let parsed = crate::intent::Request::parse(a.get("query"));
    let prompt = parsed.positive.replace(',', "");
    let mut terms = prompt
        .split(|x: char| !x.is_alphanumeric())
        .filter(|s| {
            s.chars().count() > 1
                && !matches!(
                    *s,
                    "알려줘" | "지금도" | "함께" | "원문" | "근거와" | "어떻게" | "확인해줘"
                )
        })
        .take(24)
        .map(|s| {
            if s.chars().count() >= 3 {
                s.strip_suffix("에서")
                    .filter(|w| w.chars().count() >= 2)
                    .or_else(|| s.strip_suffix(['은', '는', '을', '를', '만', '가', '이']))
                    .unwrap_or(s)
            } else {
                s
            }
        })
        .map(str::to_lowercase)
        .collect::<Vec<_>>();
    for term in &mut terms {
        if let Some(n) = term.strip_suffix('천').and_then(|x| x.parse::<u32>().ok()) {
            *term = (u64::from(n) * 1000).to_string();
        }
    }
    let overview = a.cmd == "web/brief"
        && a.get("query").trim().is_empty()
        && path.is_empty()
        && target.is_empty();
    let mut filter = terms.clone();
    for term in &terms {
        let n = term.bytes().take_while(|c| c.is_ascii_digit()).count();
        if n > 3 {
            filter.push(format!("{},{}", &term[..n - 3], &term[n - 3..]));
        }
    }
    filter.extend(
        [target, path]
            .iter()
            .filter(|s| !s.is_empty())
            .map(|s| s.to_lowercase()),
    );
    let snapshot = if a.has("known-at") || a.has("as-of") {
        Some(historical_batch(
            c,
            std::cmp::min(known.as_str(), asof.as_str()),
        )?)
    } else {
        None
    };
    let facts = if a.cmd == "resume" {
        filtered(c, &known, &asof, Some(&[]))?
    } else if let Some((batch, _)) = &snapshot {
        filtered_batch(
            c,
            &known,
            &asof,
            if overview { None } else { Some(&filter) },
            Some(batch),
        )?
    } else if overview {
        facts(c, &known, &asof)?
    } else {
        crate::db::filtered(c, &known, &asof, Some(&filter))?
    };
    // Do not route a signed lesson through policy, implementation or scope inference.
    let (library, facts): (Vec<_>, Vec<_>) = facts.into_iter().partition(|f| f.event.advisory());
    let retired_library = retired_ids(&library);
    let discoverable = if a.get("audience") == "customer" {
        &[][..]
    } else {
        &library[..]
    };
    let discovery = crate::concepts::Discovery::new(parsed, discoverable, &retired_library);
    let request = &discovery.request;
    let hints = crate::relevance::file_hints(&prompt);
    let matches = |e: &Event| {
        !target.is_empty() && target == e.target
            || applies(e, path)
            || (overview && e.kind != "candidate")
            || (target.is_empty()
                && path.is_empty()
                && hints.is_empty()
                && request.permits(&format!("{} {} {}", e.target, e.claim, e.value).to_lowercase())
                && (prompt.trim().eq_ignore_ascii_case(&e.target)
                    || terms.iter().any(|term| term == &e.target.to_lowercase())))
    };
    let retired = retired_ids(&facts);
    // Topic matching can retrieve context, but only live adoptions anchored
    // to this path may introduce targets into the enforcement graph.
    let in_scope = |e: &Event| {
        if path.is_empty() {
            matches(e)
        } else {
            applies(e, path)
        }
    };
    let authorized_targets = facts
        .iter()
        .map(|f| &f.event)
        .filter(|e| e.kind == "adopt" && !retired.contains(&e.id) && in_scope(e))
        .map(|e| e.target.as_str())
        .collect::<BTreeSet<_>>();
    let scoped = |e: &Event| {
        in_scope(e) || (e.path.is_empty() && authorized_targets.contains(e.target.as_str()))
    };
    let mut required: BTreeSet<&str> = facts
        .iter()
        .filter(|f| f.event.kind == "adopt" && !retired.contains(&f.event.id) && scoped(&f.event))
        .map(|f| f.event.id.as_str())
        .collect();
    let mut blockers = BTreeSet::new();
    loop {
        let n = required.len();
        for f in &facts {
            let e = &f.event;
            if e.kind != "adopt" || retired.contains(&e.id) {
                continue;
            }
            for edge in &e.links {
                if matches!(edge.relation.as_str(), "governs" | "exception")
                    && (required.contains(edge.to.as_str())
                        || authorized_targets.contains(edge.to.as_str()))
                {
                    required.insert(&e.id);
                }
                if required.contains(e.id.as_str())
                    && matches!(edge.relation.as_str(), "depends" | "implements")
                {
                    if facts.iter().any(|x| {
                        x.event.kind == "adopt"
                            && x.event.id == edge.to
                            && !retired.contains(&x.event.id)
                    }) {
                        required.insert(&edge.to);
                    } else {
                        blockers.insert("missing-dependency");
                    }
                }
            }
        }
        if required.len() == n {
            break;
        }
    }
    // An exception signs a specific predecessor. Follow supersession solely
    // to surface an unresolved link, never to give it authority over a new rule.
    let (related, scope_ambiguous) = if target.is_empty() && path.is_empty() && !overview {
        crate::relevance::related(&discovery, &facts, &retired, &required)
    } else {
        (vec![], false)
    };
    let related_ids = related
        .iter()
        .map(|f| f.event.id.as_str())
        .collect::<BTreeSet<_>>();
    let predecessors = facts
        .iter()
        .filter(|f| f.event.kind == "adopt" && !f.event.replaces.is_empty())
        .map(|f| (f.event.id.as_str(), f.event.replaces.as_str()))
        .collect::<BTreeMap<_, _>>();
    let mut affected = BTreeMap::<&str, BTreeSet<&str>>::new();
    for id in required.union(&related_ids).copied() {
        let mut current = id;
        while let Some(&prev) = predecessors.get(current) {
            if !affected.entry(prev).or_default().insert(id) {
                break;
            }
            current = prev;
        }
    }
    let mut unresolved = Vec::new();
    for f in &facts {
        let e = &f.event;
        if e.kind != "adopt" || retired.contains(&e.id) {
            continue;
        }
        for link in &e.links {
            if link.relation != "exception" || !retired.contains(&link.to) {
                continue;
            }
            let successors = affected.get(link.to.as_str());
            let applies = required.contains(e.id.as_str())
                || successors.is_some_and(|ids| !required.is_disjoint(ids));
            if applies {
                blockers.insert("stale-exception");
            }
            if applies || successors.is_some() || related_ids.contains(e.id.as_str()) {
                unresolved.push(json!({"exception":e.id,"previous":link.to,"successors":successors.cloned().unwrap_or_default(),"action":"review"}));
            }
        }
    }
    unresolved.sort_by_key(Value::to_string);
    let decided = facts
        .iter()
        .filter(|x| matches!(x.event.kind.as_str(), "adopt" | "defer"))
        .map(|x| x.event.subject.as_str())
        .collect::<BTreeSet<_>>();
    let mut groups: BTreeMap<_, Vec<_>> = BTreeMap::new();
    let mut pending = vec![];
    let mut scoped_pending = vec![];
    let mut candidates = vec![];
    let mut work = vec![];
    // Only boost statements already matching the query. A contextual word
    // elsewhere in the document never makes a statement eligible by itself.
    let mut coverage: BTreeMap<&str, BTreeSet<&str>> = BTreeMap::new();
    for f in facts
        .iter()
        .filter(|f| !terms.is_empty() && f.actor == "import")
    {
        let body = f.event.evidence.to_lowercase().replace(',', "");
        coverage.entry(&f.event.target).or_default().extend(
            terms
                .iter()
                .filter(|t| body.contains(t.as_str()))
                .map(String::as_str),
        );
    }
    for f in &facts {
        let e = &f.event;
        let direct = required.contains(e.id.as_str())
            || matches(e)
            || (e.path.is_empty() && authorized_targets.contains(e.target.as_str()));
        let eligible = matches!(
            e.kind.as_str(),
            "proposal" | "candidate" | "experience" | "example" | "inference"
        )
        // Automatic delivery of a past experience goes through the
        // scoped analogy check, including any later rejection.
        && !(a.cmd.ends_with("/UserPromptSubmit") && e.kind=="experience")
        && !decided.contains(e.id.as_str());
        let mut weight = if eligible { score(e, &terms) * 10 } else { 0 };
        if weight > 0 {
            if f.actor == "import" {
                weight += coverage
                    .get(e.target.as_str())
                    .map_or(0, |s| s.len().min(4) * 4);
                if e.evidence.contains(" 결정 · ") && e.legacy_status == "확정" {
                    weight += 12;
                }
                if e.value.starts_with('|') {
                    weight = weight.saturating_sub(10);
                }
            }
            if e.legacy_status == "확정" {
                weight += 5;
            }
            if matches!(e.legacy_status.as_str(), "폐기" | "철회" | "대체") {
                weight = weight.saturating_sub(15);
            }
            if e.category == "exception"
                && e.links
                    .iter()
                    .any(|l| l.relation == "exception" && l.to != e.target)
            {
                weight += 8;
            }
            weight += match e.category.as_str() {
                "exception" => 9,
                "decision" | "policy" | "convention" => 7,
                "issue" => 4,
                _ => 0,
            };
            if e.value.chars().count() > 280 {
                weight = weight.saturating_sub(5)
            }
        }
        if eligible && (weight > 0 || direct || overview) {
            candidates.push((weight, f));
        }
        if !direct || retired.contains(&e.id) {
            continue;
        }
        match e.kind.as_str() {
            "adopt" if required.contains(e.id.as_str()) => groups
                .entry((
                    if path.is_empty() {
                        (e.target.as_str(), e.path.as_str())
                    } else {
                        (e.target.as_str(), "")
                    },
                    &e.claim,
                ))
                .or_default()
                .push(f),
            "defer" => {
                pending.push(f);
                if scoped(e) {
                    scoped_pending.push(f);
                }
            }
            "handoff" | "report" => work.push(f),
            _ => {}
        }
    }

    // A bare claim is scoped to a target. Two constraints addressing the
    // same concrete JSON field must still agree across targets.
    let mut fields = BTreeMap::new();
    let mut decisions = vec![];
    for ((_entity, claim), rows) in groups {
        let values = rows
            .iter()
            .map(|f| (&f.event.value, &f.event.unit, &f.event.conditions))
            .collect::<BTreeSet<_>>();
        if values.len() > 1 {
            blockers.insert("claim-conflict");
        }
        for f in rows {
            let e = &f.event;
            if !e.path.is_empty() && e.source.starts_with("json:/") {
                let location = (
                    if cfg!(windows) {
                        e.path.to_lowercase()
                    } else {
                        e.path.clone()
                    },
                    &e.source,
                );
                let constraint = (&e.value, &e.unit);
                if fields
                    .insert(location, constraint)
                    .is_some_and(|old| old != constraint)
                {
                    blockers.insert("claim-conflict");
                }
            }
            let obs = facts.iter().rev().find(|o| {
                let x = &o.event;
                x.kind == "observation"
                    && x.subject == e.id
                    && x.target == e.target
                    && x.claim == e.claim
                    && x.unit == e.unit
                    && (!a.has("revision") || x.revision == a.get("revision"))
            });
            let manual = match obs {
                Some(o) if o.event.value != e.value => "mismatch",
                Some(_) => "reported-match",
                None => "unverified",
            };
            let check = if a.has("known-at") || a.has("as-of") || a.has("revision") {
                None
            } else {
                file.implementation(a, e)?
            };
            let state = check
                .as_ref()
                .and_then(|r| r["state"].as_str())
                .unwrap_or(manual);
            decisions.push(json!({"target":e.target,"claim":claim,"decision":f,"observation":obs,"implementation":state,"check":check,"deployment":"unknown"}));
        }
    }
    candidates
        .sort_by_key(|(score, f)| (std::cmp::Reverse(*score), std::cmp::Reverse(&f.recorded)));
    let limit = a.get("limit").parse::<usize>().unwrap_or(5).clamp(1, 30);
    let mut partial = candidates.len() > limit;
    let mut seen = BTreeSet::new();
    let (first, rest): (Vec<_>, Vec<_>) = candidates
        .into_iter()
        .partition(|(_, f)| seen.insert(&f.event.target));
    let refs = first
        .into_iter()
        .chain(rest)
        .take(limit)
        .map(|(_, f)| f)
        .collect::<Vec<_>>();
    let mut out = json!({"engine":"siloroot-rust","build":BUILD,"scope":scope(a),"target":target,"path":path,"decisions":decisions,"blockers":blockers,"deferred":pending,"work":work,"candidates":refs,"candidate_status":"unverified","partial":partial});
    // A shared query, a hook, or an empty private query must never enumerate
    // personal statements. An explicit topic lookup keeps its existing scope.
    let search_preferences = a.cmd == "recall" && a.has("query") && path.is_empty();
    if a.has("private") && (!target.is_empty() || search_preferences) {
        let mut preferences = facts
            .iter()
            .filter(|f| {
                f.actor == "local-report"
                    && f.event.kind == "preference"
                    && (target.is_empty() || f.event.target == target)
                    && !retired.contains(&f.event.id)
            })
            .collect::<Vec<_>>();
        if search_preferences {
            preferences.retain(|f| score(&f.event, &terms) > 0);
            preferences.sort_by_cached_key(|f| {
                (
                    std::cmp::Reverse(score(&f.event, &terms)),
                    f.event.source != "user-stated",
                    std::cmp::Reverse(&f.recorded),
                )
            });
            partial |= preferences.len() > limit;
            preferences.truncate(limit);
        }
        let ids: BTreeSet<_> = preferences.iter().map(|f| f.event.id.as_str()).collect();
        out["proposal_requests"]=json!(facts.iter().filter(|f|f.actor=="local-request" &&
            f.event.kind=="proposal-request" && ids.contains(f.event.subject.as_str()))
            .map(|f|json!({"preference":f.event.subject,"proposal":f.event.value,"requested_at":f.recorded})).collect::<Vec<_>>());
        out["preferences"] = json!(preferences);
    }
    if target.is_empty() && path.is_empty() && !overview {
        out["related_decisions"] = json!(related);
        if scope_ambiguous {
            out["scope_ambiguous"] = json!(true);
        }
    }
    out["unresolved_exceptions"] = json!(unresolved);
    let (linked, more) = neighbors(c, &refs)?;
    out["linked_candidates"] = json!(linked);
    out["partial"] =
        json!(partial || more || snapshot.as_ref().is_some_and(|(_, s)| *s == "unavailable"));
    if let Some((batch, status)) = snapshot {
        out["import_history"] = json!({"status":status,"batch":batch});
    }
    out["reconsider"] = json!(crate::experience::suggestions(c, a, &facts)?);
    out["reviews"] = json!(crate::experience::reviews(&facts, &retired, &out, &at)?);
    if a.get("audience") != "customer" {
        let retired = retired_library;
        let tasks: Vec<_> = library
            .iter()
            .filter(|f| !f.event.work_state.is_empty())
            .cloned()
            .collect();
        let (matches_prompt, task_tie) = if target.is_empty() && path.is_empty() {
            crate::relevance::related(&discovery, &tasks, &retired, &BTreeSet::new())
        } else {
            (vec![], false)
        };
        if task_tie {
            out["work_ambiguous"] = json!(true);
        }
        let mut pending = Vec::new();
        let mut keys = BTreeSet::new();
        let mut conflicts = BTreeSet::new();
        let mut observations = BTreeMap::new();
        let mut connections = BTreeMap::new();
        let look_at_reasons = target.is_empty()
            && path.is_empty()
            && hints.is_empty()
            && !overview
            && !task_tie
            && !scope_ambiguous
            && matches_prompt.is_empty()
            && !prompt.trim().is_empty();
        // One hop from a rule named by its own content to an explicitly
        // related work item. Never follow an exception sibling, superseded
        // version, or topic label just because it's in the same rule group.
        let anchors = if look_at_reasons {
            related
                .iter()
                .copied()
                .chain(
                    facts
                        .iter()
                        .filter(|f| required.contains(f.event.id.as_str())),
                )
                .filter(|f| {
                    f.actor.starts_with("owner:")
                        && (crate::relevance::from_observation(&discovery, &f.event.value)
                            || discovery.aligned(&f.event))
                })
                .map(|f| f.event.id.as_str())
                .collect::<BTreeSet<_>>()
        } else {
            BTreeSet::new()
        };
        for f in &tasks {
            let e = &f.event;
            if e.kind != "adopt" || retired.contains(&e.id) {
                continue;
            }
            let here = if !path.is_empty() {
                applies(e, path)
                    || e.path.is_empty()
                        && (target == e.target || authorized_targets.contains(e.target.as_str()))
            } else {
                matches(e) || matches_prompt.iter().any(|t| t.event.id == e.id)
            };
            if !here && look_at_reasons {
                if !request.permits(
                    &format!("{} {} {} {}", e.target, e.claim, e.value, e.next).to_lowercase(),
                ) {
                    continue;
                }
                let evidence = proposal_evidence(c, &e.id)?;
                if crate::relevance::from_observation(&discovery, &evidence) {
                    observations.insert(e.id.as_str(), evidence);
                }
                if f.actor.starts_with("owner:") && e.work_state != "resolved" {
                    let via = e
                        .links
                        .iter()
                        .filter(|l| l.relation == "related" && anchors.contains(l.to.as_str()))
                        .map(|l| l.to.as_str())
                        .collect::<BTreeSet<_>>();
                    if !via.is_empty() {
                        connections.insert(e.id.as_str(), via);
                    }
                }
            }
            if !here {
                continue;
            }
            if !keys.insert((&e.target, &e.claim, &e.path)) {
                conflicts.insert(&e.claim);
            }
            pending.push(e);
        }
        if pending.is_empty() && (!observations.is_empty() || !connections.is_empty()) {
            let candidates = tasks
                .iter()
                .map(|f| &f.event)
                .filter(|e| {
                    observations.contains_key(e.id.as_str())
                        || connections.contains_key(e.id.as_str())
                })
                .collect::<Vec<_>>();
            // Don't silently resolve competing explanations or hide
            // conflicting versions by showing only the matching revision.
            if let [candidate] = candidates.as_slice() {
                for f in &tasks {
                    let e = &f.event;
                    if e.kind == "adopt"
                        && !retired.contains(&e.id)
                        && e.target == candidate.target
                        && e.path == candidate.path
                        && e.claim == candidate.claim
                    {
                        if !pending.is_empty() {
                            conflicts.insert(&e.claim);
                        }
                        pending.push(e);
                    }
                }
                if !connections.is_empty() {
                    out["work_via_relation"] = json!(connections);
                }
                if !observations.is_empty() {
                    out["work_via_observation"] = json!(&candidate.id);
                }
            } else {
                out["work_ambiguous"] = json!(true);
            }
        }
        pending.sort_by_key(|e| (&e.target, &e.claim, &e.id));
        out["team_work"] = json!(pending);
        for item in out["team_work"].as_array_mut().unwrap() {
            item["proposal_evidence"] = json!(proposal_evidence(c, item["id"].as_str().unwrap())?);
        }
        if target.is_empty() && path.is_empty() && discovery.query.len() >= 2 {
            let mut proof = BTreeMap::new();
            for f in related.iter().chain(matches_prompt.iter()) {
                let terms = discovery.proof(&f.event);
                if terms.len() >= 2 {
                    proof.insert(f.event.id.as_str(), terms);
                }
            }
            if !proof.is_empty() {
                out["vocabulary_matches"] = json!(proof)
            }
        }
        out["work_conflicts"] = json!(conflicts);
        let mut references = library
            .iter()
            .filter(|f| {
                let e = &f.event;
                e.work_state.is_empty()
                    && e.kind == "adopt"
                    && !retired.contains(&e.id)
                    && (matches(e) || target.is_empty() && path.is_empty() && score(e, &terms) > 0)
            })
            .collect::<Vec<_>>();
        references.sort_by_key(|f| &f.event.id);
        out["knowledge_partial"] = json!(references.len() > limit);
        references.truncate(limit);
        out["team_knowledge"] = json!(references);
        for item in out["team_knowledge"].as_array_mut().unwrap() {
            item["proposal_evidence"] =
                json!(proposal_evidence(c, item["event"]["id"].as_str().unwrap())?);
        }
        if !path.is_empty() {
            out["work_id"] = json!(hash(serde_json::to_vec(&(
                "work/v1",
                scope(a),
                setting(c, "team")?,
                setting(c, "owner")?,
                path,
                &out["team_work"]
            ))?));
        }
    }
    if !overview && a.get("audience") != "customer" {
        crate::learning::suggest(c, a, &facts, &library, &discovery, &mut out)?;
    }
    // Scope and signed rules are comparable across replicas. Local receive
    // times, observations, notes and file contents must not enter this ID.
    if !path.is_empty() {
        let mut rules = out["decisions"]
            .as_array()
            .unwrap()
            .iter()
            .map(|d| d["decision"]["event"].clone())
            .chain(scoped_pending.iter().map(|f| json!(f.event)))
            .collect::<Vec<_>>();
        rules.sort_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
        out["policy_id"] = json!(hash(serde_json::to_vec(&(
            "file-rules/v1",
            scope(a),
            setting(c, "team")?,
            setting(c, "owner")?,
            path,
            rules,
            &unresolved,
            &blockers
        ))?));
    }
    out["decision_id"] = json!(hash(serde_json::to_vec(&json!([
        out["decisions"],
        out["blockers"],
        unresolved,
        scoped_pending
    ]))?));
    if a.cmd == "web/brief" || matches!(a.cmd.as_str(), "brief" | "check" | "explain" | "recall") {
        let mut questions = vec![];
        if !a.has("known-at") && !a.has("as-of") && !a.has("revision") {
            let topics = facts
                .iter()
                .map(|f| &f.event)
                .filter(|e| e.kind == "question" && matches(e))
                .map(|e| e.target.as_str())
                .collect::<BTreeSet<_>>();
            for topic in topics {
                questions.extend(
                    crate::questions::list(c, topic)?
                        .into_iter()
                        .filter(|q| matches(&q.question)),
                );
            }
        }
        let open = questions.iter().filter(|q| q.open()).count();
        out["questions"] = json!(questions);
        let rows = out["decisions"].as_array_mut().unwrap();
        for d in &mut *rows {
            let id = d["decision"]["event"]["id"].as_str().unwrap();
            d["proposal_evidence"] = json!(proposal_evidence(c, id)?);
        }
        let matched = rows
            .iter()
            .filter(|d| d["check"]["state"] == "match")
            .count();
        let mismatched = rows
            .iter()
            .filter(|d| d["check"]["state"] == "mismatch")
            .count();
        let approved = rows.len();
        let review = out["reviews"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|v| v["state"] != "covered")
            .count();
        out["verification"] = json!({"approved":approved,"matched":matched,"mismatched":mismatched,"unchecked":approved-matched-mismatched,
            "blocked":!blockers.is_empty(),"held":pending.len(),"open_questions":open,"review":review,"deployment":"unknown",
            "historical":a.has("known-at") || a.has("as-of") || a.has("revision")});
    }
    if let Some(role) = a.opts.get("audience") {
        ensure!(
            matches!(role.as_str(), "developer" | "lead" | "customer"),
            "bad audience"
        );
        let summaries=out["decisions"].as_array().unwrap().iter().map(|x|{
            let e=&x["decision"]["event"];
            json!({"id":e["id"],"claim":e["claim"],"value":e["value"],"unit":e["unit"],"reason":e["evidence"],"proposal_evidence":x["proposal_evidence"],
                "owner":e["owner"],"next":e["next"],"implementation":x["implementation"],"check":x["check"],"deployment":"unknown"})
        }).collect::<Vec<_>>();
        if role == "customer" {
            let draft = crate::customer::draft(&out)?;
            out = json!({"decision_id":out["decision_id"],"audience":role,"blocked":!blockers.is_empty(),"count":summaries.len(),"verification":out["verification"],"deployment":"unknown","publication":"requires-review","draft":draft});
        } else if role == "lead" {
            out = json!({"decision_id":out["decision_id"],"audience":role,"blockers":blockers,"summary":summaries,"work":work,"verification":out["verification"],
                "team_knowledge":out["team_knowledge"],"knowledge_partial":out["knowledge_partial"],"work_id":out["work_id"],"team_work":out["team_work"],"work_conflicts":out["work_conflicts"],"lessons":out["lessons"],"lessons_partial":out["lessons_partial"],"reviews":out["reviews"],"unresolved_exceptions":out["unresolved_exceptions"],"questions":out["questions"],"deferred":pending});
        } else {
            out["audience"] = json!(role);
        }
    }
    Ok(out)
}
pub fn command(a: &Args) -> Result<Value> {
    run_query(a, false, &mut FileSnapshot::default())
}

pub fn hook_query(a: &Args) -> Result<(Value, FileSnapshot)> {
    let mut file = FileSnapshot::default();
    let view = run_query(a, true, &mut file)?;
    Ok((view, file))
}

fn run_query(a: &Args, from_hook: bool, file: &mut FileSnapshot) -> Result<Value> {
    if a.cmd == "recall" && a.get("action") == "interpret" {
        return crate::grounding::interpret(a);
    }
    if a.cmd == "recall" && a.get("action") == "topics" {
        ensure!(!a.has("private"), "shared discovery only");
        return crate::concepts::topics(&open(a, false)?, a);
    }
    let verify = if a.has("action") {
        ensure!(
            a.get("action") == "verify"
                && a.cmd == "explain"
                && a.get("audience") == "customer"
                && (!a.get("path").is_empty() || !a.get("target").is_empty())
                && !a.has("known-at")
                && !a.has("as-of")
                && !a.has("revision"),
            "verify a current customer draft for a path or target"
        );
        Some(input()?)
    } else {
        None
    };
    let c = open(a, false)?;
    if a.cmd == "trace" {
        let mut q = c.prepare("SELECT seq,detail FROM trace ORDER BY seq DESC LIMIT 20")?;
        let rows = q
            .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        return Ok(
            json!({"calls":rows.into_iter().map(|(id,s)|json!({"id":id,"detail":serde_json::from_str::<Value>(&s).unwrap_or_default()})).collect::<Vec<_>>()}),
        );
    }
    let t = std::time::Instant::now();
    let snapshot = c.unchecked_transaction()?;
    let mut out = build_view(&snapshot, a, file)?;
    snapshot.commit()?;
    if let Some(draft) = verify {
        ensure!(
            draft == out["draft"],
            "draft differs from current evidence or contains additional claims"
        );
        out["matches_draft"] = json!(true);
    }
    let detail = json!({"build":BUILD,"command":a.cmd,"decision":out["decision_id"],"bytes":serde_json::to_vec(&out)?.len(),"ms":t.elapsed().as_millis(),"refs":out["candidates"].as_array().map(|r|r.iter().map(|x|&x["event"]["id"]).collect::<Vec<_>>())});
    let trace = |tx: &rusqlite::Transaction<'_>| -> rusqlite::Result<()> {
        tx.execute("INSERT INTO trace(detail) VALUES(?)", [detail.to_string()])?;
        tx.execute(
            "DELETE FROM trace WHERE seq<=?",
            [tx.last_insert_rowid() - 500],
        )?;
        Ok(())
    };
    if from_hook {
        hook_metadata(c, trace)?;
    } else {
        let tx = c.unchecked_transaction()?;
        trace(&tx)?;
        out["trace_id"] = json!(tx.last_insert_rowid());
        tx.commit()?;
    }
    Ok(out)
}

#[test]
fn fields_in_one_decision_share_a_revision_but_the_next_decision_reopens_the_file() {
    let tmp = tempfile::tempdir().unwrap();
    let mut a = Args {
        root: tmp.path().canonicalize().unwrap(),
        ..Default::default()
    };
    let name = "policy.json";
    a.opts.insert("path".into(), name.into());
    let path = a.root.join(name);
    let mut file = FileSnapshot::default();
    let check = |f: &mut FileSnapshot, key: &str| {
        f.implementation(
            &a,
            &Event {
                path: name.into(),
                source: format!("json:/{key}"),
                value: "4".into(),
                ..Default::default()
            },
        )
        .unwrap()
        .unwrap()
    };
    std::fs::write(&path, r#"{"a":4,"b":4}"#).unwrap();
    let first = check(&mut file, "a");
    std::fs::write(&path, r#"{"a":5,"b":5}"#).unwrap();
    let second = check(&mut file, "b");
    assert_eq!(first["revision"], second["revision"]);
    assert_eq!(second["state"], "match");
    let next = check(&mut FileSnapshot::default(), "b");
    assert_ne!(next["revision"], first["revision"]);
    assert_eq!(next["state"], "mismatch");
}
