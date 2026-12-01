# A day with SiloRoot

Follow one day of building a to-do app and see which document appears for what you say. The viewer picture below is a workspace made from this example.

::: tip The rules direct this
"A document appears" below is what the SiloRoot rules block (`.siloroot/CLAUDE.md`) tells Claude to do. It is not enforced the way a hook is, so if Claude misses one, say "keep that as a document". What the hooks do themselves (starting the viewer, putting conventions in context, recording the trail) is marked separately.
:::

## Morning: open a session

Open a Claude Code session in the same project.

- **Hook**: the viewer server starts and the browser opens
- **Hook**: the text of the team conventions (`shared/conventions/`) goes into Claude's context. For example, "API paths are plural nouns"
- **Rules**: before opening code, Claude reads the roadmap and the decision records first, so it knows what is already decided or done

## What you say and the documents that appear

| When you say | Created or changed |
| --- | --- |
| "The app freezes on the subway. I want to use it offline" | Idea `shared/ideas/offline-sync.md` |
| "Let's build that now" | A row in the roadmap's "Now" column and requirement `shared/requirements/offline-sync.md`. The idea's status becomes in progress |
| "Let's use SQLite for the on-device store" | Decision record `shared/decisions/sqlite-local-store.md` |
| "What is a CRDT? How is it different from last-write-wins?" | Study note `study/crdt.md` in your home. Concepts collect in your home, not the project |
| "Let the last write win on conflicts" | Decision record `shared/decisions/last-write-wins.md`, linked with the study note |
| "Items show up twice after reconnecting. Find the cause" | Once the cause is found, issue `shared/issues/sync-duplicate-items.md` (what happened, cause, fix) |
| "Write up this meeting as a document" | Claude picks the right place and uses that folder's `README.md` template. If no place fits, it asks before creating a folder |

One conversation can move between ideas, decisions, study and bugs like this. When Claude finishes an answer, it says in one line which documents it created or split. Ask it to merge them and it will.

The full table of what goes where is in [Where documents go](./doc-places.md).

## Each time a request is done

- **Rules**: Claude adds one line about what it did to that day's work log (one document a day, such as `private/worklog/2026-11-27.md`). It points to decisions and measurements by path instead of repeating them
- **Rules**: what needs your confirmation goes to `private/open-questions.md`
- **Rules**: once a decision is reflected in the code, Claude updates the decision's "reflected" section and the status of the roadmap, requirements and issues

## Look in the viewer

Open "연결" (Connections) in the viewer to see what appeared today.

![The connection graph of the example workspace. Documents are grouped into shared, private and home areas and by folder, and the documents Claude read and edited are numbered 1 to 7](/images/viewer-graph.png)

- **Hook**: the documents Claude read and edited in its last answer are numbered in order (the trail). It clears when you send a new message
- Documents and links created since your last message stay marked until you send the next one
- Click a node to open the document in a side panel. Edit it with the pencil, or select a sentence to comment on it

Your comments are announced by a hook as "things to process" when you send the next message, and Claude handles them with `/siloroot:feedback`. The screens are described in [Viewer](../reference/viewer.md).

## Study and habits

- `/siloroot:note`: learn a concept through Q&A. When questions drift to a neighboring topic, the note is split and linked
- "검증해 줘" (verify me, `/siloroot:verify`): Claude asks questions, grades your answers and updates the note's understanding level
- "From now on, always …": Claude writes a profile candidate first, takes your words as approval and adds it to `profile.md` in your home. From then on it goes into every project's sessions
- Habits Claude notices while working stay candidates and are not used until you approve them

## The next day

When you open a new session, the rules, conventions and your profile go in again, and Claude can read the roadmap, the decision records and yesterday's work log as files. You don't need to explain yesterday's conversation again.
