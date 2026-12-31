# Getting started

Run `node --version` in your project folder to check for Node.js. Already installed? See [Updating](../reference/update.md).

## 1. Install the plugin

Run the commands for your tool.

**Codex**

```sh
codex plugin marketplace add Q07K/siloroot
codex plugin add siloroot@siloroot
```

[Review and trust the hooks](../reference/codex.md) in Settings → Hooks or via `/hooks` in the CLI.

**Claude Code**

```sh
claude plugin marketplace add Q07K/siloroot
claude plugin install siloroot@siloroot --scope project
```

## 2. Create the workspace

Run `/siloroot:init` in a fresh session and check the proposed files. Initialize each device, even if the repository already contains shared documents.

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

## 3. Check team policies

Open a fresh session and run `/siloroot:team`. Follow [Team setup](./team.md) to review a policy from your administrator or to create the first one. Skip this step for solo work.

## 4. Prepare a change

> Before editing this file, use /siloroot:context to check its rules and /siloroot:search to find the last decision and its evidence.

Include the file path. Resolve any conflicts with your team before making changes. See [A day with SiloRoot](./a-day.md) for examples of recording decisions and work.
