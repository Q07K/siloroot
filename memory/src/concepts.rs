//! Live project vocabulary for discovery. Terms are signed data, never authority.
//! A phrase is read once, longest-first, and homonyms are rejected before use.
use crate::{intent, model::*};
use std::collections::{BTreeMap, BTreeSet};

pub type Matches = BTreeMap<String, BTreeSet<String>>;
type PhraseBook = BTreeMap<Vec<String>, Matches>;
#[derive(Default)]
pub struct Lexicon {
    phrases: PhraseBook,
    widths: BTreeSet<usize>,
}

fn words(s: &str) -> Vec<String> {
    s.split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .map(str::to_lowercase)
        .collect()
}

impl Lexicon {
    pub fn live(library: &[Fact], retired: &BTreeSet<&String>) -> Self {
        let mut book = Self::default();
        for f in library {
            let e = &f.event;
            if e.kind != "adopt"
                || !f.actor.starts_with("owner:")
                || retired.contains(&e.id)
                || e.category != "knowledge"
                || e.claim != "signal.alias"
                || !e.path.is_empty()
                || !e.conditions.is_empty()
                || e.links.len() != 1
                || e.links[0].relation != "signal"
            {
                continue;
            }
            let key = words(&e.value);
            if key.is_empty() {
                continue;
            }
            book.widths.insert(key.len());
            book.phrases
                .entry(key)
                .or_default()
                .entry(e.links[0].to.clone())
                .or_default()
                .insert(e.id.clone());
        }
        book
    }

    pub fn find(&self, text: &str) -> Matches {
        let mut result = Matches::new();
        if self.phrases.is_empty() {
            return result;
        }
        let tokens = words(text);
        let mut remaining = tokens.as_slice();
        while !remaining.is_empty() {
            let mut skip = 1;
            for &n in self.widths.range(..=remaining.len()).rev() {
                let slice = &remaining[..n];
                let entry = self.phrases.get(slice).or_else(|| {
                    let end = &slice[n - 1];
                    let noun = end
                        .strip_suffix("때문에")
                        .unwrap_or_else(|| intent::base(end));
                    if noun == end {
                        return None;
                    }
                    let mut normalized = slice.to_vec();
                    normalized[n - 1] = noun.into();
                    self.phrases.get(&normalized)
                });
                if let Some(senses) = entry {
                    if senses.len() == 1 {
                        let (name, ids) = senses.first_key_value().unwrap();
                        result
                            .entry(name.clone())
                            .or_default()
                            .extend(ids.iter().cloned());
                    }
                    skip = n;
                    break;
                }
            }
            remaining = &remaining[skip..];
        }
        result
    }

    pub fn describe(&self, e: &Event) -> Matches {
        let mut features = self.find(&e.value);
        for link in e.links.iter().filter(|l| l.relation == "signal") {
            features.entry(link.to.clone()).or_default();
        }
        features
    }
}

/// One query plan per snapshot. Never read another scope or re-use a glossary
/// from a newer revision. Its matches feed only candidate and lesson lookup.
pub struct Discovery {
    pub request: intent::Request,
    pub book: Lexicon,
    pub query: Matches,
}
impl Discovery {
    pub fn new(request: intent::Request, library: &[Fact], retired: &BTreeSet<&String>) -> Self {
        let book = Lexicon::live(library, retired);
        let query = book.find(&request.positive);
        Self {
            request,
            book,
            query,
        }
    }
    pub fn proof(&self, e: &Event) -> Matches {
        if self.query.len() < 2 {
            return Matches::new();
        }
        let mut matches = self.book.describe(e);
        matches.retain(|signal, terms| {
            let Some(aliases) = self.query.get(signal) else {
                return false;
            };
            terms.extend(aliases.iter().cloned());
            true
        });
        matches
    }
    pub fn aligned(&self, e: &Event) -> bool {
        self.proof(e).len() >= 2
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_nested_or_ambiguous_phrase_cannot_count_as_two_conditions() {
        let mut book = Lexicon::default();
        for (key, meaning) in [
            ("실내", "location"),
            ("실내 습도", "humidity"),
            ("수증기", "steam"),
            ("수증기", "vapor"),
        ] {
            let key = words(key);
            book.widths.insert(key.len());
            book.phrases
                .entry(key)
                .or_default()
                .entry(meaning.into())
                .or_default();
        }
        let found = book.find("실내 습도랑 수증기");
        assert_eq!(found.keys().collect::<Vec<_>>(), ["humidity"]);
    }
}

/// Catalog and resolver must see the same set of active reviewed versions.
/// Include the full records (also exceptions outside the first page), not
/// just the title that happened to win the sample selection.
pub struct Catalog {
    pub revision: String,
    pub live: Vec<Fact>,
    pub signals: BTreeSet<String>,
}

pub fn catalog(c: &rusqlite::Connection, a: &crate::Args) -> anyhow::Result<Catalog> {
    use crate::db::{filtered, retired_ids, setting};
    let at = now();
    let facts = filtered(c, &at, &at, Some(&[]))?;
    let retired = retired_ids(&facts);
    let revision = hash(serde_json::to_vec(&(
        "catalog/v1",
        a.root.to_string_lossy(),
        setting(c, "team")?,
        setting(c, "owner")?,
        facts
            .iter()
            .filter(|f| f.actor.starts_with("owner:") || f.event.kind == "experience")
            .map(|f| &f.event)
            .collect::<Vec<_>>(),
    ))?);
    let live = facts
        .iter()
        .filter(|f| {
            !retired.contains(&f.event.id)
                && f.actor.starts_with("owner:")
                && matches!(f.event.kind.as_str(), "adopt" | "defer")
        })
        .cloned()
        .collect();
    let signals = crate::learning::signal_names(c, &facts, &retired)?;
    Ok(Catalog {
        revision: revision[..24].to_string(),
        live,
        signals,
    })
}

pub fn caption(e: &Event) -> String {
    let mut title = e.value.split_whitespace().collect::<Vec<_>>().join(" ");
    if let Some((i, _)) = title.char_indices().nth(80) {
        title.truncate(i);
        title.push('…');
    }
    title
}

// Deliberate second lookup for a host that understands a paraphrase. Never
// run on every prompt or include archived, imported or private records.
// A hint has no approval effect. Re-open its scope for an actual decision.
pub fn topics(c: &rusqlite::Connection, a: &crate::Args) -> anyhow::Result<serde_json::Value> {
    use anyhow::ensure;
    use serde_json::json;
    ensure!(
        a.cmd == "recall"
            && a.opts.keys().all(|k| matches!(
                k.as_str(),
                "action" | "root" | "schema" | "json" | "limit" | "query" | "cursor"
            )),
        "current shared topic hints only"
    );
    let limit = if a.has("limit") {
        a.get("limit").parse::<usize>()?
    } else {
        10
    };
    ensure!((1..=30).contains(&limit), "limit must be 1..30");
    let tx = c.unchecked_transaction()?;
    let Catalog {
        revision: catalog,
        live: facts,
        signals,
    } = catalog(&tx, a)?;
    tx.commit()?;
    let q = a.get("query").to_lowercase();
    let terms = words(&q);
    let mut scopes = BTreeMap::new();
    for f in &facts {
        let e = &f.event;
        let kind = if e.claim == "signal.alias" {
            "vocabulary"
        } else if e.kind == "defer" {
            "held"
        } else if !e.work_state.is_empty() {
            "task"
        } else if e.advisory() {
            "knowledge"
        } else {
            "rule"
        };
        let title = caption(e);
        let mut score = 0;
        if !terms.is_empty() {
            let body = format!("{} {} {} {}", e.target, e.path, e.claim, e.value).to_lowercase();
            score = terms.iter().filter(|w| body.contains(w.as_str())).count();
            if score == 0 {
                continue;
            }
        }
        let entry = scopes.entry((&e.target, &e.path, kind)).or_insert((
            0,
            0,
            title.clone(),
            &e.id,
            Vec::new(),
        ));
        entry.1 += 1;
        let mut alternate = (title, &e.id);
        if score > entry.0 || (score == entry.0 && e.category != "exception") {
            entry.0 = score;
            std::mem::swap(&mut alternate.0, &mut entry.2);
            std::mem::swap(&mut alternate.1, &mut entry.3);
        }
        if entry.1 > 1 && entry.4.len() < 2 {
            entry.4.push(alternate);
        }
    }
    let mut rows = scopes.into_iter().collect::<Vec<_>>();
    rows.sort_by_key(|(_, entry)| std::cmp::Reverse(entry.0));
    // A cursor is valid for one ordered catalog and filter. Do not silently
    // skip a row after a withdrawal or repeat a result from a previous page.
    let key = hash(serde_json::to_vec(&("topics/v2", &catalog, &q, &rows))?);
    let start = if a.has("cursor") {
        let (prev, index) = a
            .get("cursor")
            .split_once('.')
            .ok_or_else(|| anyhow::anyhow!("invalid topic cursor"))?;
        let n = index.parse::<usize>()?;
        ensure!(
            prev == key && n > 0 && n < rows.len(),
            "topic list changed or cursor invalid, restart lookup"
        );
        n
    } else {
        0
    };
    let end = (start + limit).min(rows.len());
    let partial = end < rows.len();
    let next = partial.then(|| format!("{key}.{end}"));
    let items = rows
        .into_iter()
        .skip(start)
        .take(limit)
        .map(|((t, p, k), (_, count, title, id, others))| {
            let mut row =
                json!({"target":t,"path":p,"kind":k,"count":count,"sample":title,"source":id});
            if !others.is_empty() {
                row["also"] = json!(
                    others
                        .iter()
                        .map(|(s, id)| json!({"source":id,"sample":s}))
                        .collect::<Vec<_>>()
                );
                row["more_in_scope"] = json!(count > 1 + others.len());
            }
            row
        })
        .collect::<Vec<_>>();
    Ok(
        json!({"build":crate::BUILD,"scope":"shared","authority":"discovery-only","catalog":catalog,"partial":partial,"next_cursor":next,"topics":items,
        "signals":signals.iter().take(32).collect::<Vec<_>>(),"signals_partial":signals.len()>32,
        "next":crate::grounding::GUIDE}),
    )
}
