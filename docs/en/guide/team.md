# Team setup

Developers using Codex and Claude Code can check the same policies. **One person creates the team. Everyone else reviews the signed policy on each device.**

## Set up a device

1. [Install the plugin](./getting-started.md) and create a shared workspace with `/siloroot:init`. [Update](../reference/update.md) an existing workspace.
2. In a fresh session, run `/siloroot:team`. Ask for the installed plugin path and current team status.
3. Run the commands below **in a terminal outside the agent**. Start at the project root (`.`). Replace the sample repository ID `app` and team ID `product` with the IDs your team agreed on.

If a fresh clone has shared files and the hook blocks setup due to missing local configuration, run `node "<plugin folder>/scripts/init.mjs" .` in a separate terminal. You may need `--home "<personal home path>"` on first use. On an existing device, restore missing configuration first.

### Create the team once

```sh
node "<plugin folder>/scripts/team.mjs" start . app product
```

Review enrollment and sign the first policy. Distribute `.siloroot/shared/team.json` together with the shared documents it covers. Send the public key through a separate trusted channel. Keep the private key and password private.

### Join an existing team

Get the shared documents and `team.json`. Verify the public key independently with the administrator.

```sh
node "<plugin folder>/scripts/team.mjs" accept . app "<initial public key>"
```

For later versions use `accept . app`. Approval is stored on this device. If checks fail, compare the repository ID, signature and document versions before proceeding. Creating another team would start a different trust history.

## Shared and area-specific rules

The first policy records document fingerprints. You choose how rules map to code. This example requires request IDs everywhere and adds one rule for the payments module.

For the short commands below, prepend `node "<plugin folder>/scripts/team.mjs"`.

Save the JSON output of `prepare . app product` as a separate draft. Edit `areas` and `rules`, preserving all other fields.

```json
{
  "areas": [
    {"id": "payments", "repo": "app", "paths": ["src/payments"], "dependsOn": []}
  ],
  "rules": [
    {"id": "request-id", "area": "*", "mode": "locked", "text": "Assign an ID to every request."},
    {"id": "retry", "area": "payments", "mode": "local", "text": "Reuse the idempotency key when retrying a payment."}
  ]
}
```

- Areas cannot override a `locked` rule. A `default` can have an `exception` with the same ID, a `reason` and an expiry date (`until`, UTC).
- Sign the reviewed draft with `sign . app draft.json`. Redistribute the policy and related documents. Editing a signed file directly invalidates it.
- Give `/siloroot:context` a real file under `src/payments` to check the applicable rules. Find the reasoning with `/siloroot:search`.

## Distribute and check policies

| Channel | Behavior |
| --- | --- |
| Git | `connect . git origin/main` reads a local ref. Fetch remote changes separately. |
| Shared folder | Use `connect . folder "<absolute path>" --strict`. An administrator runs `publish .`. Members check `status .` and review updates with `sync .`. Affected edits pause if the source cannot be checked. |
| Relay | Optional when you have a compatible server. The plugin does not provision one. |

Restrict folder permissions to your team. Distribute the document contents separately from policy updates. Connections can share file and session fingerprints. Add `--no-activity` to keep these local.

Run the following on each device.

```sh
node "<plugin folder>/scripts/team.mjs" doctor .
```

Save the reports as JSON, then run `compare a.json b.json`. Exit code 4 indicates a finding to review. Use `--help` for the complete command list.

## Coverage

Hooks can check observed edits and configured assertions. Matching policy versions alone cannot establish implementation correctness. Run project tests as well.
