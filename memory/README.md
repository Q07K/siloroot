# SiloRoot Memory

Rust-native standalone preview. Build with `cargo build --locked` from this directory. Use the resulting `target/debug/siloroot` binary. The v1 contract is independent of the previous plugin and its Markdown layout.

## Acceptance gates

Run `cargo test --locked --test gates gateN` in order for N from 0 to 7. Stop at the first failed assertion. Fix its cause before advancing. Keep effectiveness with real users separate from deterministic integration tests.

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
```

The signing command is for trusted human operation only. The core pins one authority per scope. The signed proposal includes the exact version, conditions and links. To replace it, sign a new version with `replaces` set to the prior decision ID and optionally an `effective` date. Use `defer` or `withdraw` as appropriate. Deliver bundles in order. A stale or divergent parent is rejected. Each publish advances the local head. Keep each bundle for offline peers. Publishing does not establish receipt. Peer freshness is unknown until checked separately.

## Migration and recovery

1. Back up the source. Initialize a separate empty destination. From there run `siloroot migrate --action plan --source /old/project`. The source must contain `.siloroot/shared`. The optional `--scope reviewed` restricts shared input to hashes in the previous preview's reviewed snapshot.
2. Review the per-file ledger. Run the same command with `--action apply --revision HASH` using the plan revision. The importer reads Markdown only at this boundary. Each extracted candidate retains text, evidence and a source version. Line-based extraction is lossy and requires human review for exceptions, identity and approval. No consent or historical approval is inferred.
3. For requested personal material repeat initialization, plan and apply with `--private`. The CLI still defaults to shared. Verify with `migrate --action status` and `recall` without access to the source. `migrate --action rollback` switches back one import while preserving subsequent native events. `rebuild` reconstructs derived edges and indexes.

## Host packages

Run `siloroot package --host codex --out /new/market` or select `claude`. Choose a new directory for every build. For Codex use a clean CODEX_HOME, then run `codex plugin marketplace add /new/market` and `codex plugin add siloroot-memory@siloroot-memory`. For Claude Code use a clean CLAUDE_CONFIG_DIR and the corresponding `claude plugin marketplace add` and `claude plugin install` commands. Switch back to the original host profile to leave the preview. Keep the project data in place when replacing the package.

The startup banner and `doctor` identify the build. Codex registration is a configuration check only. Verify actual calls with `trace`. Hook coverage is scoped to the manifest's edit tools. Shell edits and unregistered hosts can bypass hooks. The host or user must invoke `record` for semantic changes. The post-edit hook records a file fingerprint only. Do not treat model use of retrieved evidence as verified by these tests.
