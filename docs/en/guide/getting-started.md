# Getting started

Follow this page to install SiloRoot, create a workspace in your project, and open your first session with the SiloRoot rules in place.

## Requirements

You need Claude Code. SiloRoot is a Claude Code plugin, so it runs inside Claude Code.

You also need Node.js, because the hook that starts the viewer when you open a session and the viewer server itself run with the `node` command. If `node --version` prints a version in your terminal, you're set.

To use it from Codex, see [Use from Codex](../reference/codex.md) instead of this page.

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
The conversation where you asked for the install does not have the plugin loaded yet. When the install finishes, open a new session in the same project, and `/siloroot:init` will show up.
:::

## 2. Create the workspace

Run `/siloroot:init` in the new session. Claude first shows what it will create and asks a few things. Files that already exist are left alone.

### Solo or shared with the team

If the project is a git repository, this is the first question.

- If you choose **share with the team** (팀과 나누기), the folder of documents you share with the team (`shared/`) shows up in `git status`. You choose what to commit when you commit.
- If you choose **solo** (혼자 쓰기), the whole workspace goes into this PC's git exclude list. The team's files and `git status` stay exactly as they were before init. Choose this when you want to try SiloRoot alone before your team uses it. You can undo it later by saying "bring it to the team" (팀에 들이자).

### Where to put your home

This is asked only once. Your home is one folder per person, where study notes and your profile from all your projects collect. The default location is `<user folder>/siloroot-home`.

The home path must not contain spaces. The reason is in the [FAQ](./faq.md#what-if-my-home-path-has-a-space).

The same question also asks about write access to the home. The home is outside the project, so Claude Code may ask for permission every time it writes there. If you choose "더함" (add), the home folder is added to this project's personal settings (`.claude/settings.local.json`), so you get fewer of those prompts.

### Whether to bring in existing documents

If the project already has Markdown documents, Claude guesses which place each one fits, shows them in a table, and asks whether to copy them in. It copies, so the originals stay where they are. Details are in [Created files](../reference/workspace.md#bringing-in-existing-documents).

### When it finishes

The viewer opens in your browser. The address is `http://127.0.0.1:<port>`, and it only opens on this PC. You haven't written any documents yet, so the connection graph shows only empty places as faint circles.

## 3. Open a new session

The session where you ran init doesn't have the SiloRoot rules yet. The rules are loaded by the project's `CLAUDE.local.md`, and Claude Code reads that file only when a session starts. Open a new session in the same project.

When you open the new session, this happens:

- The viewer server starts and the browser opens. If the viewer is already open, it doesn't open again.
- If the team conventions (`shared/conventions/`) have documents, their text is passed to Claude.
- If the workspace is behind the installed plugin, you are told to update.

Now just work as usual. You don't need any special commands.

## Next

- [How SiloRoot works](./how-it-works.md): what the workspace, the home, the rules and the hooks are
- [A day with SiloRoot](./a-day.md): what you say and which documents appear
