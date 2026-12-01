# A day with SiloRoot

Using one day of building a to-do app as an example, this page follows what you say and which documents appear. The viewer picture on this page is also a workspace made from this example.

::: tip Who does what is marked
Items marked **Hook** are done automatically by Claude Code, so they always happen. Items marked **Rules** are done by Claude after reading the rules, so they can occasionally be missed. If one is missed, say "keep that as a document". The difference between the two is in [How SiloRoot works](./how-it-works.md#rules-and-hooks).
:::

## Morning: you open a session

Open a Claude Code session in the same project. There is nothing else to do.

- **Hook**: the viewer server starts and the browser opens.
- **Hook**: the text of the team conventions (`shared/conventions/`) goes into Claude's context. Claude knows an agreement such as "API paths are plural nouns" from the start.
- **Rules**: before opening code, Claude reads the roadmap and the decision records first, to check whether the work is already decided or done.

## Daytime: documents appear as you work

Work with Claude as usual, talking it through. Even without asking it to write documents, Claude looks at what kind of thing came up and keeps a document in the matching place.

### When something you want to build comes up

> The app freezes on the subway. I want to use it offline.

An idea document, `shared/ideas/offline-sync.md`, appears.

> Let's build that now.

A row goes into the "지금" (now) column of the roadmap (`shared/roadmap.md`), and a requirement document, `shared/requirements/offline-sync.md`, appears. The idea document's status changes to `진행 중` (in progress).

### When you decide something

> Let's use SQLite for the on-device store.

A decision record, `shared/decisions/sqlite-local-store.md`, appears. Along with what you decided, it keeps why you decided it and what you ruled out.

### When you ask about a concept

> What is a CRDT? How is it different from last-write-wins?

This question collects in your home, not the project. A study note, `study/crdt.md`, appears in your home, because a concept can be useful in other projects too.

> Let the last write win on conflicts.

This time you decided something, so a decision record, `shared/decisions/last-write-wins.md`, appears. It and the study note above are linked to each other.

### When something goes wrong

> Items show up twice after reconnecting. Find the cause.

Once the cause is found, an issue document, `shared/issues/sync-duplicate-items.md`, appears. It keeps what happened, the cause and the fix, so if a similar problem comes up again, this document is the first place to look.

### When you ask for a document yourself

> Write up this meeting as a document.

Claude picks the right place and creates the document using the template in that folder's `README.md`. If no place fits, it asks before creating a new folder.

### Mixing topics is fine

As above, one conversation can move between ideas, decisions, study and bugs. Let the conversation flow, and Claude splits the documents by kind.

When Claude finishes an answer, it tells you in one line which documents it created or split this time. If you don't like how it split them, say "merge them".

Which kind of talk goes to which place is laid out as a table in [Where documents go](./doc-places.md).

## Each time a request is done

Each time Claude finishes a request, it tidies up.

- **Rules**: it adds one line about what it did to that day's work log (one document a day, such as `private/worklog/2026-11-27.md`). It doesn't repeat decisions or measurements, only the path of that document.
- **Rules**: what you need to confirm goes to `private/open-questions.md`.
- **Rules**: once a decision is reflected in the code, it updates the decision record's "반영" (reflected) section and the status of the roadmap, requirements and issues to match where things stand.

## Evening: look back at the day in the viewer

Open the "연결" (Connections) screen in the viewer to see the documents and links that appeared today at a glance.

![The connection graph of the example workspace. Documents are grouped by folder and into shared, private and home areas, and the documents Claude read and edited are numbered 1 to 7](/images/viewer-graph.png)

Here is what you can see in the graph:

- Documents gather by folder, and folders are grouped again into three territories: shared, private and home.
- **Hook**: the documents Claude read and edited in its latest answer are numbered in order. This is called the trail. It clears when you send a new message.
- Documents and links created since your last message stay marked until you send the next one.

Click a node to open that document in a side panel. You can edit it right away with the pencil button, or select a sentence to leave a comment.

When you send your next message, the **Hook** announces your comments as "things to process", and Claude handles them with `/siloroot:feedback`. The viewer screens are described in detail in [Viewer](../reference/viewer.md).

## In between: study and habits

Besides the work, other things build up too.

- **Study**: learn a concept through Q&A with `/siloroot:note`. When questions drift to a neighboring topic, the note is split and the parts are linked.
- **Verify**: say "검증해 줘" (verify me, `/siloroot:verify`), and Claude asks questions, grades your answers and updates the note's understanding level.
- **Preferences**: say "From now on, always …", and it goes into the profile in your home (`profile.md`) and is used in every project.
- **Habits**: habits Claude notices while working stay as candidates only. They are not used until you approve them.

## The next day: no need to explain again

When you open a new session, the rules, conventions and your profile go in again. Claude can read the roadmap, the decision records and yesterday's work log as documents.

So you don't need to explain again what you did and decided yesterday.
