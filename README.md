# SiloRoot

**English** · [한국어](README.ko.md) · [Get started](https://q07k.github.io/siloroot/en/guide/getting-started) · [Team setup](https://q07k.github.io/siloroot/en/guide/team) · [v0.8.27](https://q07k.github.io/siloroot/en/reference/releases)

**Build with AI using your team’s decisions.** Codex and Claude Code can check the same team rules and file-specific decisions before editing. Markdown keeps the reasoning and evidence alongside your project.

> “Before changing the payments API, show me the rules for this path and why we made the last decision.”

| Task | Skill |
| --- | --- |
| Set up a team or review incoming changes | `/siloroot:team` |
| Check which rules apply to a file | `/siloroot:context` |
| Find the decision status and original source lines | `/siloroot:search` |

## Install

Make sure Node.js is on your PATH. Run the commands for your tool in the project folder.

**Codex**

```sh
codex plugin marketplace add Q07K/siloroot
codex plugin add siloroot@siloroot
```

[Review and trust the hooks](https://q07k.github.io/siloroot/en/reference/codex) in Settings → Hooks or via `/hooks` in the CLI.

**Claude Code**

```sh
claude plugin marketplace add Q07K/siloroot
claude plugin install siloroot@siloroot --scope project
```

## First task

1. Open a new session and run `/siloroot:init`. Already set up? [Update the plugin](https://q07k.github.io/siloroot/en/reference/update), then run `/siloroot:update` to refresh the workspace.
2. Run `/siloroot:team` to create a team or review its policies. Sign and approve changes yourself in a separate terminal.
3. In a fresh session, give `/siloroot:context` the file you plan to edit.

Git checks use local refs. See [team setup](https://q07k.github.io/siloroot/en/guide/team) for shared folders and device comparisons. Skill instructions and templates are in Korean.

![The SiloRoot viewer showing linked documents and the order in which the agent read and edited them](docs/public/images/viewer-graph.png)

[Viewer](https://q07k.github.io/siloroot/en/reference/viewer) · [Document layout](https://q07k.github.io/siloroot/en/guide/doc-places) · [Release notes](https://q07k.github.io/siloroot/en/reference/releases) · [FAQ](https://q07k.github.io/siloroot/en/guide/faq)

<details>
<summary>Development and license</summary>

Run `npm test` and `claude plugin validate .`. Preview the guide with `npm ci` and `npm run dev` in `docs/`. Keep Korean and English pages in sync.

The privacy test checks banned words only when `test/banned-words.local.txt` is present locally.

MIT · [Pretendard 1.3.9](viewer/fonts/LICENSE-Pretendard.txt) © Kil Hyung-jin, SIL Open Font License 1.1

</details>
