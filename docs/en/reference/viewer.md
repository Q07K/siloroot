# Viewer

Read, edit, and comment on workspace Markdown files in the browser. The "연결" (Connections) screen shows links between documents and the order in which Claude read or edited them.

Open the viewer from the same computer at `http://127.0.0.1:<port>`. Look up the port number in the `port` field of `.siloroot/config.json`.

## When the viewer starts

When you open a session, a hook starts the viewer server and opens it in the browser. If a viewer tab is already open, or the session restarted after the conversation was compacted, it doesn't open the browser again.

In a layout 3 or later project, it starts the home's viewer server too. The browser opens only the project viewer.

## Screen layout

On a wide screen there is a sidebar on the left. The sidebar has a search box and the list of screens, and the content floats on a rounded panel to its right.

- Collapse it with the button at the top of the sidebar, and only a strip of icons remains. Hover an icon to see its name.
- Click the magnifier in the collapsed strip, and the sidebar expands and puts you in the search box.
- The browser remembers the collapsed state.
- At 760px wide or less, a top bar is used instead of the sidebar.

When a document changes, the screen redraws right away without a reload. New documents and newly added lines are briefly highlighted in yellow.

## Connection graph

The "연결" (Connections) screen draws the workspace's documents as nodes and the connections between documents as lines.

### What gets connected

The `related` property of a document and backtick paths in the body become lines. By default it draws all of these:

- Every type of connection
- Common documents such as rules, indexes, ledgers and logs
- Archived documents and documents with no connections

If a document is created or deleted while you are looking, nodes and lines are added and removed without a reload.

### Folders and territories

Documents gather by folder into one circle. This circle is called a cluster. Within a folder, documents with more connections sit nearer the center of the circle.

In a layout 3 or later project, the folder circles are grouped again into three territories: shared, private and home. A territory is drawn as a lightly tinted shape with an icon (open lock, lock, house) and a name. Hover the name to see who can see that area. Territories don't overlap.

- The home territory draws only the home notes that this project's documents point to. Each note shows how many project documents point to it (`← 4`).
- Lines going to another folder or another territory are not drawn one by one but gathered into bundles. At a territory's border they gather at a gate and run on as a band side by side.
- Lines don't cross other nodes; they curve around them.

### Controls

| What you want | How |
| --- | --- |
| Zoom in and out | Mouse wheel |
| See everything | "맞춤" (fit) in the graph header. Everything fits without being covered by the legend or side boxes |
| Move a folder | Drag its circle or the folder name |
| Hide a folder | Click that folder in the legend at the bottom left. Fold the legend with the button at its top |
| Turn off connection types or common documents | "필터" (filter) in the graph header. If anything is turned off, the button shows how many |
| See document names | Zoom to 150% or more, or hover a node |
| Open a document | Click a node to open it in the side panel; double-click to open it on the document page |

Select or hover a document, and its lines are highlighted.

### Documents in other workspaces

A connection that points to another workspace, such as `home:…` or `<name>:…`, is drawn as a dim "outside node" for each document it points to, grouped by workspace. The viewer reads only the documents pointed to, and no other documents in that workspace.

- Click an outside node, and that document appears in the side panel. Documents in other workspaces are read-only.
- Click the territory title or the button in the panel, and that workspace's viewer opens in a new tab. If that viewer is off, it tells you.

## Trail: the documents Claude went through

When you return to the graph from another tab, the viewer reuses its layout and paths for the same documents. On reopening, the server shows its saved graph while checking for changes. The first visit and recovery from an invalid index require a full scan.

With more than 2,000 documents, the Connections tab uses WebGL 2 to draw every document and connection that passes your filters. Overlapping lines look darker. Click a folder name to zoom in or select a point to open the document. Drag a point to move it or drag the background to pan.

Adding, removing or moving ordinary documents refreshes affected documents and links. Policy changes, external references and large batches can trigger a full refresh. Keep `graph-index-private.json` in the private state directory. It contains private document data.

The **trail** shows the documents Codex or Claude Code read or edited during a reply. Open **연결 → 흔적** in the local viewer. Follow the most recent session or select one session to keep it in view.

When using `/siloroot:search`, candidates appear separately. Multiple lines from the same document count as one document. Select a row such as **9행 읽음** to highlight line 9 with its surrounding source. The viewer shows the current file, so edits can change what appears at that line.

With WebGL 2 unavailable, the viewer falls back to the standard graph. Zoom out below 65% to see folders and click a circle to browse 500 documents at a time in large workspaces.

The server loads ordinary document bodies on demand. Refresh if the file has changed since the page loaded. Standalone HTML files still include the text.

In this fallback view, above 2,000 eligible documents the viewer shows up to 500 local documents, prioritizing the trail, neighbors and recent changes. Search covers the entire workspace in both views. A read-only state directory can prevent trail recording.

- Each node gets the number of the step at which it was visited. A document visited twice has two numbers, like `2·6`.
- If two documents visited one after the other are already connected, that line fills with color from the earlier document toward the next. Reads use the accent color and edits use yellow.
- Two documents that aren't connected show their order only by number, without a line.
- The most recent node has a pulsing ring.
- Hover a node a subagent read, and it shows "N번 · 서브에이전트가 읽음" (step N · read by a subagent).

Under the "흔적" (trail) button at the top right is a list box that shows the visit order three rows high and scrolls to the most recent row. Click the "흔적" button to turn the trail off.

The trail clears when you send a new message. If several sessions are running in the same folder at once, it shows the trail of the session that moved most recently.

### What counts

Read, Edit, Write, MultiEdit and NotebookEdit count, and so does a Bash command that contains a document path as is. Grep and Glob don't count.

## Marking what's new

Documents and connections created since you sent your last message are marked separately on the graph until you send the next message. Everything created in that time counts, not only what Claude made.

- A new document gets a tinted ring and a "새" (new) tag at the lower right of the node.
- A new line is drawn thick with a soft glow. It uses a different color so it isn't confused with the trail.
- In the trail list, rows for new documents also get "새", and the top shows how many new documents and new connections there are.

Documents that show up again because you changed a filter don't count as new. If the viewer server was off when you sent the message, counting starts from the first view drawn after the server starts.

## Document view and side panel

The document page and the side panel that opens when you click a node in the graph use the same document view.

### Reading

- At the top are one line of properties (type · status · date · tags) and the title.
- Under the title, click the count buttons for "관련 · 가리킴 · 가리켜짐 · 피드백" (related · links out · links in · feedback) to open those lists.
- As you scroll, the status, title and the section you are reading stick to the top as one line, and below it a line fills up as you read.
- When the document view is 960px wide or more, the table of contents sits to the right of the body and marks the section you are reading. When it is narrower, open it with the "목차" (contents) button at the bottom right.

### Editing and comments

- Edit your own documents with the pencil button in the header.
- Select a sentence in the body, and a comment box appears above it. Enter sends, Shift+Enter starts a new line, and Esc closes it. To comment on the whole document, select the title and comment.
- When you send your next message, a hook tells Claude about the comments you left, and Claude handles them.

If you try to leave the panel while you have text you were writing, it asks "쓰던 내용이 사라집니다. 계속할까요?" (What you were writing will be lost. Continue?). File changes that arrive while you write are applied after you finish.

### Where the side panel goes

The side panel moves depending on the space beside the graph. That's why it still works when you split the screen in half or into 2 to 4 parts.

| Space | Panel position |
| --- | --- |
| At least 360px left beside the graph | Right |
| Otherwise, if the graph is at least 640px tall | Bottom (58% of the height) |
| Neither | Covers the whole graph |

- Drag the left edge of the right-side panel to change its width. The browser remembers it, and double-clicking the edge returns it to the original width.
- While the panel is open, the clicked node and its neighbors are highlighted, and the graph moves so they aren't hidden by the panel.
- Links inside the panel open in the panel.
- Close it with the X in the header row or Esc. The other button in the header row is "문서 화면으로" (to the document page) for your own documents, and a button that opens it in that viewer for another workspace.
- Editing or leaving a comment in the panel keeps the graph layout and the panel as they are.
- The trail list box steps to the left of the right-side panel when it opens, and hides while a bottom or full panel is open.

## The "나" (me) screen

This screen shows how you are using SiloRoot and what Claude knows about you. In a layout 3 or later project it is in the home viewer, and the project viewer's "나" has a link to the home viewer.

### Usage radar

At the top is a five-axis radar computed from your folder's records.

| Axis | What it counts |
| --- | --- |
| Study depth | Study notes that passed verification |
| Study breadth | Distinct fields in study notes' `tags` |
| Follow-through | Closed questions and finished ideas |
| Consistency | Days with a record in the last 14 days |
| Training the AI | Rule and profile candidates you decided, and comments handled, in the last 30 days |

Click an axis to see its formula, target and evidence. Below that, each axis is compared with a week ago.

### AI comment

Next to the radar is Claude's comment (`ai-comment.md`). It is Claude's opinion, not approved information. In the first session after 9 a.m. each day, a hook asks Claude to update it, and the top of the box shows when it was last written and when the next update is due.

### What Claude is using about you

Further down is the information about you that Claude is currently using, with its evidence.

- Approved entries in your profile (`profile.md`)
- Pending candidates and rejected candidates
- Writing rules

If an item is wrong, press "이건 아니에요" (that's not right) to leave a comment.

## Home viewer

The home viewer's graph is drawn the same way.

- The home folders and the documents at the top of the home gather in one green home territory.
- Each project that home notes point to gets its own gray territory. That territory draws only the documents pointed to, as nodes.
- In the legend, each project has one row under "projects".

## Details

This section sums up what the viewer-related hooks do. Hooks run only in folders that have `.siloroot/config.json`.

### When a session opens

- Starts the viewer server and opens it in the browser.
- If the viewer server running for that folder is an older version than the installed plugin, stops it and starts the current version. Open tabs reload by themselves when they reconnect to a server of a different version. Tabs served by a 0.5.1 or older server can't, so Claude tells you to reload them.
- If the workspace is behind the installed plugin, tells you to update.

### Adding conventions

In a layout 3 or later project, another hook puts the text of the conventions (`shared/conventions/`) into Claude's context when a session opens. That is why Claude follows the conventions without being told to read them.

- It puts them in again after `/clear` and after the conversation is compacted.
- Each document goes in with its path, and with the properties at the top removed.
- The folder guide (`README.md`) and documents whose `status` is `폐기` (dropped) or `바뀜` (replaced) are left out.
- Claude Code limits one hook output to 10,000 characters and shows only the beginning of anything longer. So above 9,000 characters, it puts in the list of documents and their paths instead of the text, and tells Claude to read them all before starting.
- The home has no conventions place, so nothing goes in there.

### When you send a message

- If there is feedback to process (viewer comments, web edits and so on), it tells you.
- Clears that session's trail and writes the time of the new message to `.siloroot/state/trail/turn.json`.
- When this time changes, the viewer server saves the list of documents and connections at that moment to `.siloroot/state/turn-base.json` as a baseline. After that, it marks what is new on the graph.

### Recording the trail

- Two background hooks (`"async": true`) write down the document path each time Claude uses a tool. Claude doesn't wait for these hooks.
- The trail is kept in `.siloroot/state/trail/<session>.jsonl`. It records only the time, the document path, read or edit, and the subagent id.
- Trail files of other sessions not used for more than 7 days are removed.

### Older folders

In a 0.1.x-style folder (documents kept at the top of the project) that already had a `.gitignore`, you need to add `.siloroot/state/` to it yourself.
