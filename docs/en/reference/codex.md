# Use from Codex

Open a workspace created with `/siloroot:init` in Codex to use the same rules and documents. After you install the plugin and trust its hooks, the viewer's trail shows which documents Codex read or edited.

## Install

```powershell
codex plugin marketplace add Q07K/siloroot
codex plugin add siloroot@siloroot
```

To test a working copy of the repository, put the absolute path of that folder in place of `Q07K/siloroot` in the first line.

## Trust the hooks

Codex runs a plugin's hooks only after a person has reviewed and trusted them. Putting the SiloRoot rules in is also done by a hook, so you need this step.

- Codex desktop: **Settings → Hooks**
- Codex CLI: `/hooks`

For details, see the [Codex hooks documentation](https://developers.openai.com/codex/hooks#review-and-trust-hooks).

After trusting them, open a new session in the workspace and look at **연결 → 흔적** (Connections → Trail) in the SiloRoot viewer to see the documents Codex went through.

## How the rules get in

Claude Code loads the SiloRoot rules through `CLAUDE.local.md`, but Codex doesn't read that file. So the rules get in two ways.

1. **Session start hook**: it puts the rules text (`.siloroot/CLAUDE.md`, or `CLAUDE.md` in the home) and the profile that its `@` line points to into Codex's context. This hook raises its output limit (`additionalContextLimit`) to 12,000 tokens. It runs only once you trust it.
2. **Codex global instructions**: `/siloroot:init` and `/siloroot:update` add a SiloRoot block to the Codex global instructions file. It is a short note: "In a SiloRoot folder, read the rules file first, and 'write it up as a document' means a Markdown document." It is a safety net for when you haven't trusted the hooks.

The global instructions file is `~/.codex/AGENTS.md`. If `CODEX_HOME` is set, it follows that folder, and if `AGENTS.override.md` exists, the block goes in that file. Text outside the block is left alone, and if there is no Codex folder, it doesn't create one.

## Conventions

In a layout 3 or later project, a Codex session also gets the project conventions at start, the same way as Claude Code ([Viewer](./viewer.md#adding-conventions)).

However, Codex limits hook output to about 2,500 tokens. So when the conventions are over 3,000 characters, it puts in the list of convention documents instead of their text.

## Viewer and trail

Use `/siloroot:search` to request the search tool explicitly. After upgrading, start a new session and run `/siloroot:update` to refresh the workspace instructions. Check the plugin path and search arguments when asked for permission. Other read tools may leave only a document path in the trail.

If the viewer is off, start it yourself.

```powershell
node "<SiloRoot plugin folder>/viewer/serve.mjs" "<workspace folder>"
```

Codex's shell reads and `apply_patch` edits are recorded in the trail. The trail clears when you send a new message in that Codex session.
