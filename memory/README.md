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
