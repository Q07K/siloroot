# Getting started

Install SiloRoot in Claude Code and set up a workspace for decisions and work logs. You'll start a new session after installation to load the setup command, then start another one after setup to load the workspace rules.

## Requirements

- **Claude Code** installs the plugin and creates the initial workspace.
- **Node.js** runs the viewer server and its startup script. Run `node --version` in a terminal to check that it is installed.

To use an existing workspace with Codex, see [Use from Codex](../reference/codex.md).

## 1. Install the plugin

Install it in the folder you want to use as your workspace. Usually that is the code repository you are working in.

```powershell
claude plugin marketplace add Q07K/siloroot
cd <folder to use as your workspace>
claude plugin install siloroot@siloroot --scope project
```

The first line tells Claude Code about the SiloRoot marketplace. The last line turns the plugin on for this project only. Other projects are not affected.

Where you don't open a separate terminal, such as the desktop app, open that folder as a project in Claude Code and ask in plain words.

```text
Install the SiloRoot plugin in this project. The marketplace is Q07K/siloroot.
```

::: tip Open a new session after installing
After installation, open a new session in the same project. The new session loads the plugin and makes `/siloroot:init` available.
:::

## 2. Create the workspace

Run `/siloroot:init` in the new session. Claude shows the files and folders it will create and asks how you want to set up the project.

### Solo or shared with the team

If the project is a git repository, this is the first question.

- Choose **share with the team** (팀과 나누기) to make new documents under `.siloroot/shared/` visible in `git status`. You choose which documents to commit.
- Choose **solo** (혼자 쓰기) to add the entire `.siloroot/` folder to this computer's Git exclude list. If you want to share it later, see [Bringing it to the team](../reference/workspace.md#bringing-it-to-the-team).

### Where to put your home

Choose a location the first time you set up your home. This personal folder holds study notes and approved preferences across projects. The default location is `<user folder>/siloroot-home`.

If you choose a custom location, check the [rules for spaces in the home path](./faq.md#what-if-my-home-path-has-a-space).

The same question also asks about write access to the home. The home is outside the project, so Claude Code may ask for permission every time it writes there. If you choose "더함" (add), the home folder is added to this project's personal settings (`.claude/settings.local.json`), so you get fewer of those prompts.

### Whether to bring in existing documents

If the project already has Markdown documents, Claude guesses which place each one fits, shows them in a table, and asks whether to copy them in. It copies, so the originals stay where they are. Details are in [Created files](../reference/workspace.md#bringing-in-existing-documents).

### When it finishes

When setup finishes, the viewer opens in your browser at `http://127.0.0.1:<port>`. You can reach it from the same computer. In a new workspace, empty document folders appear as faint circles on the connection graph.

## 3. Open a new session

Open another session in the same project. Claude Code reads `CLAUDE.local.md` at startup, so this is when it loads the workspace rules added during setup.

When you open the new session, this happens:

- The viewer server starts and the browser opens. If the viewer is already open, it doesn't open again.
- If the team conventions (`shared/conventions/`) have documents, their text is passed to Claude.
- If the workspace is behind the installed plugin, you are told to update.

Work with Claude as usual. To try keeping a record, tell Claude what you decided and why, then say "Write that up as a decision record." Open the new document under `shared/decisions/` in the viewer.

## Next

- [How SiloRoot works](./how-it-works.md): what the workspace, the home, the rules and the hooks are
- [A day with SiloRoot](./a-day.md): what you say and which documents appear
