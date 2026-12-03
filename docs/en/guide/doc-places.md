# Where documents go

SiloRoot has a folder for each kind of document. The guide calls these folders "places". To find out why you chose SQLite, for example, look for the decision record in `shared/decisions/`.

## Where each kind of talk goes

Questions and decisions from the same conversation can end up in different folders.

| When this happens in a conversation | Where it goes |
| --- | --- |
| You decided something | Decision record |
| Something broke or was slow and the cause was found | Issue |
| Something you want to build came up | Idea |
| You decided to build it | Roadmap, plus a requirements document if work starts now |
| You asked about a concept | Study note in your home |
| You defined what a term means | Glossary |
| The topic changed | New discussion record |

Use one document per decision. Small decisions within an idea or design can go in that document's "정한 것" (decisions) table. If measurements or experiments informed a decision, include the results in the decision record.

## Places in a project

These are the places in a project workspace (`.siloroot/`). What you can share with the team is in `shared/`, and what only you see is in `private/`.

### shared: documents you can share with the team

| Place | Path | What goes in |
| --- | --- | --- |
| Roadmap | `shared/roadmap.md` | One page of what you decided to build, split into now, next and later |
| System overview | `shared/architecture.md` | One page describing the current structure |
| Requirements | `shared/requirements/` | One document per feature. Problem, goals, results |
| Ideas | `shared/ideas/` | Things to build in this project |
| Decisions | `shared/decisions/` | One document per decision. Also records whether it is reflected in the code |
| Design | `shared/design/` | How to build a feature |
| Implementation plans | `shared/plans/` | The steps to build one feature |
| Issues | `shared/issues/` | Problems you hit, their cause and fix |
| Conventions | `shared/conventions/` | Agreements the team follows. The glossary, `glossary.md`, is here too |

The [conventions hook](../reference/viewer.md#adding-conventions) loads team agreements from `shared/conventions/` at the start of a session.

### private: documents only you see

| Place | Path | What goes in |
| --- | --- | --- |
| Work log | `private/worklog/` | One line Claude writes each time it finishes a request. One document a day |
| Open questions | `private/open-questions.md` | Things you need to confirm or decide |
| Sources | `private/sources/` | Originals that other documents rely on, such as material you received and meeting notes |
| Notes | `private/notes/` | Personal notes |
| Discussions | `private/discussions/` | Records of exchanging opinions with Claude |
| Viewer comments | `private/feedback/` | Comments left in the viewer |

## Places in your home

The home is a folder outside the project, one per person. Things collect here whichever project they came from.

| Place | Path | What goes in |
| --- | --- | --- |
| Study notes | `study/` | Concepts learned through Q&A, with an understanding level |
| Personal ideas | `ideas/` | Ideas you called personal |
| Profile | `profile.md` | Work habits and preferences you approved. Goes into the sessions of every project |
| Writing rules | `writing-guide.md` | Rules for phrasing that you approved |
| Candidates | `feedback/` | Profile candidates and writing-rule candidates not yet approved |

## Linking documents

The viewer draws a line when one document references another. Write paths relative to `.siloroot/` for project documents and relative to the home folder for home documents.

- Write another document's path in backticks in the body, and it becomes a link. For example: `shared/decisions/sqlite-local-store.md`
- You can also put the path in the `related` property at the top of the document.
- Home documents get a name in front, like `home:study/crdt.md`, and another project's documents like `<project name>:shared/issues/x.md`.

To connect a personal note to a team document, put the link to `shared/` in the personal note. The viewer's property check warns when a shared document points to a `private/` or home document that teammates cannot open.

## What a document looks like

Every document has properties at the top. At minimum it has a kind (`type`) and a status (`status`). The values you can use are in the workspace's `metadata-guide.md`.

Each place folder has a `README.md`. It says what goes in that place and what doesn't, how to name files, and which template to write with. Claude follows that template when it creates a document.
