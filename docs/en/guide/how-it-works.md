# How SiloRoot works

To pick up a feature in a new session, Claude needs to know where you left off and why you chose a particular approach. SiloRoot keeps that information in project Markdown files that Claude can look up later. Reusable study notes and personal preferences live in a separate home folder.

Claude reads the files directly. You can open the same documents in the browser-based viewer.

## Workspace

When you run `/siloroot:init`, a `.siloroot/` folder appears in the project. This folder is that project's workspace. Inside, it is split into two areas.

| Area | Who sees it | What goes in |
| --- | --- | --- |
| `shared/` | Can be shared with the team | Roadmap, requirements, decision records, design, issues, conventions |
| `private/` | Only you | Work log, open questions, notes, discussion records, viewer comments |

In team mode, new documents under `shared/` appear in `git status`. You choose which documents to commit.

`private/` is in this PC's git exclude list (`.git/info/exclude`), so it never becomes something to commit. The `.gitignore` your team shares is not changed.

Inside the two areas, each kind of document has its own folder. Decisions go to `shared/decisions/`, issues go to `shared/issues/`, and so on. Which folder holds what is laid out in [Where documents go](./doc-places.md).

## Home

The concepts you study and your own work habits don't belong to one project. These go in your home. The home is a folder outside the project, one per person. The default location is `<user folder>/siloroot-home`.

Your home collects these things:

- Study notes: when you ask about a concept, such as "What is a CRDT?", it collects in your home, whichever project you asked from.
- Profile: the work habits and preferences you approved. It goes into the sessions of every project.
- Writing rules: the rules for phrasing that you approved.
- Personal ideas: your own ideas that have nothing to do with a project.

The home is outside the project, so it never goes into the team repository.

## Rules and hooks

Claude follows workspace **rules** to organize documents and update the work log. Claude Code runs **hooks** to start the viewer and collect usage data.

### Rules

Rules are written instructions for Claude. They are in `.siloroot/CLAUDE.md`, and the project's `CLAUDE.local.md` loads that file. Claude Code reads `CLAUDE.local.md` every time a session opens, so Claude starts every session knowing the rules.

The rules tell Claude to do things like these:

- When something new comes up, look at what kind it is and keep it as a document in the matching folder.
- Each time a request is done, add one line to that day's work log.
- Collect what you need to confirm in `private/open-questions.md`.
- Read the roadmap and the decision records before opening code.

Rules are text that Claude reads and follows, so it can occasionally miss one. When that happens, say "keep that as a document" or "add it to the work log".

### Hooks

Hooks are scripts that Claude Code runs automatically at set points, such as when you start a session or send a message.

| When | What the hook does |
| --- | --- |
| When you open a session | Starts the viewer server and opens the browser. Puts the text of the team conventions into Claude's context. Tells you to update if the workspace is behind |
| When you send a message | Tells you if there are things to process, such as comments left in the viewer. Clears the trail of the last answer |
| When Claude reads and edits files | Writes down the documents it went through, in order. The viewer draws this as the trail |
| When an answer finishes | Records the time taken and the tokens used in this PC's [usage log](../reference/metrics.md) |

SiloRoot hooks need a workspace with a `.siloroot/config.json` file.

### Agreements that must hold go in conventions

Put the agreements your team must always follow as documents in `shared/conventions/`. For example, "API paths are plural nouns".

Claude Code loads conventions at the start of a session, after `/clear`, and after context compaction. If the combined text approaches the hook's output limit, the hook gives Claude a list of files to read. See [Adding conventions](../reference/viewer.md#adding-conventions) for the details.

### Your preferences go in your profile

If you say something should hold from now on, such as "From now on, always answer in Korean", Claude adds it to the profile in your home (`profile.md`). From then on it goes into the sessions of every project.

Habits Claude notices while working are not used right away. They are kept only as candidates, and only what you approve goes into your profile.

## Viewer

Read or edit workspace documents in the viewer. The viewer server is available on the same computer at `http://127.0.0.1:<port>`.

In the viewer you can:

- Read documents and edit them in place.
- Select a sentence and leave a comment. Claude handles comments when you send your next message.
- See how documents connect to each other in the connection graph.
- See the documents Claude read and edited in its latest answer, numbered in order. This is called the trail.

Each screen is described in detail in [Viewer](../reference/viewer.md).

## Skills

Skills are commands for tasks with a defined procedure, such as setting up a workspace or writing a study note.

| Skill | When to use it |
| --- | --- |
| `/siloroot:init` | To turn a folder into a workspace. Also to bring in existing documents or bring the workspace to the team |
| `/siloroot:note` | To study a technical concept through Q&A. A study note appears in your home |
| `/siloroot:verify` | When you say "검증해 줘" (verify me). Claude asks questions and records your understanding level |
| `/siloroot:feedback` | To process viewer comments and profile candidates. When a hook announces them, Claude calls it on its own |
| `/siloroot:update` | When a new version is out |
| `/siloroot:migrate` | To move documents in a version that changes the workspace layout. Rolling back is done here too |

## Next

- [A day with SiloRoot](./a-day.md): follow a day and see which documents appear for what you say.
- [Where documents go](./doc-places.md): see what goes in each folder.
