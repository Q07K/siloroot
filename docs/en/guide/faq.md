# FAQ

## Does it use more tokens?

Yes. Every session puts the rules and conventions into Claude's context, and every request writes the work log and documents.

You can measure how much more yourself. SiloRoot records on this PC the time and tokens for each step, and the length in characters of the rules loaded every turn. How to read it is in [Usage log](../reference/metrics.md).

## Can I use it with tools other than Claude Code?

You can use it with Codex. See [Use from Codex](../reference/codex.md).

In other tools, such as a local LLM or another chat app, the hooks and skills don't run. The workspace documents are plain Markdown files, though, so you can open, read and edit them in any other editor or notes app.

## Can I use it in English?

Not yet. The templates it creates in the workspace, the skill text and the viewer screens are Korean only for now.

## Can I use it with my team?

Yes. The project workspace's `shared/` is the area you share with the team. It shows up in `git status`, and you choose what to push when you commit.

If your team doesn't use SiloRoot yet, you can try it alone first.

1. Choose **solo** (혼자 쓰기) in init. The whole workspace goes into this PC's git exclude list, so nothing shows up in the team repository.
2. If it works for you, say "bring it to the team" (팀에 들이자). `shared/` then shows up in `git status`.

The detailed steps are in [Created files](../reference/workspace.md#trying-it-alone-in-a-team-repository).

## Will my personal notes end up in the team repository?

No.

- `private/` is in this PC's git exclude list (`.git/info/exclude`), so it is not something to commit.
- The home is a folder outside the project, so it has nothing to do with the team repository.

SiloRoot doesn't change the `.gitignore` and `CLAUDE.md` your team shares.

## Does the viewer send anything out?

No. The viewer only opens on `127.0.0.1` and makes no external network requests.

The usage log also stays only in `.siloroot/state/` on this PC. It keeps only values such as step names, time taken and token counts, and never records document content or prompts.

## What if Claude doesn't follow the rules?

Rules are text that Claude reads and follows, so they can occasionally be missed. Depending on the situation, do this:

- **When it didn't keep a document**: say "keep that as a document" or "add it to the work log".
- **When it broke a team agreement**: put that agreement as a document in the conventions (`shared/conventions/`). A hook puts the full text of the conventions in when a session opens and after the conversation is compacted, so they are followed more reliably.
- **When it keeps forgetting your preference**: say "From now on, always …". It goes into the profile in your home and into the sessions of every project.

The difference between rules and hooks is in [How SiloRoot works](./how-it-works.md#rules-and-hooks).

## How do I get a new version?

Run `/siloroot:update`. If there is a new version, it asks whether to upgrade, brings the workspace up to the new version and shows what changed.

If you turn on auto-update, Claude Code gets new versions by itself. How to turn it on is in [Updating](../reference/update.md#turning-on-auto-update).

## What if my home path has a space?

It won't work. The rules file loads the profile in your home with one `@path` line, and that line stops at a space. If init is given a path with a space, it asks for another location.

If the home is under your user folder, only the path after the user folder is checked. So a space in the name of the user folder itself is fine.
