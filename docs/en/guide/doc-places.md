# Where documents go

A SiloRoot workspace has a set folder for each kind of document. These folders are called "places".

Having set places helps in two ways. When something new comes up, Claude doesn't have to work out where to write it, and when it looks something up later, it knows where to look. You only need to know that decisions are in the decisions folder and issues are in the issues folder.

## Where each kind of talk goes

Start with where things end up when something happens in a conversation. When something new comes up, Claude first works out what kind it is, then creates a document in that kind's place.

| When this happens in a conversation | Where it goes |
| --- | --- |
| You decided something | Decision record |
| Something broke or was slow and the cause was found | Issue |
| Something you want to build came up | Idea |
| You decided to build it | Roadmap, requirement |
| You asked about a concept | Study note in your home |
| You defined what a term means | Glossary |
| The topic changed | New discussion record |

A few of these need more detail.

- **Decisions**: one document per decision. A small decision inside an idea or a design goes as one row in that document's "정한 것" (decided) table.
- **Measurements and experiments**: no separate document. They go in the evidence of the decision record that was decided using those numbers.
- **Decided to build**: it goes into one of the roadmap's "지금" (now), "다음" (next) or "나중" (later) columns. If it is "지금", a requirement document is created too.
- **Concept questions**: a "What is X?" that comes up in the middle of project work is study too. It goes to a study note in your home.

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

Conventions are a special place. When a session opens, a hook puts the text of the documents in this folder into Claude's context, so Claude keeps the agreements without reading them separately.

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

Documents connect by pointing to each other. The viewer draws these connections as lines in the graph.

- Write another document's path in backticks in the body, and it becomes a link. For example: `shared/decisions/sqlite-local-store.md`
- You can also put the path in the `related` property at the top of the document.
- Home documents get a name in front, like `home:study/crdt.md`, and another project's documents like `<project name>:shared/issues/x.md`.

`shared/` documents, which you share with the team, don't point to `private/` or home documents, because your teammates can't see those. If one does, the viewer's property check warns about it.

## What a document looks like

Every document has properties at the top. At minimum it has a kind (`type`) and a status (`status`). The values you can use are in the workspace's `metadata-guide.md`.

Each place folder has a `README.md`. It says what goes in that place and what doesn't, how to name files, and which template to write with. Claude follows that template when it creates a document.
