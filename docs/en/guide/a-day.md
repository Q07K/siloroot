# A day with SiloRoot

Follow a day of adding offline support to a to-do app. See what gets recorded as you propose the feature, decide how to build it, and fix a bug.

## Morning: you open a session

Open a Claude Code session in the same project. A startup hook opens the viewer and loads the team conventions. For example, if `shared/conventions/` contains an agreement to use plural nouns in API paths, Claude receives it at the start of the session.

The workspace rules ask Claude to check the roadmap and decision records before opening the code. That helps avoid reopening settled questions or repeating completed work. See [How SiloRoot works](./how-it-works.md#rules-and-hooks) for what hooks do automatically and what Claude does by following the rules.

## Daytime: documents appear as you work

Work with Claude as usual. The workspace rules ask Claude to record ideas, decisions, and issues in their respective folders. If a record is missing, ask Claude to write it up.

### When something you want to build comes up

> The app freezes on the subway. I want to use it offline.

Claude writes the proposal in `shared/ideas/offline-sync.md`. Once you decide when to build it, Claude also updates the roadmap.

> Let's build that now.

Claude lists the feature under "지금" (now) in `shared/roadmap.md` and writes the requirements in `shared/requirements/offline-sync.md`. It updates the idea's status to `진행 중` (in progress).

### When you decide something

> Let's use SQLite for the on-device store.

Claude writes down why you chose SQLite and what other options you considered in `shared/decisions/sqlite-local-store.md`. If the storage question comes up again, you can look up the reasons for that choice.

### When you ask about a concept

> What is a CRDT? How is it different from last-write-wins?

Claude saves the explanation in `study/crdt.md` in your personal home folder, where you can reuse it across projects.

> Let the last write win on conflicts.

Claude records how the app will resolve conflicts in `shared/decisions/last-write-wins.md`. A link from the study note to this decision lets you revisit a concrete example when you review the concept.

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

Claude adds one line to the work log at the end of a request so you can see where to pick up later. The log uses one file per day, such as `private/worklog/2026-11-27.md`, and points to decision records or measurements for details.

Claude keeps anything you need to confirm in `private/open-questions.md`. Once the app starts using SQLite, Claude records that in the decision's "반영" (implementation) section and updates the roadmap, requirements, and issues as needed.

## Evening: look back at the day in the viewer

Open "연결" (Connections) in the viewer to find the idea, decisions, and issues for offline support. Follow the lines to see how the records relate.

![The connection graph of the example workspace. Documents are grouped by folder and into shared, private and home areas, and the documents Claude read and edited are numbered 1 to 7](/images/viewer-graph.png)

Each dot represents a document. Dots are grouped by folder within the `shared`, `private`, and `home` areas. Numbers show the order in which Claude read or edited documents during the latest response. This is the **trail**. New documents and links have their own markers. Both sets of markers show until you send your next message.

Click a node to open that document in a side panel. You can edit it right away with the pencil button, or select a sentence to leave a comment.

When you send your next message, a hook tells Claude about your comments. Claude uses `/siloroot:feedback` to review and address them. See [Editing and comments](../reference/viewer.md#editing-and-comments) for the viewer controls.

## In between: study and habits

Besides the work, other things build up too.

- **Study**: learn a concept through Q&A with `/siloroot:note`. When questions drift to a neighboring topic, the note is split and the parts are linked.
- **Verify**: say "검증해 줘" (verify me, `/siloroot:verify`), and Claude asks questions, grades your answers and updates the note's understanding level. Because the explanations in a note are usually written by AI and can be wrong, one of the questions asks you to find what in the note might be wrong.
- **Real-world log**: passing the Q&A does not show that the idea holds up in practice; using it does. So when you use a concept you studied in a project, the note's "실전 기록" (real-world log) gets a line saying whether it held, was wrong, or needed a fix. When a project issue is closed as resolved, Claude adds that line to the notes for the concepts it relied on.
- **Preferences**: say "From now on, always …", and it goes into the profile in your home (`profile.md`) and is used in every project.
- **Habits**: habits Claude notices while working stay as candidates only. They are not used until you approve them.

## The next day: no need to explain again

In the same project, say "Let's pick up the offline feature from yesterday." Claude can check the work log to see where you stopped and read the decision record to see why you chose SQLite before continuing.
