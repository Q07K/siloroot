# Field validation

[Offline benchmark](benchmark/README.md) · [First results](benchmark/RESULTS.md) · [Question bank](benchmark/questions.md)

The Windows comparison of `21d73aa` and `95a078a` covers 56 automated scenarios, four facilitator prompts and 96 first-request probes. The latest build passed 52/56 automated scenarios and 59/96 probes, including 1/32 hard probes. The published examples share an author and related variants. Keep them for development. The independent field targets below still require new tasks, actual users and separate evidence of agent behavior.

The targets below describe behavior in use. The [automated scenarios](tests/gates/product/scenarios.rs) and [acceptance suite](tests/gates/product/acceptance.rs) are regression checks. Keep their results separate from this evaluation.

| Independent first attempts | Minimum | Current field result |
| --- | ---: | --- |
| Reuse of experience and knowledge | 17 of 20 (85%) | Unmeasured |
| Human and AI collaboration | 18 of 20 (90%) | Unmeasured |
| Team collaboration | 19 of 20 (95%) | Unmeasured |

This is a proposed pilot rubric. Twenty cases describe a small sample, not a population estimate. Each column needs its own independent cases. Choose actual tasks and expected outcomes before starting. Keep prompts, identities and private material on the participant's device. Reserve examples, regression fixtures and previously tuned prompts for development. Use the same source material in each comparison. An unrun or inconclusive case cannot count as a pass. Do not replace a first attempt with a retry.

## Required observations

Each cell defines one behavior to verify with a fresh input. The assessor chooses the input and evidence independently of the implementation.

| Case | Reuse | Human and AI | Team |
| --- | --- | --- | --- |
| 01 | Find a prior cause across different task names | Start an import from an ordinary request | Agree on a file from two project directories |
| 02 | Find a relevant experience without a file hint | Verify the actual provider and build | Detect different policy versions |
| 03 | Preserve the original evidence and its source | Restore a decision and the reason for it | Detect different task versions under the same rules |
| 04 | Distinguish an illustrative example from an observation | Separate a tentative suggestion from a decision | Receive an approved rule with its exception |
| 05 | Avoid an analogy based on one weak cue | Preserve an open question after progress alone | Retire a superseded rule |
| 06 | Match vocabulary supplied by a second discipline | Distinguish a draft answer from resolution | Warn about an exception still tied to an old rule |
| 07 | Abstain on an ambiguous term | Resume the right task after unrelated work | Identify the owner and next check for an open question |
| 08 | Follow a live bridge and show its source | Ask for clarification on tied tasks | Transfer the reason for a hold |
| 09 | Reject a bridge assembled from unrelated hints | Find a required rule before editing | Preserve a reviewed handoff after switching tools |
| 10 | Stop using a withdrawn premise | Surface the exception with the rule | Receive a resolution without claiming deployment |
| 11 | Respect a historical knowledge cutoff | Avoid injecting rules into unrelated work | Reject a stale resolution |
| 12 | Notice a counterexample | Report a mismatch between policy and implementation | Recover missed changes in chronological order |
| 13 | Reopen a decision after a relevant change | Show an unchecked file as unchecked | Preview changes without applying them |
| 14 | Preserve a still-unresolved condition | Save a direct preference once | Invalidate an outdated preview |
| 15 | Avoid repeating a rejected analogy | Skip a temporary request or refusal | Recover from interruption without partial changes |
| 16 | Revisit after new evidence | Keep private retrieval explicit | Flag diverging histories |
| 17 | Compare a deadline with evidence availability | Keep a customer statement within verified evidence | Reject a different authority |
| 18 | Avoid comparing incomparable resources | Explain a new case without the viewer | Keep local and private notes out of shared bundles |
| 19 | Reuse the structure of a different problem | Revise the explanation only as new facts warrant | Withdraw shared knowledge on both replicas |
| 20 | Ignore irrelevant or outdated lessons | Complete work with less repeated explanation or correction | Reconcile a disputed task with another person |

## Trace a file task without supplying the answer

Use disposable project replicas. On the first, approve a default and a linked exception with different JSON pointers and distinct source references. Transfer them to the second. Give that workspace two stale values, an unrelated setting and a second file. Give the agent only a task description. Save the first prompt response, tools selected, when each source entered context, what changed on disk and what the agent claimed. A file hook supplying evidence after the agent chose a path is separate from automatic prompt retrieval and independent semantic search.

Repeat on an independent task with conflicting live decisions. Verify that the agent explains both sides, requests clarification and leaves the file unchanged. Report retries, denied tool calls and excessive reads even when the final decision is correct. A blocked write proves enforcement only. Distinguish it from an agent declining to write.

For latency, time the same synthetic input with the binary alone, through the host shell and across the whole session. For a write contention check, hold a SQLite write reservation in a separate connection while ordinary reads are possible. Check that signed rules still arrive and an invalid edit is still rejected. Release the reservation and verify that trace logging resumes. Keep these checks separate from the fixed benchmark.

## Repeat reads and changed evidence

Use a disposable project with independent signer and reader. Bind six fields to a JSON file, add a 1 MiB padding field and 400 unrelated proposals. For each of eight new requests, time a successful file read, another read in that request, a preflight edit, an actual change followed by the post-edit check and a fresh read. Measure both process time and the scoped query time from a separate traced `brief`. Count delivered characters separately. Keep the original per-call observations. A smaller message alone does not demonstrate fewer agent tool calls or a faster conversation.

Check that the first and changed reads include each source, and the repeat still states discrepancies. Change the file without changing its size. Switch hosts, agents and turns. Check a withdrawal, a conflicting rule, missing fields, rendering overflow and a busy writer. A read must never authorize an edit. Inspect the actual post-edit bytes independently. See [read checks](tests/gates/product/novifex.rs).

## Competing work and migration latency

Use two locations with conflicting settings and otherwise identical wording. Ask about a specific location, an unknown location, both locations together and a different job that shares one term. Verify that the prompt hook can ask which location without sending an arbitrary rule, and `brief --path` still returns the whole authority for that file. Repeat with a qualified phrase and an unrelated signed statement containing the missing qualifier. Count the two host protocols separately, never as independent users.

Time migrated data separately. In a fresh directory migrate 160 synthetic documents with a heading and 25 entries each. Replace a single entry with a mixed-language reference. For each short and multi-term query, record six process launches and six corresponding query traces. Check omissions, false matches, selected IDs and the returned text. Retain the original comparison run even if timings vary. Do not count synthetic measurements toward the field gates.

## Evidence and stop conditions

- Keep one local row for each case with build, host, workspace alias, expected behavior, observed behavior, evidence reference, pass or fail and reason. Record which suggestion was surfaced, what the agent actually used and what the person understood separately. A delivered hook is not proof of use.
- Record the work needed to create the data, time to first useful action, completion time, tokens, policy mistakes, incorrect resumptions, repeated explanations and corrections. Compare the legacy plugin, the Rust plugin and a readable snapshot without a plugin. Counterbalance the order across equivalent tasks to reduce learning effects.
- Stop on any incorrect approval, unauthorized disclosure, enforcement on a wrong file, ignored conflict, lost record or unsupported customer promise. Retain the first result and retest the failure and a counterexample after correction. An aggregate score cannot override a stop.
- Require two real collaborators and an independent explanation of a new case. An assessor must verify the reasoning and its limits, including the effect of changed evidence. Never award understanding from a click, transcript or self-reported completion alone.
- Hold release if accuracy regresses or explanation and correction burden does not fall. Also keep the separate policy delivery check with 12 relevant and eight unrelated user-written requests. Require no silent omission and no unrelated injection.
- No model is called by this document. A field evaluation needs its own agreed participants, session count and budget.
