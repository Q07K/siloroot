# FAQ

## Does it use more tokens?

Loading rules and conventions and reading or writing records uses tokens. The amount depends on the documents Claude works with.

Use the [usage log](../reference/metrics.md) to compare token counts for document-related turns with other turns and see how many characters the rules add.

## Can I use it with tools other than Claude Code?

You can use an existing SiloRoot workspace with Codex. See [installation and hook setup for Codex](../reference/codex.md).

In other tools, such as a local LLM or another chat app, the hooks and skills don't run. The workspace documents are plain Markdown files, though, so you can open, read and edit them in any other editor or notes app.

## Can I use it in English?

This guide is available in English. The workspace templates, skill instructions, and viewer interface are currently in Korean.

## Can I use it with my team?

Yes. The project workspace's `shared/` is the area you share with the team. It shows up in `git status`, and you choose what to push when you commit.

If your team doesn't use SiloRoot yet, you can try it alone first.

1. Choose **solo** (혼자 쓰기) in init. The whole workspace goes into this PC's git exclude list, so nothing shows up in the team repository.
2. If it works for you, say "bring it to the team" (팀에 들이자). `shared/` then shows up in `git status`.

The detailed steps are in [Created files](../reference/workspace.md#trying-it-alone-in-a-team-repository).

## Will my personal notes end up in the team repository?

Your local Git exclude list (`.git/info/exclude`) keeps new `private/` documents out of `git status`. Your personal home is a separate folder outside the project.

SiloRoot uses local repository settings and leaves the team's `.gitignore` and `CLAUDE.md` as they are.

## Does the viewer send anything out?

The viewer server listens on `127.0.0.1` and is accessible from a browser on the same computer.

The separate [usage log](../reference/metrics.md) stays in `.siloroot/state/`. It records data such as step names, durations, and token counts. It omits document content and prompts.

## What if Claude doesn't follow the rules?

Rules are text that Claude reads and follows, so they can occasionally be missed. Depending on the situation, do this:

- **When it didn't keep a document**: say "keep that as a document" or "add it to the work log".
- **When it missed a team agreement**, write that agreement in `shared/conventions/`. The [conventions hook](../reference/viewer.md#adding-conventions) loads it when a session opens and after context compaction.
- **When it keeps forgetting your preference**: say "From now on, always …". It goes into the profile in your home and into the sessions of every project.

The difference between rules and hooks is in [How SiloRoot works](./how-it-works.md#rules-and-hooks).

## How do I get a new version?

Run `/siloroot:update`. If there is a new version, it asks whether to upgrade, brings the workspace up to the new version and shows what changed.

If you turn on auto-update, Claude Code gets new versions by itself. How to turn it on is in [Updating](../reference/update.md#turning-on-auto-update).

## What if my home path has a space?

Claude Code loads your profile with an `@path` reference, where a space ends the path. If setup finds a space in that path, it asks you to pick another location.

A home folder under your user folder can use the `~/` shorthand. In that case, spaces in the user folder name are fine. Use folder names without spaces for the rest of the path.
