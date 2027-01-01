# Release notes

[Update instructions](./update.md) · [Team setup](../guide/team.md) · [Full changelog in Korean](https://github.com/Q07K/siloroot/blob/main/CHANGELOG.md)

## v0.8.27 · Blocked port {#v0-8-27}

New workspaces no longer get port 4190, which browsers block. If a workspace already uses it, SiloRoot tells you to change the port when a session starts.

## v0.8.26 · Team policies and approvals {#v0-8-26}

Check shared and area-specific rules in Codex and Claude Code. Use `/siloroot:team` to review signed policies and compare devices.

## v0.8.25 · Fewer duplicate notes {#v0-8-25}

The writing instructions favor updating existing records and skipping routine checks.

## v0.8.24 · Decision search {#v0-8-24}

Search prioritizes confirmed decisions and shows source lines, status and conflicting conditions. Korean phrase matching improved.

## v0.8.23 · Large graphs {#v0-8-23}

WebGL 2 displays all matching documents and links in graphs over 2,000 documents.

## v0.8.22 · Cached index {#v0-8-22}

The graph opens from a saved index and refreshes affected links after files change.

## v0.8.21 · Viewer loading {#v0-8-21}

The viewer loads text on demand and groups large graphs by folder as you zoom out.

## v0.8.20 · Source lines and graph layout {#v0-8-20}

Search shows line numbers. The graph reuses its layout when you return.

## v0.8.19 · Update prompt {#v0-8-19}

Fixed a prompt asking users to enable automatic updates when already enabled.

## v0.8.18 · Getting started {#v0-8-18}

The README gained setup steps and a sample workspace screenshot.

## v0.8.17 · Nested Git exclusions {#v0-8-17}

Fixed ignore paths for private notes and settings in workspaces below a repository root.

## v0.8.16 · Moving to team use {#v0-8-16}

Imported documents can move to shared locations with references updated.

## v0.8.15 · Import and solo use {#v0-8-15}

Preview and copy existing Markdown, or try a private workspace in a team repository.

## v0.8.14 · Version checks {#v0-8-14}

Compare installed and cached marketplace versions without the Claude CLI.

## v0.8.13 · Document view {#v0-8-13}

Status and links moved near the title. The outline adapts to the screen width.

## v0.8.12 · Codex workspace rules {#v0-8-12}

Session hooks and global instructions bring workspace rules into Codex.

## v0.8.11 · Graph highlights {#v0-8-11}

New documents and links stay highlighted until the next message.

## v0.8.10 · Graph layout {#v0-8-10}

Reduced the time needed to position large graphs.

## v0.8.9 · Narrow screens {#v0-8-9}

Open the outline and comments from the top of a narrow pane.

## v0.8.8 · Usage log {#v0-8-8}

See document reads, edits and code change counts per turn.

## v0.8.7 · Side panel {#v0-8-7}

Select a node to open the document beside the graph.

## v0.8.6 · Home graph {#v0-8-6}

Fixed grouping for personal and project documents.

## v0.8.5 · Live graph updates {#v0-8-5}

New files and links appear while the graph is open.

## v0.8.4 · Folder filters {#v0-8-4}

Hiding folders also hides their empty regions and labels.

## v0.8.3 · Codex trail {#v0-8-3}

The graph shows documents read through the shell or edited by patch.

## v0.8.2 · Updates and migration {#v0-8-2}

Use `/siloroot:update` for plugin and rule updates and `/siloroot:migrate` for layout changes and rollback.

## v0.8.1 · Graph regions {#v0-8-1}

The graph separates shared, private and home documents.

## v0.8.0 · Workspace layout 4 {#v0-8-0}

Added daily logs, open questions, a roadmap, a system overview and implementation plans.
