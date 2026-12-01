# Where documents go

A SiloRoot workspace has a set place for each kind of document. When something new comes up, Claude looks at what kind it is and writes it in the matching place.

## Two kinds of workspace

| Workspace | Where | What's in it |
| --- | --- | --- |
| Project | `.siloroot/` in the project folder | That project's roadmap, decisions, issues and work log |
| Home | One per person. Default `<user folder>/siloroot-home` | Study notes, personal ideas, your profile and writing rules across projects |

A project is split again in two.

- `shared/`: the area you can share with the team. It shows in `git status`, and you choose what to commit. Claude does not commit without asking
- `private/`: only for you. It is in this PC's git exclude list and is never committed

Shared documents don't point to `private/` or home documents that teammates can't see. The viewer's property check warns about it.

## What happens in a conversation and where it goes

| When this happens | Document |
| --- | --- |
| You decided something | One decision record per decision (`shared/decisions/`). Small decisions go in the "decided" table of that idea or design |
| Something broke or was slow and the cause was found | One issue (`shared/issues/`) |
| You measured or experimented | The evidence in the decision record that used the numbers. Concepts go to a home study note |
| Something you want to build came up | One idea (`shared/ideas/`) |
| You decided to build it | A roadmap column (now, next, later). If "now", a requirement document (`shared/requirements/`) |
| The topic changed | A new discussion record (`private/discussions/`) |
| You defined a term | The glossary (`shared/conventions/glossary.md`) |
| You asked about a concept ("What is X?") | A study note in your home (`study/`) |

## Places in a project

| Place | Path | What's in it |
| --- | --- | --- |
| Roadmap | `shared/roadmap.md` | One page of what you decided to build: now, next, later |
| System overview | `shared/architecture.md` | One page of the current structure: parts, flows, what to check together when changing |
| Requirements | `shared/requirements/` | One per feature: problem, goals, the path so far, results |
| Product ideas | `shared/ideas/` | Things to build in this project. One file per idea |
| Decisions | `shared/decisions/` | One file per decision, with whether it is reflected yet |
| Design | `shared/design/` | How to build a feature |
| Implementation plans | `shared/plans/` | The steps for one feature |
| Issues | `shared/issues/` | Problems hit, cause and fix. One file per issue |
| Conventions, glossary | `shared/conventions/` | The team's agreements and policies, and what words mean. A hook puts their text into Claude's context at session start |
| Work log | `private/worklog/` | One line per finished request from Claude. One document a day |
| Open questions | `private/open-questions.md` | Things that need your confirmation. One page |
| Sources | `private/sources/` | Material you received, meeting notes and other originals other documents rely on |
| Notes, discussions | `private/notes/`, `private/discussions/` | Personal notes and records of discussions with Claude |
| Viewer comments | `private/feedback/` | Comments left in the viewer |

## Places in your home

| Place | Path | What's in it |
| --- | --- | --- |
| Study notes | `study/` | Concepts learned through Q&A, with an understanding level |
| Personal ideas | `ideas/` | Ideas you called personal |
| Candidates | `feedback/` | Writing-rule candidates and profile candidates |
| Profile | `profile.md` | Work habits and preferences you approved. Goes into every project's sessions |
| Writing rules | `writing-guide.md` | Writing rules you approved |

## What a document looks like

- Every document starts with properties (`type`, `status`). The values are in the workspace's `metadata-guide.md`
- Each place has a `README.md` that says what goes in and what doesn't, file names, statuses and a template
- Documents point to each other with backticked paths (`shared/decisions/x.md`) or the `related` property. The viewer draws these as links
- Home documents are written `home:study/x.md`, and another project's documents `<name>:shared/issues/x.md`
