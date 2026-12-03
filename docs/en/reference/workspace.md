# Created files

`/siloroot:init` creates a workspace for the project and connects it to a personal home folder shared across your projects. The paths below describe layout 4, introduced in version 0.8.0.

- **Project**: one per project, in `.siloroot/` inside the project folder.
- **Home**: one folder per person. The default location is `<user folder>/siloroot-home`. The first time you run init, it asks where to put it and creates it.

Where your home is and the list of registered projects are written in `~/.siloroot/user.json`.

## What appears in a project

### Inside `.siloroot/`

| Path | What it is |
| --- | --- |
| `CLAUDE.md` | The SiloRoot rules. It has the table of places and what Claude should do |
| `metadata-guide.md` | The values used in the properties at the top of documents (`type`, `status` and so on) |
| `shared/` | Documents you can share with the team |
| `private/` | Documents only you see |
| `config.json` | Settings such as the viewer port |
| `state/` | Files the viewer creates, the trail, the usage log and backups |

The only part of `CLAUDE.md` that SiloRoot manages is one block wrapped in markers. You can write anything you like outside the block, and updates don't touch it.

The folders inside `shared/` and `private/` are laid out in [Where documents go](../guide/doc-places.md).

### At the top of the project

| Path | What it is |
| --- | --- |
| `CLAUDE.local.md` | Loads the SiloRoot rules with one line, `@.siloroot/CLAUDE.md`. If the file already exists, only the block is appended at the end |
| `.ignore` | Lets Claude's search find `.siloroot/` even though git ignores it. Viewer output is kept out of search too |

### Git exclude list

In a git repository, a few lines are added to `.git/info/exclude`. This file does the same job as `.gitignore`, but it applies only to this repository on this PC and is never committed.

It lists `.siloroot/` except `shared/`, plus `.ignore` and `CLAUDE.local.md`. That's why only `shared/` shows up in `git status`.

The `.gitignore` and `CLAUDE.md` your team shares are not changed.

## What appears in your home

| Path | What it is |
| --- | --- |
| `CLAUDE.md`, `metadata-guide.md` | The home's rules and property conventions |
| `study/` | Study notes and the topic list. Each note records an understanding level |
| `ideas/` | Personal ideas, with the decisions, designs and plans for them |
| `feedback/` | Writing-rule candidates, profile candidates and comments on home documents |
| `worklog/`, `open-questions.md` | The work log of what you did in the home, and things to confirm |
| `profile.md` | Work habits and preferences you approved. Every project's rules load this file |
| `ai-comment.md` | Claude's comment shown on the viewer's "나" (me) screen |
| `writing-guide.md` | Writing rules you approved |

Study notes hold concepts. What happened in a project goes in that project's `shared/issues/` and is linked to the note.

## Good to know

- **Each place has a guide.** Each place folder has a `README.md` that tells you what goes in and what doesn't, file names, statuses and the template to write with. The viewer graph draws places that have no documents yet as faint circles.
- **Paths are relative to the workspace.** Paths you write in documents (`related`, backtick paths) are relative to the top of that workspace, which is `.siloroot/` in a project. Home documents are written `home:study/a.md`, and another project's documents `<name>:shared/issues/x.md`. The names are in `user.json`.
- **Shared documents don't point to personal documents.** Your teammates can't see `private/` or home documents. If a shared document points to one, the viewer's property check warns about it.
- **You can grant write access to the home ahead of time.** The home is outside the project, so Claude Code may ask for permission every time it writes there. Init asks whether to add the home folder to the project's `.claude/settings.local.json` (`permissions.additionalDirectories`). The default is to add it, and the other settings in that file are kept.
- **On another PC, run init once more.** `.git/info/exclude` is separate on each PC. A teammate who gets a repository with `shared/` gets the shared documents as they are, and init creates the rest.
- **Older layouts keep working.** Workspaces created by older versions keep working as they are. You can move them to the new layout one step at a time with `/siloroot:migrate`. See [Updating](./update.md#moving-to-a-new-workspace-layout).
- The templates and skill text are currently in Korean only.

## Trying it alone in a team repository

If you want to try SiloRoot alone before your team uses it, choose **solo** (혼자 쓰기) in init (`--solo`).

All of `.siloroot/`, including `shared/`, then goes into this PC's git exclude list. The team's files and `git status` stay exactly as they were before init.

In a project where you already ran init, running it again with `--solo` switches it to solo use.

## Bringing in existing documents

If the project already has Markdown documents, init asks whether to copy them into SiloRoot's places.

### What it looks for

It finds them even when they are scattered around rather than gathered in one folder such as `docs/`. It leaves these out:

- Repository guide files at the top, such as `README` and `AGENTS.md`
- Folders that start with a dot
- Files git ignores

### How it brings them in

1. Claude guesses the place each folder and document should go (decisions, design, requirements, implementation plans, issues, ideas, conventions) and shows them in a table. Documents that look personal, such as meeting notes or drafts, are left where they are by default.
2. Look at the table and say what to change, and it copies them as adjusted.
3. Each copy gets the properties `type`, `status`, `created`, and `origin` with its original path. Links between documents brought in together are changed to point to the new places.

The originals and the team's files are not touched.

If you run init again, it asks only about documents not yet brought in or left. To undo what was brought in, say "되돌려 줘" (roll it back), which runs `/siloroot:migrate`.

## Bringing it to the team

To manage the imported documents with your team, run `/siloroot:init` and say "bring it to the team" (팀에 들이자). Claude shows which files will move and which paths will change, then applies the plan after you approve it.

### What changes

- **The originals are removed.** The originals of the documents brought in are removed, and only the copies in `shared/` remain. The copies are now the originals.
- **A notice is left where things moved from.** Each folder that held originals gets one notice with a table from the old name to the new place. It creates a new `README.md`, or adds a section at the top if one already exists. Documents that were at the top of the repository get no notice, so the team's main README is not edited.
- **Paths are fixed.** Inside the repository, Markdown links, backtick paths, and paths written in code and config that pointed to the originals are changed to the new places. Text that only matches a file name, or rule sentences such as "decisions live in docs/", are not changed and are only shown to you as a list.
- **Solo use is turned off.** `shared/` shows up in `git status`. You choose what to commit.

A document whose original changed after it was brought in is left as it is by default, because the copy doesn't have the edits a teammate made to the original.

### To only turn off solo use without moving anything

Run init with `--team`. In this case both the copies and the originals remain, so if you commit, the team repository gets two copies of the same documents.

### Rolling back

Say "되돌려 줘" (roll it back), which runs `/siloroot:migrate`. The originals, the files that were changed, solo use and the git exclude list all go back to how they were.
