# Updating

**English** | [한국어](update.ko.md) · [Back to README](../README.md)

`/siloroot:update` is the everyday update. It checks the marketplace for a newer SiloRoot, asks before upgrading the plugin for this project, refreshes the managed block and guide documents in the workspace and the home, restarts any viewer server still running an older version (open viewer tabs reload by themselves), and lists what changed from `CHANGELOG.md`. New skills and hooks still take effect from the next session. When a version changes the workspace layout, `/siloroot:migrate` moves it. The minor version (0.x.0) goes up only for layout changes; everything else ships as a patch (0.x.y).

The SiloRoot marketplace is one you add yourself, so Claude Code's auto-update is off for it by default. While it is off, Claude Code never refreshes the marketplace and does not see new versions. Add this entry to your user settings (`~/.claude/settings.json`) to turn it on. `/siloroot:update` also tells you when it is off and adds the entry if you agree.

```json
{
  "extraKnownMarketplaces": {
    "siloroot": { "source": { "source": "github", "repo": "Q07K/siloroot" }, "autoUpdate": true }
  }
}
```

In a shell without the `claude` command (a PC with only the desktop app), `/siloroot:update` cannot upgrade the plugin. It shows the installed version and the version in the last fetched marketplace copy, then refreshes the workspace. To upgrade, run `claude plugin marketplace update siloroot` and `claude plugin update siloroot@siloroot --scope <scope>` in a terminal that has `claude`, or turn on auto-update as above.

At session start a hook says so once if the layout is behind (`/siloroot:migrate`) or there is something to refresh (`/siloroot:update`). If only the version number differs and nothing needs refreshing, it just records the new number without a notice. It is not added to every message.

- The workspace records its layout number (`schema`) and the plugin version it was last brought up to (`plugin`) in `.siloroot/config.json`.
- When a version changes the layout, `/siloroot:migrate` moves things, one layout step at a time (after one step, the update previews the next). There are three:
  - Layout 1 (the old style, documents at the project root) to layout 2 (documents wrapped in `.siloroot/`).
  - Layout 2 to layout 3 (0.7.0). Project documents are split into `shared/` and `private/`, and study notes, your profile, writing rules and writing-rule and profile candidates move to the home. If you have no home yet, it is created where you choose. The update shows where each document will go and asks you to approve the list once. Ideas cannot be sorted by rule, so they default to `shared/ideas/`; move personal ones to `home:ideas/`, and their decision documents and images follow them. Paths inside the moved documents are rewritten to the new places (`home:…` and `<name>:…` across workspaces). If the home already has `profile.md`, `writing-guide.md` or `study/README.md`, table rows are merged instead of overwritten, and a study note with the same name as one in the home is asked about. Nothing is committed: you choose what in `shared/` to commit. The update then brings the home up to date with the same script.
  - Layout 3 to layout 4 (0.8.0). The work log (`changelog.md`) is split at each date heading into `private/worklog/YYYY-MM-DD.md`, and the open questions move to `private/open-questions.md`. Documents in the old `shared/roadmap/` are per-feature implementation plans, so they move to `shared/plans/`; a one-page roadmap (`shared/roadmap.md`), a system overview (`shared/architecture.md`) and a README in every place folder are created. Decision, design and plan documents inside the ideas folder move to their own places after you approve the list once. Issue statuses `원인 찾음` become `열림` and `안 함` becomes `안 고침`. Paths that pointed at moved documents are rewritten, including in the home and in registered projects. The home turns `log/` into `worklog/` and `open-questions.md`.
- The session-start notice in a layout 3 or later project also says when the home is behind.
- The changes are shown first, and anything that needs a person's choice (content outside the block in the team `CLAUDE.md`, the top-level `.gitignore`, documents already committed to git, and so on) is asked one by one. Defaults are never picked without an answer.
- You can stay on the current layout instead. You then get only the managed-block refresh, and the notice for that layout stops (`hold` in `config.json`).
- Before changing anything it makes a backup in `.siloroot/state/backups/`. Say "되돌려 줘" (roll it back) to restore, newest backup first (`/siloroot:migrate`, which also rolls back refreshes made by `/siloroot:update`). If you edited files after the update, it stops and asks. Backups that changed the layout are never removed automatically; refresh-only backups keep the latest 5.
