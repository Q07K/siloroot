# SiloRoot

**English** | [한국어](README.ko.md)

A Claude Code plugin that keeps what you decided, the problems you hit, and what you learned while working with AI in one folder of Markdown files, so the AI in your next session reads it again and works from it.

It gathers notes scattered across tools (silos) into one folder of Markdown files (the root). The Markdown files are the source of truth: people read them in a local viewer, and the AI reads and writes the files directly. This is an early version (v0).

![The connection graph in the SiloRoot viewer. Documents are grouped into shared, private and home areas and by folder, and the documents Claude read and edited are numbered 1 to 7](docs/public/images/viewer-graph.png)

The connection graph of a sample workspace. Documents gather by folder, and the numbers show the order in which Claude read and edited them during its last answer.

## What it does

- **Puts the rules in context every time.** The workspace rules load in every session through `CLAUDE.local.md`, and a session-start hook puts the full text of the team conventions (`shared/conventions/`) into context. You don't need to tell Claude to read them first, and they come back after `/clear` and after the conversation is compacted.
- **Keeps documents apart even when the conversation isn't.** One conversation can move between study, ideas, decisions and bugs; Claude looks at what kind of content came up, picks its place, writes it there and links the documents. A decision goes to a decision record, a problem to an issue, a concept question to a study note. This comes from the rules block, so it is not enforced the way a hook is.
- **Keeps a record of the work.** Each time Claude finishes a request, it adds a line to that day's work log, and it collects what needs your confirmation in one place.
- **Lets people use a viewer.** In a viewer that only opens on this PC, you read documents, edit them and comment on sentences. The connection graph shows the links between documents and, in order, the documents Claude went through in its last answer.
- **Keeps study and habits in your home.** Study notes from Q&A, work habits you approved and writing rules collect in one home folder per person and are used in every project.

## Who it is for

- A good fit
  - You work on a project with Claude Code over a long time and want to keep decisions and context
  - You want your documents as Markdown files, next to the code repository
- Not a good fit
  - You want to spend as few tokens as possible. Putting rules and conventions in context every time and writing records costs extra tokens. You can measure how much with the [usage log](docs/en/reference/metrics.md)
  - You only use tools other than Claude Code or Codex (a local LLM, another chat app)
  - You need English templates. Templates and skill text are Korean only for now

## Requirements

- Claude Code
- Node.js on your `PATH` (the hooks and the viewer run with `node`)

## Install

```powershell
claude plugin marketplace add Q07K/siloroot
cd <folder to use as your workspace>
claude plugin install siloroot@siloroot --scope project
```

To use a local clone instead, replace the first line with `claude plugin marketplace add <path to the clone>`.

Then open Claude Code in that folder and run `/siloroot:init`.

### Let Claude do it

You can also ask Claude Code in plain words instead of typing the commands. This is handy where you don't open a separate terminal, such as the desktop app. Open the folder you want as your workspace as a project in Claude Code and say:

```text
Install the SiloRoot plugin in this project. The marketplace is Q07K/siloroot.
```

- Claude runs the two commands above in the open project folder. You don't need to give a path or `cd`. Depending on your permission settings, you may need to approve the command once.
- The conversation where you asked does not get the plugin. When the install finishes, open a new session in the same project and run `/siloroot:init`.
- Updates work the same way. Ask "Update the SiloRoot plugin in this project" and Claude runs `claude plugin update siloroot@siloroot --scope project`. Open a new session to apply it.

### Use from Codex

SiloRoot also works from Codex. Install and hook trust are in [Use from Codex](docs/en/reference/codex.md).

## First steps

1. Open a new session in the folder where you installed it and run `/siloroot:init`. The first time, it asks where to put your home; when it finishes, the viewer opens.
2. Work as usual. For example:
   - "Let's make access tokens expire after 15 minutes" → a decision record
   - "Find the cause of this error" → an issue once the cause is found
   - "What is a CRDT?" → a study note in your home
   - "Write up this meeting as a document" → a document in the right place, using that folder's template
3. Open "연결" (Connections) in the viewer. New documents and links are marked, and the documents Claude read and edited are numbered in order.

If the project already has Markdown documents, init offers to copy them into the right places. In a team repository you can try it alone first and bring it to the team later ([Created files](docs/en/reference/workspace.md)).

## Skills

| Skill | When |
| --- | --- |
| `/siloroot:init` | Turns the folder into a workspace. Creates only missing files and opens the viewer. Offers to copy the project's existing Markdown into the right places. You can try it alone in a team repository first, then bring it to the team |
| `/siloroot:search` | Find past records and check source lines. Open **연결 → 흔적** in the local viewer to distinguish search candidates from lines returned to the agent |
| `/siloroot:context` | Check rules, dependencies and the impact of changes on a document |
| `/siloroot:note` | Learn a technical concept through Q&A. Creates and extends study notes. When questions drift to a neighboring topic, splits it into its own note and links the two |
| `/siloroot:verify` | Say "검증해 줘" (verify me). Claude asks questions, grades your answers, and updates the verification log and understanding level |
| `/siloroot:feedback` | Processes comments and web edits left in the viewer, and records user-profile candidates (work habits and preferences Claude noticed). When you say "from now on, always …", Claude still writes a candidate first, takes your words as approval, and adds it to your profile (`profile.md` in your home). The hooks tell you when there is something to process, including candidates waiting in your home |
| `/siloroot:update` | Gets a new plugin version (asks first), refreshes the managed block and guide documents in the workspace and the home, restarts the viewer servers on the new version, and shows what changed in that version. Run it whenever a new version is out |
| `/siloroot:migrate` | Moves an older workspace layout to the new one (migration). Only needed when a version changes the layout. Shows the changes first, asks for approval, and keeps a backup so you can roll back |

One conversation can move freely between study, ideas, decisions, and projects. The conversation stays as it is; Claude looks at what kind of content came up, files it in the right folder, and links the documents to each other. The rules live in the workspace's `CLAUDE.md` block.

## Updating

When a new version is out, run `/siloroot:update`. It asks before upgrading the plugin, refreshes the workspace and shows what changed. Turning on auto-update, moving the workspace layout (migration) and rolling back are in [Updating](docs/en/reference/update.md).

## More

User guide site: <https://q07k.github.io/siloroot/en/>. The same text is in this repository's `docs/` as Markdown.

| Document | What's in it |
| --- | --- |
| [Getting started](docs/en/guide/getting-started.md) | Installing, what init asks, the first session |
| [How SiloRoot works](docs/en/guide/how-it-works.md) | The workspace and home, rules and hooks, the viewer, skills |
| [A day with SiloRoot](docs/en/guide/a-day.md) | Which documents appear for what you say, what hooks do and what the rules direct |
| [Where documents go](docs/en/guide/doc-places.md) | Places in a project and in your home, and where each event in a conversation goes |
| [FAQ](docs/en/guide/faq.md) | Tokens, other tools, working with a team, personal documents, updates |
| [Created files](docs/en/reference/workspace.md) | Project and home folders, bringing in existing documents, trying it alone in a team repository and bringing it to the team |
| [Updating](docs/en/reference/update.md) | The update flow, auto-update, migrations and rollback |
| [Viewer](docs/en/reference/viewer.md) | Screens, the connection graph, the trail, the document view, what the hooks do |
| [Usage log](docs/en/reference/metrics.md) | Time and token records for each step, and how to see the summary |
| [Use from Codex](docs/en/reference/codex.md) | Installing in Codex, trusting hooks, the two ways rules get in |

## Development

```powershell
npm test
claude plugin validate .
```

Versions are bumped when a release goes out, not with every pull request. Features build up on `main` and ship together as one minor version (0.x.0); a fix to a released version ships right away as a patch version (0.x.y). To try `main` before it is released, load the clone for one terminal session:

```powershell
claude --plugin-dir <path to the clone>
```

This applies only to that session. While you do this, turn off the installed SiloRoot for the project so its hooks do not run as well (`claude plugin disable siloroot@siloroot --scope project`), and turn it back on afterwards (`claude plugin enable siloroot@siloroot --scope project`).

The privacy test reads banned words from `test/banned-words.local.txt` (one word per line), which is not committed. Without that file the test runs with no banned words.

The README and the user guide (`docs/`, VitePress) exist in English (`README.md`, `docs/en/…`) and Korean (`README.ko.md`, `docs/…`). When you change one, change the other too. To preview the guide, run `npm install` and then `npm run dev` in `docs/`; GitHub Actions publishes it to GitHub Pages when it lands on `main`.

## License

MIT

The viewer bundles the Pretendard variable font (`viewer/fonts/PretendardVariable.woff2`, Pretendard 1.3.9 by Kil Hyung-jin), licensed under the SIL Open Font License 1.1. See `viewer/fonts/LICENSE-Pretendard.txt`.
