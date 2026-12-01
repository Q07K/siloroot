# FAQ

## Does it use more tokens?

Yes. The rules and conventions go into context every session, and Claude writes the work log and documents for each request. You can measure how much with the [usage log](../reference/metrics.md), which stays on this PC. It records time and tokens per step and the length of the rules loaded every turn.

## Can I use it with a local LLM or another chat app?

SiloRoot is a Claude Code plugin. It also works from Codex ([Use from Codex](../reference/codex.md)). In other tools the hooks and skills don't run.

The workspace documents are plain Markdown files, so you can open, read and edit them in any other editor or notes app.

## Can I use it in English?

Templates, skill text and the viewer screens are Korean only for now.

## Can I use it with my team?

- The project's `shared/` is the area you share with the team. It shows in `git status`, and you choose what to commit
- In a team repository you can try it alone first. Choosing solo in init puts all of `.siloroot/` in this PC's git exclude list
- When you're ready, say "bring it to the team" (팀에 들이자) so `shared/` shows in git

Details are in [Created files](../reference/workspace.md).

## Will my personal notes end up in the team repository?

`private/` and the home are never committed. `private/` is in this PC's git exclude list (`.git/info/exclude`), and the home is a folder outside the project. The team's shared `.gitignore` and `CLAUDE.md` are not changed.

## Does the viewer send anything out?

No. The viewer only listens on `127.0.0.1` and makes no external network requests. The usage log also stays in `.siloroot/state/` on this PC and records no document content or prompts.

## What if Claude doesn't follow the rules?

- Splitting documents and the work log come from the rules block, so they can be missed. Say "keep that as a document" or "add it to the work log"
- Put agreements that must hold in the conventions (`shared/conventions/`). A hook puts their text in at session start and after the conversation is compacted
- For preferences about you, say "from now on, always …". It goes into `profile.md` in your home and into every project's sessions

## How do I get a new version?

When a new version is out, run `/siloroot:update`. It asks before upgrading the plugin, refreshes the workspace and shows what changed. With auto-update on, Claude Code gets new versions by itself. See [Updating](../reference/update.md).

## What if my home path has a space?

It can't. The rules block loads your profile from the home with an `@` line, which stops at a space. Init asks for a location without spaces. If the home is under your user folder, only the path after the user folder is checked, so a space in the user folder name itself is fine.
