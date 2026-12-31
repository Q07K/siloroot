# Updating

Check the [release notes](./releases.md) first.

## Codex

Refresh the marketplace and plugin.

```sh
codex plugin marketplace upgrade siloroot
codex plugin add siloroot@siloroot
```

[Review any changed hooks](./codex.md), open a fresh session and run `/siloroot:update`. After refreshing the workspace rules, check [team policies](../guide/team.md) with `/siloroot:team`.

## Claude Code

Run `/siloroot:update` to check the plugin version and bring the rules and folder guides in your workspace and home up to date. If a release changes the folder layout, use `/siloroot:migrate` to move the documents.

### What `/siloroot:update` does

It does these things in order.

1. Checks the marketplace for a newer SiloRoot.
2. If there is one, asks whether to upgrade the plugin for this project. It never upgrades without asking.
3. Brings the rules blocks and the place guide documents in the workspace and the home up to the new version. It makes a backup before changing anything.
4. Replaces a viewer server still running an older version with the new one. Viewer tabs that were open reload by themselves.
5. Shows what changed this time, from `CHANGELOG.md`.

New skills and hooks take effect from the next session. Open a new session and check [team policies](../guide/team.md) with `/siloroot:team`.

### Reading version numbers

SiloRoot is still before 1.0, so its numbers work like this.

| The part that goes up | Meaning |
| --- | --- |
| Minor version (`0.x.0`) | A version that changes the workspace layout, so documents have to be moved |
| Patch version (`0.x.y`) | Every other version. New features, screen redesigns, bug fixes |

If the minor version went up, also see [Moving to a new workspace layout](#moving-to-a-new-workspace-layout).

## Turning on auto-update

The SiloRoot marketplace is one you added yourself, so Claude Code's auto-update is off for it by default. While it is off, Claude Code never fetches the marketplace list again, so it doesn't know a new version is out.

To turn it on, add this entry to your user settings file (`~/.claude/settings.json`).

```json
{
  "extraKnownMarketplaces": {
    "siloroot": { "source": { "source": "github", "repo": "Q07K/siloroot" }, "autoUpdate": true }
  }
}
```

You don't have to edit it yourself. When `/siloroot:update` sees that auto-update is off, it tells you and adds this entry if you allow it.

With it on, Claude Code upgrades the marketplace and the plugin in the background in later sessions. The upgraded plugin is used from the next session. Run `/siloroot:update` then to bring the workspace up to date.

## When there is no `claude` command

On a PC with only the desktop app installed, the shell has no `claude` command. In that case `/siloroot:update` can't upgrade the plugin. It only shows the installed version and the version in the last fetched list, and brings the workspace up to date.

There are two ways to upgrade the plugin.

- Turn on auto-update (the section above).
- Upgrade it yourself in a terminal that has the `claude` command.

```powershell
claude plugin marketplace update siloroot
claude plugin update siloroot@siloroot --scope <scope>
```

`<scope>` is the scope you chose when you installed. If you followed Getting started, it is `project`.

## The notice when a session opens

If the workspace is behind the installed plugin, a hook tells you once when a session opens. It isn't added to every message.

- If there is something to bring up to date, it suggests `/siloroot:update`.
- If the workspace layout is behind, it suggests `/siloroot:migrate`.
- If only the version number differs and there is nothing to bring up to date, it says nothing and just records the new number.

In a layout 3 or later project, it also tells you when the home is behind.

The workspace records its own layout number (`schema`) and the plugin version it was last brought up to (`plugin`) in `.siloroot/config.json`. The notice is decided from these two values.

## Moving to a new workspace layout

Now and then a version comes out that changes how the workspace's folders are laid out. This is called a layout change, and moving documents from the old layout to the new one is called a migration. `/siloroot:migrate` does migrations.

### How it goes

- It goes up one step at a time. After one step, it previews the next step again.
- It shows what will change first.
- Anything a person has to choose (content outside the block in the team `CLAUDE.md`, the top-level `.gitignore`, documents committed to git, and so on) is asked one by one. It never picks a default without an answer.
- It doesn't commit. You choose what in `shared/` to push.

### Staying without moving

You can stay on the current layout. You then get only the rules block refresh, and the notice for that layout doesn't come back. It is recorded as `hold` in `config.json`.

### List of migrations

There are three migrations so far.

#### Layout 1 → 2

Moves from the old style, which kept documents at the top of the project, to wrapping them in a `.siloroot/` folder.

#### Layout 2 → 3 (0.7.0)

Splits project documents into `shared/` and `private/`, and creates the home.

- Study notes, the profile, writing rules, and writing-rule and profile candidates move to the home. If there is no home, it is created where you choose.
- It shows where each document will go and asks you to approve the list once.
- Ideas can't be sorted by rule, so they default to `shared/ideas/`. If you change a personal idea to `home:ideas/`, its decision documents and images follow it.
- Paths inside the moved documents are changed to the new places. Across workspaces they are written `home:…` and `<name>:…`.
- If the home already has `profile.md`, `writing-guide.md` or `study/README.md`, they are not overwritten; their table rows are merged. If the home has a study note with the same name, it asks.
- Then it brings the home up to date with the same script.

#### Layout 3 → 4 (0.8.0)

Splits the record and planning documents into their own places.

- The work record (`changelog.md`) is split by date into `private/worklog/YYYY-MM-DD.md`, and the open questions move to `private/open-questions.md`.
- Documents in the old `shared/roadmap/` are per-feature implementation plans, so they move to `shared/plans/`. Then a one-page roadmap (`shared/roadmap.md`), a system overview (`shared/architecture.md`) and a README for each place are created.
- Decision, design and plan documents inside the ideas folder move to their own places. That list is approved once.
- The issue status `원인 찾음` (cause found) becomes `열림` (open), and `안 함` (won't do) becomes `안 고침` (won't fix).
- Paths that pointed to the moved documents are fixed, including in the home and in other registered projects' documents.
- In the home, `log/` becomes `worklog/` and `open-questions.md`.

## Backups and rolling back

The refresh in `/siloroot:update` and the move in `/siloroot:migrate` leave a backup in `.siloroot/state/backups/` before changing anything.

To roll back, say "되돌려 줘" (roll it back). `/siloroot:migrate` rolls back starting from the newest backup. If you edited files yourself after the update, it stops and asks.

Backups from layout changes are never removed automatically. Refresh-only backups keep only the latest 5.
