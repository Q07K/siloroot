# Getting started

From installing to creating a workspace and opening your first session.

## Requirements

- Claude Code
- Node.js on your `PATH`. The hooks and the viewer run with `node`

To use it from Codex, see [Use from Codex](../reference/codex.md).

## Install

Install the plugin in the folder you want as your workspace (usually a code repository).

```powershell
claude plugin marketplace add Q07K/siloroot
cd <folder to use as your workspace>
claude plugin install siloroot@siloroot --scope project
```

Where you don't open a separate terminal (such as the desktop app), open that folder as a project in Claude Code and ask in plain words.

```text
Install the SiloRoot plugin in this project. The marketplace is Q07K/siloroot.
```

The conversation where you asked does not have the plugin yet. When the install finishes, open a new session in the same project.

## Create the workspace

Run `/siloroot:init` in the new session. Claude shows what it will create and asks a few things.

| Question | What it means |
| --- | --- |
| Whether to go ahead | It shows the files first. Files that already exist are left alone |
| Solo / share with the team | Asked only in a git repository. Solo puts all of `.siloroot/` in this PC's git exclude list, so team files and `git status` stay as they were |
| Home location | Asked once. Your home is one folder per person where study notes and your profile collect. The default is `<user folder>/siloroot-home`. The path after your user folder must not contain spaces ([FAQ](./faq.md#what-if-my-home-path-has-a-space)) |
| Home write access | The home is outside the project, so Claude Code may ask for permission every time it writes there. Claude asks whether to add the home folder to this project's personal settings (`.claude/settings.local.json`) |
| Bringing in existing documents | If the project already has Markdown files, it guesses a place for each, shows a table and asks whether to copy them in. The originals are not touched |

When it finishes, the viewer opens in your browser at `http://127.0.0.1:<port>`. It only opens on this PC.

The created folders are described in [Created files](../reference/workspace.md).

## Open a new session

The SiloRoot rules are loaded by the project's `CLAUDE.local.md`, so they apply **from the next session, not the one where you ran init**. Open a new session in the same project.

When a session starts:

- The viewer server starts and the browser opens (not if it is already open)
- If there are team conventions (`shared/conventions/`), their text goes into Claude's context
- If the workspace is behind the installed plugin, you are told to update. Things to process, such as comments left in the viewer, are announced when you send a message

## Next

- [A day with SiloRoot](./a-day.md): what you say and which documents appear
- [Where documents go](./doc-places.md): what goes in each folder
