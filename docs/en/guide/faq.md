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

Yes. Initialize the shared workspace on each device and review the policy in [Team setup](./team.md). Git checks use local refs. You can also distribute policies through a shared team folder.

## Will my personal notes end up in the team repository?

Your local Git exclude list (`.git/info/exclude`) keeps new `private/` documents out of `git status`. Your personal home is a separate folder outside the project.

SiloRoot uses local repository settings and leaves the team's `.gitignore` and `CLAUDE.md` as they are.

## Does the viewer send anything out?

The viewer server listens on `127.0.0.1` and is accessible from a browser on the same computer.

The separate [usage log](../reference/metrics.md) stays in `.siloroot/state/`. It records data such as step names, durations, and token counts. It omits document content and prompts.

## What if Claude doesn't follow the rules?

Check that hooks are active. Compare device policies with `/siloroot:team`, then give the target file to `/siloroot:context`. Check the scope of any missing decisions. Use configured checks and project tests to verify the implementation.

## How do I get a new version?

Follow the [update steps for your tool](../reference/update.md) to refresh the plugin and workspace. See the [release notes](../reference/releases.md) for changes.

## What if my home path has a space?

Claude Code loads your profile with an `@path` reference, where a space ends the path. If setup finds a space in that path, it asks you to pick another location.

A home folder under your user folder can use the `~/` shorthand. In that case, spaces in the user folder name are fine. Use folder names without spaces for the rest of the path.
