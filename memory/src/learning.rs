//! Recall by shared conditions. All output is review material. No edge from a
//! proposed analogy participates in the authority graph, editing or approval.
use crate::{Args, db::*, model::*, query};
use anyhow::{Result, ensure};
use rusqlite::{Connection, TransactionBehavior};
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};

type Signals = BTreeSet<String>;

// Recognise relationships between actions, states and quantities rather than
// assigning a whole topic from a single noun. These annotate retrieval only.
// A duration in text is never a measured quantity or an approved deadline.
fn patterns(text: &str, keys: &mut Signals) {
    use regex::Regex;
    use std::sync::LazyLock;
    static UNKNOWN: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(concat!(
        r"(응답|결과|완료|상태|회신|반응|진척|표시|진행|변화|연락|소식).{0,6}(없|모르|모름|불명|미상|확인불가|안[나오뜨보되]|못받|끊|멈|불확실)",
        r"|(보냈|했|넣었|눌렀|입력|제출|신청|접수|전송|등록|실행|생성|요청|버튼|화면).{0,15}(그대로|멈[추췄춘춤]|무반응|먹통|안바뀌|안바뀌었)",
        r"|\b(no|missing|without|lost)\s+(a\s+)?(reply|response|confirmation|result|acknowledgement)\b",
        r"|\b(status|outcome|result)\s+(is\s+)?(unknown|uncertain|unclear)\b"
    )).unwrap()
    });
    static REPEAT: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(concat!(
        r"(다시|재차|반복|또|한번더|거듭|두번).{0,8}(시도|전송|접수|보내|보낼|등록|제출|요청|누르|눌[러렀]|입력|발행|실행|신청|넣|처리|해도|할까|생성|클릭|올리)",
        r"|\b(send|submit|press|click|apply|run|issue|try|create)\b.{0,24}\b(again|twice|once more)\b"
    )).unwrap()
    });
    static DURATION: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(
        r"(\d+|한|두|세|석|네|넉|다섯|여섯|일곱|여덟|아홉|열|반|수)\s*(개월|시간|분기|주일|년|달|주|일|분|초|days?|weeks?|months?|years?|hours?|minutes?)|하루|이틀|사흘|나흘|보름").unwrap()
    });
    static RIGHT: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(
        r"(기한|한도|기간|마감|가능|허용|이내|까지|할수|할수있|받는|유효|보장|이의|소명|요청|신청|청구|반품|보증|접수|약속|appeal|window|eligible|entitled|within|deadline|allowed)").unwrap()
    });
    static LOSS: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(
        r"(보존|보관|유지|삭제|지우|지운|지워|폐기|소멸|파기|만료|사라|남아|남는|없어지|없앤|저장|retai[n]|stor(e|age)|delet|expir|discard|purge|keep)").unwrap()
    });
    let compact = text.split_whitespace().collect::<String>();
    if UNKNOWN.is_match(text) || UNKNOWN.is_match(&compact) {
        keys.insert("outcome.unknown".into());
    }
    if REPEAT.is_match(text) || REPEAT.is_match(&compact) {
        keys.insert("request.repeat".into());
    }
    if DURATION.find_iter(text).take(2).count() == 2
        && RIGHT.is_match(&compact)
        && LOSS.is_match(&compact)
    {
        keys.extend(["deadline.promise".into(), "record.retention".into()]);
    }
}

// Independent cues can be named explicitly by any project. These small
// language rules bootstrap common situations without requiring a project
// vocabulary. A match never proves either causality or transferability.
fn cues(text: &str) -> Signals {
    let lower = text.to_lowercase();
    let compact: String = lower.split_whitespace().collect();
    let hit = |words: &[&str]| words.iter().any(|s| compact.contains(s));
    let mut keys = Signals::new();
    for (key, words) in [
        (
            "outcome.unknown",
            &[
                "timeout",
                "timedout",
                "lostresponse",
                "noresponse",
                "응답유실",
                "응답이없",
                "응답없",
                "응답을못",
                "응답을받지못",
                "응답이지연",
                "타임아웃",
                "시간초과",
            ][..],
        ),
        (
            "request.repeat",
            &[
                "retry",
                "retries",
                "resend",
                "replay",
                "재요청",
                "재시도",
                "재전송",
                "다시보내",
                "다시전송",
                "다시요청",
                "재처리",
            ],
        ),
        (
            "deadline.promise",
            &[
                "appealwindow",
                "returnwindow",
                "reviewperiod",
                "이의신청",
                "신청기간",
                "접수기간",
                "반품기한",
                "재처리기한",
            ],
        ),
        (
            "record.retention",
            &[
                "retention",
                "purge",
                "보존기간",
                "보관기간",
                "원문보관",
                "증빙보관",
                "기록보관",
                "보관해",
                "저장기간",
                "삭제기한",
            ],
        ),
        (
            "memory.limit",
            &[
                "메모리부족",
                "메모리상한",
                "메모리제약",
                "outofmemory",
                "memorylimit",
            ],
        ),
        ("data.compression", &["압축", "compression", "compressing"]),
        (
            "service.outage",
            &["장애", "정전", "outage", "powerloss", "crash"],
        ),
        ("recovery.restore", &["복구", "복원", "recovery", "restore"]),
    ] {
        if hit(words) {
            keys.insert(key.to_owned());
        }
    }
    patterns(&lower, &mut keys);
    if hit(&[
        "재시도하지",
        "재전송금지",
        "다시시도하지",
        "반복하지",
        "다시누르지",
        "notresend",
        "donottryagain",
        "재시도금지",
        "다시보내지",
        "재전송하지",
        "notretry",
        "don'tretry",
        "neverretry",
        "withoutretry",
        "noretry",
    ]) {
        keys.remove("request.repeat");
    }
    if hit(&[
        "타임아웃없",
        "타임아웃이아",
        "타임아웃아님",
        "withouttimeout",
        "notimeout",
    ]) {
        keys.remove("outcome.unknown");
    }
    keys
}

fn signals(e: &Event) -> Signals {
    let mut keys = cues(&format!("{} {} {}", e.claim, e.value, e.evidence));
    keys.extend(
        e.links
            .iter()
            .filter(|l| l.relation == "signal")
            .map(|l| l.to.clone()),
    );
    keys
}

fn signed(f: &Fact) -> bool {
    f.actor.starts_with("owner:") && f.event.kind == "adopt"
}

// Expose a bounded list of concepts, never the raw local notes that
// suggested them. Only reviewed records can introduce custom signal names.
pub fn signal_names(
    c: &Connection,
    facts: &[Fact],
    retired: &BTreeSet<&String>,
) -> Result<Signals> {
    let mut names = Signals::new();
    for f in facts {
        let e = &f.event;
        if retired.contains(&e.id) {
            continue;
        }
        if e.kind == "experience" {
            names.extend(cues(&format!("{} {} {}", e.claim, e.value, e.evidence)));
        } else if signed(f) && e.advisory() && e.work_state.is_empty() {
            names.extend(signals(e));
            names.extend(cues(&evidence(c, f)?));
        } else if signed(f) && crate::experience::window(e, true).is_some() {
            names.extend(["deadline.promise".to_owned(), "record.retention".to_owned()]);
        }
    }
    Ok(names)
}

fn evidence(c: &Connection, f: &Fact) -> Result<String> {
    if !signed(f) {
        return Ok(f.event.evidence.clone());
    }
    proposal_evidence(c, &f.event.id)
}

fn check_next(source: &Event, matched: &Signals) -> String {
    if !source.next.trim().is_empty() {
        return source.next.clone();
    }
    if matched.contains("outcome.unknown") && matched.contains("request.repeat") {
        return "응답을 받지 못했어도 처리가 끝났을 수 있습니다. 같은 요청을 다시 보내기 전에 처리 결과와 중복 방지 범위를 확인하세요.".into();
    }
    if matched.contains("deadline.promise") && matched.contains("record.retention") {
        return "약속한 기간 전체에 필요한 원본이나 대체 자료를 확인할 수 있는지 대조하세요."
            .into();
    }
    "당시와 달라진 조건과 반례를 확인한 뒤 이번 적용 여부를 따로 판단하세요.".into()
}

struct Anchor<'a> {
    event: Option<&'a Event>,
    keys: Signals,
    terms: crate::concepts::Matches,
    // Only follow an exact, active signed reference one step beyond the
    // selected statement. Never pool independent weak hits across tasks.
    via: Vec<String>,
}

fn anchors<'a>(
    a: &Args,
    q: &str,
    active: &BTreeMap<&str, &'a Fact>,
    view: &Value,
    discovery: &crate::concepts::Discovery,
    task_evidence: &BTreeMap<&str, &str>,
) -> Vec<Anchor<'a>> {
    let mut rows = Vec::new();
    if !q.is_empty() || !discovery.query.is_empty() {
        let mut keys = cues(q);
        keys.extend(discovery.query.keys().cloned());
        if keys.len() >= 2 {
            rows.push(Anchor {
                event: None,
                keys,
                terms: discovery.query.clone(),
                via: vec![],
            });
        }
    }
    let mut ids = BTreeSet::new();
    for item in view["decisions"].as_array().into_iter().flatten() {
        if let Some(id) = item["decision"]["event"]["id"].as_str() {
            ids.insert(id);
        }
    }
    ids.extend(task_evidence.keys().copied());
    for item in view["deferred"].as_array().into_iter().flatten() {
        if let Some(id) = item["event"]["id"].as_str() {
            ids.insert(id);
        }
    }
    if let Some(id) = view["work"]
        .as_array()
        .into_iter()
        .flatten()
        .rev()
        .find(|x| {
            x["event"]["kind"] == "handoff"
                && (a.get("target").is_empty() || x["event"]["target"] == a.get("target"))
                && (a.get("path").is_empty() || x["event"]["path"] == a.get("path"))
        })
        .and_then(|x| x["event"]["id"].as_str())
    {
        ids.insert(id);
    }
    for id in ids {
        let Some(f) = active.get(id) else { continue };
        let e = &f.event;
        let mut base = signals(e);
        if let Some(reason) = task_evidence.get(id) {
            base.extend(cues(reason));
        }
        if base.len() >= 2 || e.kind == "defer" {
            rows.push(Anchor {
                event: Some(e),
                keys: base.clone(),
                terms: Default::default(),
                via: vec![],
            });
        }
        // Looking up a named task may supply no text beyond its ID. The
        // observation can still carry the team's approved vocabulary. Treat
        // each field as a separate witness and retain the specific aliases.
        if signed(f) {
            for field in std::iter::once(e.value.as_str()).chain(task_evidence.get(id).copied()) {
                let terms = discovery.book.find(field);
                if terms.len() < 2 {
                    continue;
                }
                rows.push(Anchor {
                    event: Some(e),
                    keys: terms.keys().cloned().collect(),
                    terms,
                    via: vec![],
                });
            }
        }
        for edge in &e.links {
            if !matches!(
                edge.relation.as_str(),
                "depends" | "context" | "implements" | "explains"
            ) {
                continue;
            }
            let Some(parent) = active.get(edge.to.as_str()).filter(|p| signed(p)) else {
                continue;
            };
            let mut keys = base.clone();
            keys.extend(signals(&parent.event));
            if keys.len() >= 2 && keys != base {
                rows.push(Anchor {
                    event: Some(e),
                    keys,
                    terms: Default::default(),
                    via: vec![edge.to.clone()],
                });
            }
        }
    }
    rows
}

pub fn suggest(
    c: &Connection,
    a: &Args,
    facts: &[Fact],
    library: &[Fact],
    discovery: &crate::concepts::Discovery,
    view: &mut Value,
) -> Result<()> {
    view["lessons"] = json!([]);
    view["lessons_partial"] = json!(false);
    let request = &discovery.request;
    if facts.iter().all(|f| {
        f.event.kind != "experience" && crate::experience::window(&f.event, true).is_none()
    }) && library.is_empty()
    {
        return Ok(());
    }
    let mut text = cues(&request.positive);
    text.extend(discovery.query.keys().cloned());
    let compare_periods = text.contains("deadline.promise") && text.contains("record.retention");
    if !compare_periods && !facts.iter().any(|f| f.event.kind == "experience") && library.is_empty()
    {
        return Ok(());
    }
    let retired = retired_ids(facts);
    let obsolete = retired_ids(library);
    let active: BTreeMap<_, _> = facts
        .iter()
        .chain(library)
        .filter(|f| !retired.contains(&f.event.id) && !obsolete.contains(&f.event.id))
        .map(|f| (f.event.id.as_str(), f))
        .collect();
    let glossary = &discovery.query;
    // A reviewer may only have written "approved". Scope the original
    // observation to this task so unrelated work cannot supply extra cues.
    let task_evidence: BTreeMap<_, _> = view["team_work"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|w| w["work_state"] != "resolved" && view.get("work_via_relation").is_none())
        .filter_map(|w| Some((w["id"].as_str()?, w["proposal_evidence"].as_str()?)))
        .collect();
    let triggers = anchors(
        a,
        &request.positive,
        &active,
        view,
        discovery,
        &task_evidence,
    );
    if triggers.is_empty() {
        return Ok(());
    }
    let mut feedback = BTreeMap::new();
    let mut counters = BTreeMap::<&str, Vec<&Event>>::new();
    for f in facts.iter().chain(library) {
        let e = &f.event;
        if e.kind == "lesson-review" {
            feedback.insert(e.subject.as_str(), e);
        }
        if signed(f) && active.contains_key(e.id.as_str()) {
            for l in e.links.iter().filter(|l| l.relation == "refutes") {
                counters.entry(l.to.as_str()).or_default().push(e);
            }
        }
    }
    let mut ranked = Vec::new();
    if compare_periods {
        // Use previously established window comparisons as worked examples.
        // Never copy their sizes or their scope to the question being asked.
        let now = now();
        let (invalid, _) = crate::premise::assess(facts, &retired, &BTreeSet::new(), &now)?;
        for prior in crate::experience::windows(facts, &retired, &invalid, None, &now)? {
            if prior["state"] != "gap"
                || view["reviews"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .any(|r| r["id"] == prior["id"])
            {
                continue;
            }
            let Some(base) = prior["subject"].as_str().and_then(|id| active.get(id)) else {
                continue;
            };
            let id = hash(serde_json::to_vec(&(
                "analogy/window/v1",
                scope(a),
                &prior["id"],
                a.get("target"),
                a.get("path"),
                a.get("query"),
            ))?);
            let previous = feedback.get(id.as_str());
            let outcome = previous.map(
                |e| json!({"id":e.id,"status":e.value,"reason":e.evidence,"recorded_as":"report"}),
            );
            let via = prior["sources"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|x| *x != &prior["subject"])
                .collect::<Vec<_>>();
            let family = prior["family"].as_str().unwrap_or("unknown");
            let (need, have) = match family {
                "replay" => ("재처리", "중복 방지"),
                "evidence" => ("요청 가능 기간", "근거 보존"),
                _ => ("필요 기간", "가용 기간"),
            };
            let evidence = format!(
                "다른 업무에서 {need} {}와 {have} {} 사이에 {} 차이. 실제 사고 여부는 미확인",
                crate::delivery::duration(&prior["required_seconds"]),
                crate::delivery::duration(&prior["available_seconds"]),
                crate::delivery::duration(&prior["gap_seconds"])
            );
            let row = json!({"id":id,"source":base.event.id,"from":prior["operation"],"anchor":null,"via":via,"terms":[],
                "authority":"review-only","state":"analogy","provenance":"derived","recorded":base.recorded,"occurred":base.event.occurred,
                "signals":["deadline.promise","record.retention"],"value":"요청을 받는 기간과 근거를 조회할 수 있는 기간을 따로 확인",
                "evidence":evidence,"then":null,"possible":[],"unverified":[],"differences":[family],"counterevidence":[],
                "next":"이번 보존 기간이 이의 신청 기간을 덮는지, 원문이 없어도 쓸 수 있는 다른 근거가 있는지 확인하세요.",
                "feedback":outcome});
            ranked.push((
                (
                    previous.is_some(),
                    std::cmp::Reverse(0),
                    std::cmp::Reverse(2),
                    true,
                    base.event.id.as_str(),
                ),
                row,
            ));
        }
    }
    for f in active.values().copied().filter(|f| {
        f.event.kind == "experience"
            || (f.event.advisory() && f.event.work_state.is_empty() && signed(f))
    }) {
        let src = &f.event;
        if src.claim == "signal.alias" {
            continue;
        }
        if src
            .links
            .iter()
            .filter(|l| l.relation == "context")
            .any(|l| !active.get(l.to.as_str()).is_some_and(|ctx| signed(ctx)))
        {
            continue;
        }
        let mut keys = signals(src);
        let original = evidence(c, f)?;
        let mut from_source = discovery.book.find(&src.value);
        for (k, ids) in discovery.book.find(&original) {
            from_source.entry(k).or_default().extend(ids);
        }
        keys.extend(from_source.keys().cloned());
        if signed(f) {
            keys.extend(cues(&original));
        }
        let Some((_, anchor, matched, possible)) = triggers
            .iter()
            .filter_map(|anchor| {
                if anchor
                    .event
                    .is_some_and(|e| e.id == src.id || e.id == src.subject)
                {
                    return None;
                }
                let matched = anchor
                    .keys
                    .intersection(&keys)
                    .cloned()
                    .collect::<Signals>();
                let mut possible = Signals::new();
                if let Some(e) = anchor.event.filter(|e| e.kind == "defer")
                    && signed(f)
                {
                    // A reviewed technique may address a declared constraint.
                    // It does not clear it, even if the same term was used.
                    possible.extend(
                        src.links
                            .iter()
                            .filter(|l| l.relation == "mitigates" && e.conditions.contains(&l.to))
                            .map(|l| l.to.clone()),
                    );
                }
                if matched.len() < 2 && possible.is_empty() {
                    return None;
                }
                Some((
                    (
                        possible.len(),
                        matched.len(),
                        std::cmp::Reverse(anchor.via.len()),
                        // Retain a direct vocabulary proof on a tie. A task
                        // selected by those terms is not independent evidence.
                        anchor.event.is_none() && matched.iter().any(|k| glossary.contains_key(k)),
                    ),
                    anchor,
                    matched,
                    possible,
                ))
            })
            .max_by_key(|x| x.0)
        else {
            continue;
        };
        let counter = counters
            .get(src.id.as_str())
            .map(Vec::as_slice)
            .unwrap_or_default();
        let mut counter_ids = counter.iter().map(|e| e.id.as_str()).collect::<Vec<_>>();
        counter_ids.sort_unstable();
        counter_ids.dedup();
        let anchor_id = anchor.event.map(|e| e.id.as_str());
        let terms = matched
            .iter()
            .filter_map(|k| anchor.terms.get(k))
            .flatten()
            .chain(matched.iter().filter_map(|k| from_source.get(k)).flatten())
            .collect::<BTreeSet<_>>();
        let id = hash(serde_json::to_vec(&(
            "lesson/v1",
            scope(a),
            &src.id,
            anchor_id,
            &anchor.via,
            &matched,
            &possible,
            &counter_ids,
            &terms,
            a.get("target"),
            a.get("path"),
            a.get("query"),
        ))?);
        let prior = feedback.get(id.as_str());
        let state = if !counter_ids.is_empty() {
            "contested"
        } else if !possible.is_empty() {
            "revisit"
        } else {
            "analogy"
        };
        let response = prior.map(
            |e| json!({"id":e.id,"status":e.value,"reason":e.evidence,"recorded_as":"report"}),
        );
        let row = json!({"id":id,"source":src.id,"from":src.target,"anchor":anchor_id,"via":anchor.via,"terms":terms,
            "authority":"review-only","state":state,"provenance":if signed(f){"team-reviewed"}else{"reported"},
            "recorded":f.recorded,"occurred":src.occurred,"signals":matched,
            "value":src.value,"evidence":original,"review_reason":if signed(f){Some(&src.evidence)}else{None},
            "then":anchor.event.map(|e|task_evidence.get(e.id.as_str()).copied().unwrap_or(&e.evidence)),
            "possible":possible,"unverified":anchor.event.map(|e|&e.conditions),
            "differences":keys.difference(&anchor.keys).collect::<Vec<_>>(),
            "counterevidence":counter.iter().map(|e|json!({"id":e.id,"value":e.value})).collect::<Vec<_>>(),
            "next":check_next(src,&matched),"feedback":response});
        ranked.push((
            (
                prior.is_some(),
                std::cmp::Reverse(possible.len()),
                std::cmp::Reverse(matched.len()),
                !signed(f),
                src.id.as_str(),
            ),
            row,
        ));
    }
    ranked.sort_by(|a, b| a.0.cmp(&b.0));
    let limit = a.get("limit").parse::<usize>().unwrap_or(5).clamp(1, 30);
    view["lessons_partial"] = json!(ranked.len() > limit);
    view["lessons"] = Value::Array(ranked.into_iter().take(limit).map(|(_, v)| v).collect());
    Ok(())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Reflection {
    id: String,
    status: String,
    reason: String,
    #[serde(default)]
    previous: String,
    #[serde(default)]
    interpretation: Option<Value>,
}

// Close a review locally, scoped to the exact source and context. A report
// never changes a signed rule or the applicability of a different analogy.
pub fn reflect(a: &Args) -> Result<Value> {
    ensure!(
        a.opts.keys().all(|k| matches!(
            k.as_str(),
            "root" | "schema" | "json" | "private" | "path" | "target" | "query" | "limit"
        )),
        "current review only"
    );
    let data = input()?;
    crate::resume::check_sensitive(a, &data)?;
    let r: Reflection = serde_json::from_value(data)?;
    ensure!(
        matches!(r.status.as_str(), "useful" | "not-applicable" | "uncertain")
            && !r.reason.trim().is_empty()
            && r.reason.chars().count() <= 480
            && !r.reason.chars().any(char::is_control),
        "provide an outcome and short reason"
    );
    let mut c = open(a, false)?;
    let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let v = match r.interpretation {
        Some(proof) => crate::grounding::for_feedback(&tx, a, proof)?,
        None => query::view(&tx, a)?,
    };
    let row = v["lessons"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|l| l["id"] == r.id)
        .ok_or_else(|| anyhow::anyhow!("suggestion no longer applies to this lookup"))?;
    let last = row["feedback"]["id"].as_str().unwrap_or("");
    let id = hash(serde_json::to_vec(&(
        "lesson-review/v1",
        &r.id,
        &r.status,
        &r.reason,
        &r.previous,
    ))?);
    ensure!(
        last == r.previous || last == id,
        "review changed; check the latest report"
    );
    let event = Event {
        id: id.clone(),
        target: row["from"].as_str().unwrap().to_owned(),
        kind: "lesson-review".into(),
        claim: "reuse".into(),
        subject: r.id,
        value: r.status,
        evidence: r.reason,
        revision: r.previous,
        links: vec![Edge {
            relation: "related".into(),
            to: row["source"].as_str().unwrap().to_owned(),
        }],
        ..Default::default()
    };
    let added = insert(&tx, &event, "local-report", "")?;
    tx.commit()?;
    Ok(json!({"id":id,"added":added,"scope":scope(a),"approval":false}))
}
