# Created files

**English** | [한국어](workspace.ko.md) · [Back to README](../README.md)

SiloRoot keeps two kinds of workspace (layout 4, from 0.8.0):

- **Project**: inside each project's `.siloroot/` folder. A shared area (`shared/`) holds what the team can see; a private area (`private/`) holds what only you see.
- **Home**: one per person, by default `<user folder>/siloroot-home`. It holds what spans projects: study notes, personal ideas, your profile and writing rules. The first `/siloroot:init` in a project asks where to put it and creates it.

The home location and the list of projects are kept in `~/.siloroot/user.json`. The team's shared `CLAUDE.md` and `.gitignore` are left alone.

## Project

| Path | Contents |
| --- | --- |
| `.siloroot/CLAUDE.md` | A SiloRoot block (a table of places and rules). Everything outside the block is yours |
| `.siloroot/metadata-guide.md` | Document property conventions for the project |
| `.siloroot/shared/` | `roadmap.md` (what you decided to build: now, next, later), `architecture.md` (the current structure on one page), `requirements/` (one per feature), `ideas/` (product ideas), `decisions/` (decisions and where they are applied), `design/`, `plans/` (implementation plans), `issues/`, `conventions/` (including the glossary, `glossary.md`). Shows in `git status`; you decide what to commit |
| `.siloroot/private/` | `worklog/` (a work log, one document per day), `open-questions.md` (things to confirm), `sources/`, `notes/`, `discussions/`, `feedback/` (viewer comments) |
| `.siloroot/config.json`, `state/` | Settings (port, layout) and viewer output |
| `CLAUDE.local.md` | Loads the SiloRoot rules with one line, `@.siloroot/CLAUDE.md`. If the file exists, only the marked block is appended |
| `.ignore` | Lets Claude's search (ripgrep) find `.siloroot/` even though git ignores it (`!.siloroot/`). Viewer output stays out of search |
| Git exclude list (`.git/info/exclude`) | Keeps `.siloroot/` except `shared/`, plus `.ignore` and `CLAUDE.local.md`, out of commits in this clone only. Written only in a git repository |

### Trying it alone in a team repository

To try SiloRoot before your team uses it, choose solo use when you run init (`--solo`). All of `.siloroot/`, including `shared/`, goes into this clone's git exclude list, so the team's files and `git status` stay as they were before init.

### Bringing in existing documents

Init looks for Markdown files already in the project, even when they are scattered around rather than gathered in `docs/`. It skips repository files at the top such as `README` and `AGENTS.md`, dot folders, and files git ignores. If any are left, it asks whether to copy them into SiloRoot's places.

- It guesses a place for each folder and file (decisions, design, requirements, plans, issues, ideas, conventions), shows them in a table, and copies them as you adjust. Files that look personal, such as meeting notes or drafts, are left where they are by default
- The originals and the team's files are not touched. Each copy gets `type`, `status`, `created` and its original path as `origin`, and links between copied files point to their new places
- Running init again asks only about files not yet copied or left. To undo, say "undo" with `/siloroot:migrate`

### Bringing it to the team

When solo use has gone well, say "bring it to the team" while running init. It shows a plan first and changes nothing until you agree.

- The originals of copied files are removed, so the copies in `shared/` become the only version. Each folder that held moved files gets one notice (a new `README.md`, or a section at the top of an existing one) with a table from old name to new place. Files at the top of the repository get no notice, so the team's main README is not edited
- Paths that pointed to the originals inside the repository are fixed: Markdown links, backtick paths, and full project paths in code and config. Bare file names and rule sentences such as "decisions live in docs/" are only listed for you
- An original that changed after it was copied is left in place by default, because the copy does not have the team's edits
- Solo use is turned off, so `shared/` shows up in `git status`. Commits are up to you. To only turn off solo use without moving anything, run init with `--team`
- To undo, say "undo" with `/siloroot:migrate`. The originals, solo use and the git exclude list come back as they were

## Home

| Path | Contents |
| --- | --- |
| `CLAUDE.md`, `metadata-guide.md` | The home's rules block and property conventions |
| `study/` | Study notes and the topic list (understanding levels). Concepts learned in any project go here; what happened in a project goes to that project's `shared/issues/` |
| `ideas/` | Personal ideas (ones you called personal), with their decisions, designs and plans next to them |
| `feedback/` | Writing-rule and user-profile candidates from every project, and comments on home documents |
| `worklog/`, `open-questions.md` | A work log, one document per day; things to confirm |
| `profile.md`, `ai-comment.md`, `writing-guide.md` | Approved work habits and preferences (every project's rules block imports this), the "나" (me) page comment, writing rules |

- Every place folder has a `README.md`: what goes in, what does not (and where it goes instead), file names, statuses and a template. The viewer graph draws places with no documents as faint circles.
- Each kind of event in a conversation has a document to go to: a decision goes to a decision record, a problem to an issue, measurements to the decision they support, something you decided to build to the roadmap and a requirement, and a new topic to a new discussion. The rules are in the block's "흐름 나누기" (splitting the flow) section.
- Paths inside documents (`related`, backtick paths) are relative to the workspace's document root (`.siloroot/` in a project). Home documents are written `home:study/a.md`, another project's documents `<name>:shared/issues/x.md`; names come from `user.json`.
- Shared documents should not point at private or home documents your teammates cannot see. The viewer's property check warns about it.
- Home access: the home is outside the project, so Claude Code may ask for permission each time it writes there. init offers to add the home folder to the project's `.claude/settings.local.json` (`permissions.additionalDirectories`); the default is to add it. Other settings in that file are kept.
- `.git/info/exclude` is per clone, so run init again after cloning the project on another machine. A teammate who clones a repository with `shared/` gets the shared documents and init creates the rest.
- Workspaces from earlier versions (layout 1 or 2, numbered folders such as the study-notes folder) keep working as they are. `/siloroot:update` moves them one step at a time: to layout 3 from 0.7.0, to layout 4 from 0.8.0 (see [Updating](update.md)).

The templates and skill text are currently in Korean only.
