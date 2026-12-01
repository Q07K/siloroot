# How SiloRoot works

When you open a new Claude Code session, it doesn't know your past conversations. You have to explain again what you decided yesterday, the bug you fixed last week, and why you built something the way you did. Even if you keep records, the AI can't find and read them when they are scattered across chat apps, wikis and note apps.

SiloRoot collects these records in one folder of Markdown files inside the project. Claude writes documents into that folder as it works, and Claude in the next session reads the same documents and picks up from there. People see the same documents through the viewer.

This page goes through the four parts that make this work, in order: the workspace, the home, rules and hooks, and the viewer.

## Workspace

When you run `/siloroot:init`, a `.siloroot/` folder appears in the project. This folder is that project's workspace. Inside, it is split into two areas.

| Area | Who sees it | What goes in |
| --- | --- | --- |
| `shared/` | Can be shared with the team | Roadmap, requirements, decision records, design, issues, conventions |
| `private/` | Only you | Work log, open questions, notes, discussion records, viewer comments |

`shared/` shows up in `git status`. You choose whether to push it to the team repository when you commit. Claude does not commit without asking.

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

SiloRoot steers Claude in two ways. Keeping the two apart tells you what you can rely on.

### Rules

Rules are written instructions for Claude. They are in `.siloroot/CLAUDE.md`, and the project's `CLAUDE.local.md` loads that file. Claude Code reads `CLAUDE.local.md` every time a session opens, so Claude starts every session knowing the rules.

The rules tell Claude to do things like these:

- When something new comes up, look at what kind it is and keep it as a document in the matching folder.
- Each time a request is done, add one line to that day's work log.
- Collect what you need to confirm in `private/open-questions.md`.
- Read the roadmap and the decision records before opening code.

Rules are text that Claude reads and follows, so it can occasionally miss one. When that happens, say "keep that as a document" or "add it to the work log".

### Hooks

Hooks are small programs that Claude Code runs automatically at set times. They always run, regardless of what Claude decides.

| When | What the hook does |
| --- | --- |
| When you open a session | Starts the viewer server and opens the browser. Puts the text of the team conventions into Claude's context. Tells you to update if the workspace is behind |
| When you send a message | Tells you if there are things to process, such as comments left in the viewer. Clears the trail of the last answer |
| When Claude reads and edits files | Writes down the documents it went through, in order. The viewer draws this as the trail |
| When an answer finishes | Records the time taken and the tokens used in this PC's [usage log](../reference/metrics.md) |

Hooks run only in a folder that has `.siloroot/config.json`, that is, in a SiloRoot workspace. In other projects they do nothing.

### Agreements that must hold go in conventions

Put the agreements your team must always follow as documents in `shared/conventions/`. For example, "API paths are plural nouns".

When a session opens, a hook puts the full text of the conventions into Claude's context. It does it again after `/clear` and after the conversation is compacted. Claude knows those agreements as it works, without being told "read the conventions first".

### Your preferences go in your profile

If you say something should hold from now on, such as "From now on, always answer in Korean", Claude adds it to the profile in your home (`profile.md`). From then on it goes into the sessions of every project.

Habits Claude notices while working are not used right away. They are kept only as candidates, and only what you approve goes into your profile.

## Viewer

Claude reads documents as files, but people find a screen easier. The viewer shows the workspace's documents in your browser. The address is `http://127.0.0.1:<port>`. It opens only on this PC and sends nothing out.

In the viewer you can:

- Read documents and edit them in place.
- Select a sentence and leave a comment. Claude handles comments when you send your next message.
- See how documents connect to each other in the connection graph.
- See the documents Claude read and edited in its latest answer, numbered in order. This is called the trail.

Each screen is described in detail in [Viewer](../reference/viewer.md).

## Skills

For most things you just ask in plain words, but a few jobs can be called as skills.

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
