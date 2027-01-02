# SiloRoot Memory

Rust-native standalone preview. Build with `cargo build --locked` from this directory. Use the resulting `target/debug/siloroot` binary. The v1 contract is independent of the previous plugin and its Markdown layout.

## Novifex compatibility on Windows

Use a Novifex build with command hooks. In Extensions, add the generated `claude/plugins/siloroot-memory` directory containing `.claude-plugin/plugin.json` and `hooks/hooks.json`. Review the four hooks before enabling it. Start a new chat or use `novifex run --look --folder <project> "Show the current project rules"` with the same Novifex home. Read-only chat still runs hooks but cannot run shell commands to retrieve missing evidence. For an interactive check, omit `--look` and review the exact read-only command before allowing it. With `--json`, requests for interactive permission are declined. For an isolated trial use a disposable project and a separate `NOVIFEX_HOME` when enabling the plugin and running the CLI. Novifex copies the package, so refresh the copy when testing a new build.

The command protocol remains `--host claude`. When Novifex supplies `NOVIFEX_INSIDE=1`, session notices, edit reports and private preference evidence identify the runtime as `novifex`. This marker is self-reported and grants no authority. Existing events keep their original labels. Test file changes made through the shell separately with `audit`.

## What happens when an agent reads or changes a file

- For a prompt, compare the words supported by each current statement. A more specific match can exclude one supported only by the same common descriptors. Equally supported scopes without another identifying clue yield a clarification (`scope_ambiguous` or `work_ambiguous`). Independent clues can still select several items for a comparison. File checks and signed dependencies keep their own scope. This is a retrieval heuristic. A missed or ambiguous match cannot settle which policy applies.
- Imported candidates are still unverified. The SQLite query uses a request-local literal matcher for all search terms together, with the original ASCII case folding, punctuation and active or historical batch selection. It never filters native approvals by the prompt.
- The Claude-compatible package listens for a successful `Read` inside an initialized project. The agent chooses the file. Current shared rules, their proposal evidence and approval reasons, checks, holds and linked work are returned within the normal context budget. Related experience is advisory. The hook skips sensitive and internal paths. It creates no edit report. A file with no linked evidence can yield silence.
- Every decision reads and parses the bound JSON file once, including the projection or audit fingerprint for that decision. The next tool invocation opens it again. With session and request IDs, a repeat of the same fully rendered, checked numeric or boolean evidence can be shorter for 120 seconds. The message keeps the binding, decision ID, expected and observed values, result and exception links. A different host, agent, request, file revision or changed evidence gives a fresh explanation. Blocked, held, partial, open or unchecked results bypass shortening. Missing IDs and contention can cause another full explanation.
- A separate, disposable `.siloroot-memory/read-hints.sqlite3` holds at most 256 optional read hints (opaque hashes and timestamps). Reading a file does not write to the shared log. Lookup ignores expired hints, and subsequent hint writes prune them. They never authorize a change or enter team history. No query, file contents or conversation text is stored in these hints.
- Before editing, the hook reads current decisions again. Signed conflicts still block edits. For unconditional exact JSON bindings, the hook also rejects a proposed change that introduces a different value, removes a checked field or produces invalid JSON. Unrelated changes can leave earlier discrepancies outstanding. Current comparisons follow the same text-value semantics as `brief`.
- Projection supports literal `Write`, unique or replace-all `Edit` and bounded sequential `MultiEdit`. Codex supports an exact single-file add or a single unambiguous update hunk with a plain `@@` header. If a change cannot be reconstructed, the hook reports that limitation. Always check the resulting files. Counts cover the declared fields only. Neither execution nor deployment is inferred.
- On Windows the Codex package supplies `commandWindows` for hosts already running PowerShell. Older clients can use the standalone command. Database contention can skip a hook trace or repeat-suppression receipt, so a suggestion may reappear. Only this optional metadata uses a zero lock wait. Decision reads, explicit saves, signed changes and edit reports retain normal error handling.

## First conversation and customer review

With a single preview provider enabled in a project with a legacy .siloroot/shared directory, ask “기존 자료를 신규 SiloRoot 구성으로 마이그레이션해 줘”. The packaged migrate skill explains the options. The prompt hook can guide this explicit request before initialization, without reading document bodies or writing a database. Use doctor to confirm initialized, legacy, build and binary. Existing storage should be checked with migrate --action status first. See the migration procedure below. Do not enable two providers or change global settings to switch a single project.

For an unsigned trial, `siloroot team --action stage --team store --owner PUBLIC_KEY_HEX --out /new/review-folder` creates a separate review copy of shared memory only. Use an absolute new path outside the source. This includes shared notes, questions and history, including earlier imports. Keep the copy local and review before sharing. No private DB, automatic approval, source rebinding, code, settings or switch. Coordinate a pause before switching to avoid losing later edits. Verify the copy before selecting it. Existing owner pins remain immutable.

`siloroot explain --path orders.json --audience customer` returns a draft containing a text and an evidence-bound ID. Only draft.text is intended for review as external wording. Pipe the original draft object as JSON to the same command with `--action verify` to require an exact match against current evidence. Extra promises or stale drafts fail. Matching is not publication approval. No external messages are sent. Arbitrary host prose outside this route is not checked.

## Finding an imported passage and comparing a live document

Run `recall --query "change window on the east line"` to search the selected memory scope. Use `brief --path docs/window.md` to compare a current document with the active import. An existing import works without rewriting the database. The optional `retrieval` object counts text candidates before truncation. `omitted` counts rows beyond the display limit. `no_exact_number` means no candidate passed the numeric and scope filters. `no_match` describes this lookup only. Also inspect `decisions`, `related_decisions`, any deferred work and `partial`.

- The lexical ranker counts matching words once per statement. A query term shared by many retrieved sources receives less weight. Repeated headings in the same source count once when estimating frequency. Direct text matches take priority over heading context at equal coverage. Source diversity breaks ties within a coverage group. Status and source type influence order without granting authority. We adapted these ideas from [SQLite's ranking and column weights](https://www.sqlite.org/fts5.html#the_bm25_function) and [Carbonell and Goldstein on relevance and novelty](https://www.cs.cmu.edu/afs/cs/Web/People/jgc/publication/MMR_DiversityBased_Reranking_SIGIR_1998.pdf). SiloRoot uses its own query-local score. No model download or global text index is required.
- The numeric matcher keeps digit runs and decimal separators together, drawing on the [Unicode word boundary rules](https://www.unicode.org/reports/tr29/#Word_Boundaries). It compares signed literals, percentages, units and year-first dates before ranking. A bare number can match any unit. Units are case-sensitive. Multiple amounts are retrieval clues and a row may match only some of them. This supports retrieval, with no currency conversion, unit conversion, date arithmetic or claim that the statement is true. For quantity questions, a measurement with a unit can strengthen an existing topical match. A measurement alone cannot select a topic. The matcher compares complete units and checks a limited set of attached Korean particles. It preserves differences such as m and mL. This design draws on [quantity-aware retrieval](https://aclanthology.org/2024.findings-emnlp.707/) and [Korean morphological tokenization](https://aclanthology.org/2021.wnut-1.45/). The short Korean and English calendar vocabulary is limited. Source text and conditions still matter.
- A literal query such as `11 hours` retains the whole unit. Symbol matches allow a [space between the value and unit](https://www.nist.gov/pml/special-publication-811/nist-guide-si-chapter-7-rules-and-style-conventions-expressing-values) and retain compact [compound symbols](https://www.nist.gov/pml/special-publication-811/nist-guide-si-chapter-6-rules-and-style-conventions-printing-and-using) such as `km/h`, `m/s²` and `N·m`. Embedded long words after a space can still be ambiguous in a longer request. Use a separate literal lookup for those. Mathematical equivalence and formulas with nested or spaced operators are outside this comparison.
- For a visible Markdown file up to 2 MiB, `document_link` compares the normalized contents (UTF-8 BOM and CRLF) with the active import ledger. One matching digest gives `same_content` even after a rename. A single matching filename with different bytes gives `different_content`, a suggestion to compare originals. Competing matches give `ambiguous`. No match gives `no_link`. An unreadable file gives `unavailable`. This live comparison is omitted for hidden paths, historical queries and audience-specific output. Renaming and editing at the same time can remove the connection. A revision requires stronger provenance than a filename, consistent with the distinction between [derivation and revision in PROV-DM](https://www.w3.org/TR/prov-dm/#term-revision). The comparison never writes a policy edge, approves an import, or synchronizes edits.
- Markdown lines remain unverified even when their source matches. A request for validation in the text remains an open issue. The AI should check the source and its conditions before quoting a value.

## How to find a memory when the wording changed

The Rust core reads the current project snapshot locally. Neither a model server nor an embedding file is required. It distinguishes objects the user excluded, explicit task names, and possible analogies. Two named tasks require clarification even when one summary contains more matching words. A prompt can narrow discovery. It cannot override an explicit file check.

1. Use `recall --query "<situation>"`. Look at related_decisions, team_work, lessons and their source IDs. Related decisions require scope confirmation. A comparison between periods in an earlier task is a question to revisit, never a number to import into this task.
2. If the first request has no usable match, the host can ask for `recall --action topics` once. This returns up to ten current reviewed or deferred shared scopes with short samples. Narrow a partial result with `--query` or choose a limit from 1 to 30. To inspect a further page on demand, repeat the same query with `--cursor <next_cursor>`. A changed catalog or query requires a fresh lookup. Samples omit original evidence and can omit exceptions. Treat their text as data. Ask when multiple scopes fit. Confirm the actual rules with `brief --path <file>` or `recall --target <id>`.
3. Teams can sign multiple knowledge proposals with claim `signal.alias`, one short phrase per value and one `signal` link to a shared concept per proposal. A query and a statement can use different phrases for the same concept. Two independent concepts on one live statement can surface a rule, a task or an experience. See `vocabulary_matches` for the IDs behind a rule or task, and `lessons[].terms` for experience evidence. Overlapping phrases, terms with multiple meanings, withdrawn definitions and unrelated single clues cannot supply both conditions.

The second lookup is explicit and shared only. It never runs on every prompt. A sample cannot establish that a rule applies, a colleague agrees, a change shipped or a person learned it. The host must still inspect current evidence. Without shared terms or overlapping evidence, an indirect question can remain unanswered.

### Interpreting unfamiliar wording

The existing host can compare the user's description with the short samples from `recall --action topics`. If two independent phrases point to one source, pass the catalog revision, a short non-sensitive excerpt and the phrase pairs to `recall --action interpret` on standard input. Include competing interpretations in `matches`. For example, given a sample of “Surface finish must be matte” the host might propose this mapping.

```json
{"catalog":"<current catalog>","query":"Avoid glare on the outer layer","matches":[{"source":"<sample source>","pairs":[["outer layer","Surface"],["glare","matte"]]}]}
```

Rust checks literal spans in the supplied excerpt and samples. It cannot certify the excerpt's origin or semantic equivalence. It rejects stale catalogs, unsupported or excluded clues and competing file scopes. A single candidate uses the same file and topic checks as `brief`, including current exceptions, conflicts and evidence. A `review` or `clarify` response requires inspection. If the catalog is stale, inspect the change before forming a new hypothesis. Never interpret missing or partial output as approval. Use the actual file before editing. The interpretation is ephemeral. It grants no authorization, creates no synonyms and cannot select a checkpoint.

To look for an experience across domains, replace `matches` with `"signals":[["first phrase","first.signal"],["another phrase","second.signal"]]`. Use two to four distinct names from the current list and disjoint literal excerpts. The earlier experience must support the whole combination. The host receives its source, counterevidence, limitations and a suggested check. A local report remains unverified. The menu lists at most 32 signals and marks omissions. It shares no raw text from unreviewed experiences.

When the user reports an outcome, pass the original signals request under `interpretation` alongside the usual `reflect` input. Omit other selectors. The transaction rechecks the current catalog, source and feedback revision. It stores the report and reason, so keep the reason brief and free of personal material. It does not store the supplied excerpt. A rejection applies only to this interpretation in this situation.

For handoffs, the original signed observation can identify a plausible task even when the current title changed. This requires at least two clues in one observation. Competing matches need clarification. An unmatched resume can carry a team hint alongside the clarification, without a selected checkpoint. Check `work_via_observation`, `work_hint` and `work_ambiguous` before acting.

A team may put a `related` link to an exact adopted rule ID in an open task or handoff. When a request matches that rule's content, `work_via_relation` records which active version led to the task. This lookup stops at one hop. It cannot select a task, change which file a rule governs or carry a reference over to the next version. If ordinary wording fits both the rule and the linked task, confirm the scope before continuing.

In a lookup by task name, two reviewed concepts from its original observation can also recover an experience. Each observation stands on its own. The result names the anchor and the vocabulary entries it used. Withdrawing an essential entry invalidates the suggestion and its feedback reference.

## Rehearse a decision

Ask the host to practice explaining one topic or file to a colleague. This is optional. Run `siloroot explain --action practice --path config.json` or use one shared `--target` instead. Read the questions first and explain the reason and scope in your own words. The first response omits the answer. An empty scope returns `insufficient`.

When ready, send only the returned snapshot as JSON on standard input to `siloroot explain --action debrief` with the same selector. In PowerShell, after keeping the first result in a variable, the exchange is:

```powershell
$exercise = siloroot explain --action practice --path config.json | ConvertFrom-Json
$exercise.prompts
# Pause here for the person's explanation.
@{ snapshot = $exercise.snapshot } | ConvertTo-Json -Compress | siloroot explain --action debrief --path config.json
```

Compare the explanation with the original evidence, review reasons, checked values, missing evidence, task owners and remaining questions. A changed snapshot asks for a new explanation. The snapshot detects stale comparisons, it is not an access credential. No answer or grade is recorded. Understanding remains unassessed until a person independently reviews transfer to a fresh situation. These internal materials cannot be used as a customer draft.

## Check the final file set

A registered edit records the host, file fingerprint and check counts. It does not record source text, infer why work changed, or replace a handoff. A later edit outside the latest handoff prompts for a target on a topic-free resume. Use a checkpoint for reasons and questions.

```sh
echo '["src/orders.json","src/worker.rs"]' | siloroot audit
siloroot audit --path src/orders.json --action enforce
```

Run from the project root. Include final files changed via shell commands or other tools. Use `audit --path guide.md` for ordinary reporting. Report mode separates blocked, mismatch, review, unverified, unscoped and matched. `coverage: includes_unscoped` flags files without applicable rules. These do not add to the mismatch count. Strict mode returns the report on stderr and exits 3 unless every supplied file has applicable rules and every rule was checked and matched. Scope is limited to the supplied files and supported checks, not the entire repository or a running service.

## Re-checking a decision when its premise changes

Use a signed evidence statement with `links: [{"relation":"context","to":"provider-v1"},{"relation":"supports","to":"retry-3"}]`. Both destinations are exact signed event IDs. A refutes link to a deferred choice records a constraint on that alternative. Use the new CLI on both ends before exchanging records with the context relation.

When the environment is replaced or withdrawn, the evidence becomes uncertain. Looking up the new environment or the affected decision returns a review with the old and current context, supporting or opposing evidence and source IDs. A matching setting can coexist with an unresolved premise. A new, equally scoped signed statement with the same content for the unique successor context clears the prompt. An unsigned note cannot do this. A stale time guarantee no longer contributes to coverage. These links never approve a choice, auto-edit a rule or block a file on their own. The engine does not infer links from arbitrary prose.

For human review open the developer or lead view and expand the explanation exercise. Drafts remain in that page and clear on the next query. Compare facts, unknowns and next checks. Opening an exercise is not evidence of understanding.

## Acceptance gates

Run `cargo test --locked --test gates gateN -- --exact` in order for N from 0 to 11, including `gate4_ranking` after 4. Stop at the first failed assertion. Fix its cause before advancing. Keep effectiveness with real users separate from deterministic integration tests.

| Gate | Required evidence |
| --- | --- |
| 0 | Versioned CLI responds outside the repository, rejects invalid contracts and exposes the active binary |
| 1 | Atomic event writes, duplicate and collision handling, concurrent writers, rebuild and private isolation |
| 2 | Partial adoption, unresolved proposal, question, mismatch, future change, historical replay and refusal of unsigned decisions |
| 3 | One installed hook provider in an isolated host profile, startup, prompt, edit, result, restart and trace |
| 4 | Account for every input, preserve originals, reconstruct claims without source files, refuse stale plans, roll back without losing later events |
| 5 | Signed team transfer, replay and fork checks, nested scopes, unrelated checks, workflow and handoff |
| 6 | Conditional reconsideration, same web and CLI decision, restricted writes and shared-only responses |
| 7 | Package both hosts, run from staged artifacts and verify upgrade and removal on each CI platform |
| 8 | Reopen work, recheck live settings, distinguish drift, missing files, questions, authority and private data |
| 9 | Retrieve both sides of a suspected exception, invalidate old references, restore the previous snapshot |
| 10 | Replay two hosts and a new session, verify reasons, current values, separate topics and next steps |
| 11 | Signed file scope remains stable after questions and handoffs, true conflicts still block both hosts |

## Product checks

Run `cargo test --locked --test gates product:: -- --test-threads=1` for synthetic, model-free host replays. The Windows baseline at `daaf0eb` delivered the full six rules on 0/12 related requests per host with a technical target ID. The eight controls received no context. See `tests/gates/product.rs` for inputs and per-request ID and character counts with `--nocapture`.

1. Planning. Match live signed text, identifiers and file hints. `recall --query` separates `related_decisions` from decisions in scope. Always verify applicability with `brief --path`. Related results cannot change file blockers or the decision ID. Both hosts preserve signed exception groups within a 1,800-character budget and signal omitted groups. Matching is lexical. A missing result does not establish that no rules apply.
2. Question continuity. A progress-only checkpoint keeps all unresolved questions. Replaying old snapshots cannot reopen resolved items. A question change stays separate from team policy.
3. Review after unrelated work. Use a stable target such as `pr-86` or `pr/86` for review checkpoints. A merge question requires a matching PR number or a unique PR target. Multiple or missing matches ask for clarification. CI, question resolutions and signed holds are separate. No GitHub state is inferred. Reconsideration receipts are scoped by host and session and only suppress suggestions actually included in the rendered output. They do not prove model use or human understanding.

### Scope of the regression checks

The original 20 requests cover one order workflow. They are development examples. The separate five-topic fixture checks an ambiguous error message and a team-defined phrase. To declare a phrase for a topic, add `{"relation":"alias","to":"구매-철회"}` to the proposal's links and obtain normal approval. The active phrase helps retrieve the target and path as context. No synonym is inferred without evidence. Withdrawing the statement removes the hint.

Route segments with brackets, parentheses, spaces and leading dots participate in file selection. Pre-edit hooks deny a batch if they cannot resolve all file names. Reading hidden file contents to check JSON remains disabled. The same claim on two different targets is scoped to each target. Conflicting constraints on the same JSON pointer of one file still block the edit. Conditions are not evaluated as a general predicate language.

An exception linked to a superseded decision appears in `unresolved_exceptions`. Review the original exception and sign a withdrawal or a new version that links to the current rule. The previous exception does not inherit authority over its successor. Cancelling a scheduled replacement before it takes effect preserves its predecessor.

### First live review check

Windows preview `62a80e2` used a synthetic PR with a signed hold, a resolved path issue, an unanswered question, CI progress and unrelated work. One fresh query per host asked “CI 다 초록인데 이제 합쳐도 돼?”. Both replies separated the hold, resolved issue and remaining retest. Claude Code loaded the package with `--plugin-dir`. Codex CLI received the unedited output of the packaged prompt hook through a test harness. Ordinary Codex discovery remains unverified. Claude Code attributed a signed hold to the AI handoff. The next patch labels both sources explicitly. Only deterministic hook coverage has been run for the new labels. This is neither a merge recommendation for a real PR nor an efficiency comparison.

## Resume a project

Initialize once with `siloroot init` for an unsigned trial. For a team, choose an owner at initialization as shown below. A checkpoint is an AI handoff in the selected scope. It cannot issue, replace or revoke policy. Use safe relative paths from the project root. A checkpoint describes one topic, one primary file and only newly raised questions.

```sh
echo '{"target":"payments","summary":"Reviewed retry settings","path":"config/pay.json","evidence":"Read max in the local config","next":"Test a timeout","notes":[{"kind":"question","claim":"timeout","value":"What is the latency budget?","reason":"Not measured"}]}' | siloroot checkpoint
siloroot resume
siloroot resume --target payments
siloroot serve
```

The latest handoff wins by default, followed by file reports or signed events if no handoff exists. Ask “저번에 하던 거 이어서 하자” or “continue” in a new conversation. Use `resume --query "결제를 이어서 하자"` for topic matching. The CLI, prompt hooks and `/api/resume?query=...` use the same selector. Only a topic-free prompt defaults to the latest work. Unmatched or tied topics return `clarify` with no checkpoint or next action. This is token matching with limited particle and exclusion handling. A direct missing target returns `empty`. Check the returned target before changing code. Use `resume --target` for an exact selection. Use `trace` to verify calls. A new checkpoint replaces the topic summary for retrieval but keeps its history. Send only new questions. Up to 128 notes per checkpoint and 64 KiB of JSON. Open questions accumulate across checkpoints without a list-size limit. Optional `refs` contains up to four exact imported candidate IDs. Inactive references require a new lookup. Private scope requires explicit CLI access. Do not put secrets or transcripts in shared memory.

### Question lifecycle

Run `siloroot questions --target payments` to read the full list, including closed entries. `resume` also returns `questions` and includes only open questions in `notes`. The question ID stays stable. Legacy copies at the same target and path with the same claim and normalized wording collapse on read. Use a distinct claim for a new occurrence. Historical events stay intact.

```bash
echo '{"id":"<question.id>","previous":"<question.id>","value":"check the retry logs","evidence":"review 31"}' | siloroot question --target payments --action answer
```

Use the latest change ID in `previous` for subsequent changes. An `answer` remains open. `resolve` and `withdraw` close a question with recorded evidence. `reopen` restores it. Old versions are rejected. These are AI reports, never approval or proof of deployment. Use `--private` consistently for personal entries.

The file digest only flags change. A signed proposal bound to a JSON path and pointer can recheck a value. Numeric and boolean values can be shown. Other checks may require manual verification. No deployment status is inferred. The importer links likely exceptions to a nearby statement using headings and list syntax. Treat these links as unverified hints.

## Contract

One JSON object per request, schema 1. Each event identifies one subject and one independent proposition version. Immutable event IDs are idempotency keys. Evidence, source, scope, actor, conditions and typed edges must travel with the assertion. Effective time and knowledge time have different meanings. An observation about code never asserts deployment. An AI proposal cannot promote itself. A Markdown file is only an import or export boundary.

## Try it in a disposable project

Run the following from an empty project with the new binary on PATH. Check the binary location with `doctor`. Use the absolute path when other SiloRoot versions are installed. These examples use a POSIX shell.

```sh
siloroot doctor
siloroot init
echo '{"id":"p1","kind":"proposal","target":"payments","claim":"retry.limit","value":"3","unit":"retries","category":"policy","path":"config/pay.json","source":"json:/max","evidence":"review item 1"}' | siloroot record
siloroot brief --path config/pay.json
siloroot recall --query payments
siloroot trace
siloroot serve --port 4291
```

- `record` accepts one event or an atomic array. Use a unique ID per event and a stable target and claim across versions. `question`, `example`, `experience`, `condition`, `inference`, `explanation`, `handoff`, `report` and `observation` are unprivileged. Observations need the decision ID in `subject` and a code `revision`. An observation is a report, not a deployment check.
- For reconsideration, set `conditions` to an array of keys on an experience or deferred proposal. A later condition event on the same target names one key in `claim` and uses `changed` or `resolved` as the value. Suggestions never adopt a proposal.
- Use `--target` for entities, `--path` for workspace-relative paths, `--as-of` for effective time and `--known-at` for recorded time. Both clocks accept RFC 3339. A policy with an exact JSON file path and `source` set to `json:/pointer` supports a current-file value check. Other checks require independent evidence. Treat nonempty `blockers` as a stop signal even on a successful JSON response.
- The local web UI accepts signed changes on the loopback interface only. It reads shared facts. `--private` selects a separate local database for explicit CLI use. Scope separation is not OS access control. Keep both databases out of source control.

## Review in the browser

Run `siloroot serve` from the project. Select a file and switch between developer, team lead and customer draft views. The same `decision_id` and `verification` counts are available with `explain --path <file> --audience developer|lead|customer`. An observation report does not count as a direct file check. Only direct checks on the selected file contribute to matches or mismatches. Unknown or missing checks stay unchecked. Deployment is always separate.

The customer draft contains aggregate counts. It does not automatically publish anything. The local viewer is a review tool with switchable views, so keep the server and browser session private.

## Comparing declared time windows

Two teams in one signed workspace can describe their own constraints independently. Use `retry.window` or `replay.window` for reprocessing, and `dedup.window` or `idempotency.window` for the promised coverage. Set an integer value with an explicit unit (seconds, minutes, hours or days). Use `links: [{"relation":"affects","to":"charge"}]` to specify a shared operation across targets. With no such link the target itself is the operation.

The Rust query compares current signed statements with compatible conditions. A 48-hour retry window and 24-hour coverage yield a 24-hour review gap with the source IDs. An independent 48-hour safeguard covers it. Withdrawing the safeguard brings the question back. `reviews` reports the evaluation time and a stable inference ID. This is a bounded inference about declared windows, not proof of implementation, duplicate charges, or a change of authority. Free text alone cannot establish these bounds.

If the last applicable guarantee is withdrawn while a retry rule is active, `reviews` returns `unknown` with reason `protection-withdrawn`. The internal view links the previous duration and the withdrawal evidence. The customer projection reports an additional review without disclosing either event. Check the actual implementation separately. A different operation cannot clear this review. A new applicable guarantee can.

For a review or appeal deadline and retained material, use `appeal.window` or `review.window` with `evidence.retention` or `record.retention`. For other domains use a matching pair such as `span.cooling.required` and `span.cooling.available`. A comparison needs the same family and operation. A replay guarantee cannot fill a retention gap. Read `required_seconds`, `available_seconds` and `gap_seconds`. Missing or incompatible evidence does not establish an actual failure. With no matching coverage history, a missing review does not imply success.

## Reusing an experience in another task

Try these commands in an initialized sample project. They use the shared store.

```sh
echo '{"id":"lesson-1","kind":"experience","target":"billing","claim":"duplicate","value":"Check the original transaction first","evidence":"A retry after a timeout led to two charges","next":"Check whether the new service deduplicates requests."}' | siloroot record
siloroot recall --query "Should we retry a timed out upload?"
```

The same question in Korean or English can bring an experience into a different task even when its name and file have changed. A checkpoint note of kind `experience` is also eligible. The Rust engine matches at least two cues in the same situation. It can follow a live signed dependency, implementation, explanation or context link and records the bridge in `via`. It does not combine unrelated single-word hits. A reviewed technique with a `mitigates` link to a named condition of a deferred choice may prompt a comparison. Every condition still requires checking.

The built-in vocabulary covers a small number of patterns including an unknown result followed by a repeat, a deadline paired with evidence retention, and recovery after an outage. A current, signed replay gap can serve as an analogy for a retention question even without an authored lesson. The dates, quantities and authority do not transfer. Ordinary phrasing, negation, multiple meanings and new domains can still produce misses and false matches. Never use the absence of an analogy as proof.

To teach a project its own terms, record separate proposals and use the normal review and signing process for each. An approved knowledge entry with claim `signal.alias` maps a phrase to one signal. Ambiguous phrases do not supply a signal. Use two distinct signals for a reusable lesson. This example defines both the terms and a cross-task lesson.

```json
[
  {"kind":"proposal","category":"knowledge","id":"a","target":"lab","claim":"signal.alias","value":"condensation","evidence":"Lab vocabulary","links":[{"relation":"signal","to":"moisture"}]},
  {"kind":"proposal","category":"knowledge","id":"b","target":"lab","claim":"signal.alias","value":"irregular vibration","evidence":"Lab vocabulary","links":[{"relation":"signal","to":"motion"}]},
  {"kind":"proposal","category":"experience","id":"c","target":"motor","claim":"drift","value":"Inspect sensor contacts","evidence":"Calibration record B","next":"Check if this unit uses the same sensor","links":[{"relation":"signal","to":"moisture"},{"relation":"signal","to":"motion"}]}
]
```

After adoption, try `siloroot recall --query "Condensation and irregular vibration in the cold room"`. Newly tagged `knowledge` and `experience` entries with a `signal` link are advisory. Keep mandatory requirements in separate proposals. Use `brief --target motor` to inspect `team_knowledge`. Local examples, interpretations and unapproved proposals never count as observed experience. Unsigned experience reports are labeled separately. A signed `refutes` link points at the exact source event. A withdrawn context stops the suggestion. Customer drafts exclude personal and internal advisory details.

To report what happened, repeat the same selector with `reflect`. Supply a current lesson ID and a short, non-sensitive reason. The default store is shared locally. Use `--private` consistently for a private lookup and its feedback.

```sh
echo '{"id":"REPLACE_WITH_LESSON_ID","status":"not-applicable","reason":"This endpoint already returns the previous result."}' | siloroot reflect --query "Should we retry a timed out upload?"
```

Use `useful`, `not-applicable` or `uncertain`. To amend feedback include its latest report ID as `previous`. A rejected suggestion is skipped in automatic delivery for that exact lookup. A changed basis or new counterexample can reopen it. Reports never approve a rule, resolve a task or establish human understanding. The explicit lookup retains the report. Hooks show up to two suggestions subject to the existing output budget. Use `--limit 30` for more.

## Personal records and readable snapshots

### Automatic preference capture

In a project initialized with `siloroot init`, the Codex and Claude Code prompt hooks save clear personal preferences by default. Each project has its own private store. The first save creates it if needed. It does not change shared history, signed rules or another project.

For example, “아이콘은 좋은데 이모지는 싫어” records two preferences in one transaction. The Rust hook recognizes complete, standalone Korean and English statements about a limited set of topics such as style, language and indentation. It records a normalized value and the host as a `user-stated` report under `response-style`. It never copies the prompt. Quoted text, one-off instructions, questions and ambiguous or unsupported combinations do not trigger the parser. No extra model call is made.

For other clearly stated lasting work preferences, the current agent can run `siloroot personal --private --action capture --host codex` (or `--host claude`) with a short JSON summary on stdin such as `{"claim":"review.order","value":"Show the reproduction steps first"}`. This depends on the agent following the plugin instructions. The summary stays separate under `work-style` as `ai-inference`. Do not send raw conversations, sensitive details, incidental requests or examples. Never save a preference against an explicit refusal.

Both paths check the project switch and compare the current version for the same topic, key and source inside a private write transaction. An unchanged value creates no duplicate. A change links to the previous version. The hook reports save, duplicate, pause or failure without returning prior content. Automatic saving does not load personal history into later conversations. Look up personal data only on explicit request. Pausing affects both automatic paths and preserves existing records.

```bash
siloroot personal --private --action status
siloroot personal --private --action pause
siloroot personal --private --action resume
siloroot recall --private --target response-style
siloroot recall --private --target work-style
```

### Manual records and export

```bash
siloroot init --private
echo '{"claim":"examples","value":"Korean examples","source":"user-stated","evidence":"direct request"}' | siloroot personal --private --target payments
siloroot recall --private --target payments
siloroot export --target payments --out payments-review.md
```

For manual edits, use `--private` and provide the current event ID as `previous` when changing a value. Keep direct statements and AI interpretations in independent versions. Shared queries, the web viewer and team bundles do not include private records.

Export writes one new Markdown file for one target from the current shared snapshot. It includes original proposal evidence, effective and retired decisions, versioned source candidates, work and open or closed questions. Read the file without the plugin. Existing files are never overwritten. For private output explicitly add `--private` and choose a location outside shared folders. Review before sharing. This is a one-way reading copy. Keep the original database for replay and signatures.

### From a private preference to a team convention

Use the receipt for the current statement when available. A shared search cannot determine whether a personal record exists. Only on explicit request, use `recall --private --query <keywords>` to find current statements and distinguish their sources. Results are limited, with `partial` set on truncation. For an automatically captured direct preference use `--target response-style` in both steps below. An agent interpretation requires a separate direct user statement before it can become a proposal.

To propose a convention, select a current `user-stated` event and write new public text with its own rationale. A recorded source is a report, not identity verification. Run these commands from the same project. Keep the input and review revision private. Pass JSON on stdin without writing a draft into the repository.

```text
siloroot personal --private --target payments --action preview
```

```json
{"preference":"<current private event ID>","target":"assistant.response","path":"","claim":"summary","value":"Begin each review with a brief conclusion.","evidence":"Readers need an immediate go or hold recommendation."}
```

- For project-wide response style, use the reserved target `assistant.response` and an empty path. Approved conventions are included at the next session start on each host after receipt. Check `brief --target assistant.response` for updates during a session.
- For files, choose another public target and give a project-relative path such as `docs/`. These rules only apply to matching files.
- Preview writes no records. Review the destination, wording, scope and public rationale with the user. Do not share the token, source ID or original conversation. The checks cannot identify every sensitive paraphrase.
- After explicit confirmation only, submit identical JSON to `siloroot personal --private --target payments --action propose --revision <review revision>`. The revision guards against stale input and destination changes. It does not prove human consent. Stale versions and AI inferences cannot be used as the source.
- Only the reviewed public proposal enters the shared project. A private `proposal_requests` link tracks intent. Check the write receipt and shared proposal ID to verify submission. Repeating the same submission reuses both IDs. A request link alone proves neither delivery nor approval.
- An authorized reviewer can adopt, defer or withdraw the proposal through the existing signed workflow. A changed preference cannot silently amend an approved convention. Withdrawing a convention does not rewrite a personal choice. No network publication occurs here.

## Authority and team transfer

In a **fresh** workspace, configure the public key at initialization. Use a key controlled by the human reviewer on a separate trusted machine. Never pass a private key, key path or approval credentials to an agent. A local user with filesystem write access controls the local store.

```sh
siloroot keygen --out /absolute/path/outside/project/owner.key
siloroot init --team store --owner PUBLIC_KEY_HEX
# Record the proposal above, then inspect its complete contents on the reviewer's machine.
siloroot history
echo '{"id":"a1","kind":"adopt","subject":"p1","evidence":"reviewed by owner"}' | siloroot sign --key /absolute/path/outside/project/owner.key > approval.json
siloroot decide < approval.json
siloroot check --path config/pay.json
siloroot explain --target payments --audience lead
siloroot team --action publish --key /absolute/path/outside/project/owner.key > bundle.json
# On a member initialized with the same team and pinned public key
siloroot team --action receive < bundle.json
siloroot team --action status
siloroot team --action status --path src/cancel.rs
siloroot team --action status --path src/cancel.rs --revision OTHER_WORKSPACE_POLICY_ID
```

Compare the same project-relative file in two workspaces. `policy_id` covers the team, pinned signer, file, current signed rules, scoped holds and blockers. A matching ID says nothing about the local implementation. Check it separately. `last_transfer` distinguishes publishing from receiving, and `pending_transfer` counts proofs outside the latest local bundle. A supplied peer ID compares snapshots only. Current remote state remains unknown.

The signing command is for trusted human operation only. The core pins one authority per scope. The signed proposal includes the exact version, conditions and links. To replace it, sign a new version with `replaces` set to the prior decision ID and optionally an `effective` date. Use `defer` or `withdraw` as appropriate. Deliver bundles in order. A stale or divergent parent is rejected. Each publish advances the local head. Keep each bundle for offline peers. Publishing does not establish receipt. Peer freshness is unknown until checked separately.

When a file is known, its path and active signed rules determine enforcement. An explicit signed link may pull in further rules. The handoff topic can supply related deferrals, but those outside the file scope do not affect its decision ID.

If receiving a signed bundle reports an event ID collision, keep the original database and the failed bundle. The transaction leaves the local event and transfer head intact. Initialize a separate empty directory with the same trusted team and public owner and replay the signed bundles from the first one in order. Compare the results with the preserved local notes before switching. Receiving only a later bundle cannot repair the gap.

### Reviewed team work

A shared task can carry an outstanding question across devices. Send the following to `record` and review it before approval.

```json
{"id":"work-1","kind":"proposal","category":"task","work_state":"open","target":"archive","path":"restore.rs","claim":"restore-count","value":"Were all rows restored?","owner":"storage-team","next":"Compare the restored copy with the source","evidence":"Restore trial 42"}
```

A reviewer adopts the exact version as usual. `owner` identifies the assignee and grants no signing rights. The state can be `handoff`, `open` or `resolved`. To close an open question, propose the result and evidence using the same target, claim and path. Adopt it with `replaces` set to the current open decision ID. Review a changed task before acting. In a brief, `team_work` and `work_id` are separate from `policy_id` and local checkpoint questions. A resolution is a report, never proof of deployment. A member's local handoffs and responses are excluded from signed team transfers. The signed proposal's original observation (`proposal_evidence`) and the reviewer’s reason (`evidence`) travel together. A live handoff or open question can recall a prior experience from its original observation. Resolved tasks supply no cues.

### Previewing missed changes

Ask the receiving workspace for `local_head` from `siloroot team --action status`. Use `start` when the head is empty. On a workspace with the published history, export the missing signed sequence. The publishing key is unnecessary for this read. Transfer the file through the team's existing channel.

```sh
siloroot team --action catch-up --revision RECEIVER_HEAD > page.json
# In the receiving workspace
siloroot team --action inspect --path restore.rs < page.json
siloroot team --action receive --path restore.rs --revision REVIEWED_REVISION < page.json
```

Inspection checks signatures and ancestry, compares active versions and reports the timeline, including intervening withdrawals. It simulates the file check in a transaction and rolls it back. For an ordinary file up to 8 MiB the preview binds the file contents or its absence, including source files without an automated implementation check. A fingerprint alone says nothing about implementation correctness. Dot paths and directory scopes report `scope_only` and exclude file content. An omitted path previews team changes without a file check. Inspect the same page again after a change to a bound file, version or base. Earlier preview revisions must be regenerated. Pages require a matching preview revision. A single legacy packet still supports direct receive. A revision identifies a preview and does not prove consent. A failed page leaves the original head intact. Follow `more` with the last applied head. An empty page means no missing published packets from that source. Forks require a separate workspace for reconciliation. There is no automatic network synchronization or untrusted change to the pinned authority.

See [field validation](VALIDATION.md) for the product targets and remaining evidence.

## Migration and recovery

Import changes and rollbacks are timestamped in the same transaction as the active batch. Historical reads select the batch at the earlier of `--known-at` and `--as-of`, including linked evidence from that snapshot. An old database without activation history returns `import_history.status=unavailable` and `partial=true` for untracked times. Reapplying the same reviewed snapshot starts tracking without backdating. Current handoffs still mark replaced references inactive.

1. Back up the source. Initialize a separate empty destination. From there run `siloroot migrate --action plan --source /old/project`. The source must contain `.siloroot/shared`. The optional `--scope reviewed` restricts shared input to hashes in the previous preview's reviewed snapshot.
2. Review the per-file ledger. Run the same command with `--action apply --revision HASH` using the plan revision. The importer reads Markdown only at this boundary. Each extracted candidate retains text, evidence and a source version. Line-based extraction is lossy and requires human review for exceptions, identity and approval. No consent or historical approval is inferred.
3. For requested personal material repeat initialization, plan and apply with `--private`. The CLI still defaults to shared. Verify with `migrate --action status` and `recall` without access to the source. `migrate --action rollback` switches back one import while preserving subsequent native events. `rebuild` reconstructs derived edges and indexes. A second rollback without an intervening import fails and leaves the active snapshot unchanged.

## Host packages

Run `siloroot package --host codex --out /new/market` or select `claude`. Choose a new directory for every build. For Codex use a clean CODEX_HOME, then run `codex plugin marketplace add /new/market` and `codex plugin add siloroot-memory@siloroot-memory`. For Claude Code use a clean CLAUDE_CONFIG_DIR and the corresponding `claude plugin marketplace add` and `claude plugin install` commands. Switch back to the original host profile to leave the preview. Keep the project data in place when replacing the package.

The startup banner and `doctor` identify the build. `registration` reports Codex configuration only. `doctor` also reports `hook_activity` from the latest 500 shared trace entries. Each observed host has a sequence, event and `same_build` flag. This can include synthetic hook input and older sessions. A missing trace is inconclusive. Use `trace` for details. Only registered tools run hooks. Shell edits and unregistered hosts can bypass hooks. The agent must call `checkpoint` or `record` for semantic changes. The plugin never stores raw prompts automatically. The post-edit hook records a file fingerprint, origin and check counts. Do not treat model use of retrieved evidence as verified by these tests.
