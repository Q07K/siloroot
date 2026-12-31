# Usage log

Use the usage log to compare the time and tokens spent on turns that read or edit documents with other turns. SiloRoot records turns and automated steps in a local file that you can inspect with the summary script.

## What is kept and where

Records pile up in `.siloroot/state/metrics.jsonl`, one JSON line each.

- It is on by default.
- It stays only on this PC. Like the other files in `state/`, it is kept out of git.
- It doesn't keep document content, prompts, file paths, or other plugins' skill names.

What it keeps is step names, timestamps, time taken, token counts, counts and time per tool name, SiloRoot skill names, the session id, and document counts by place name. Place names are only the names SiloRoot defines, such as `decisions` and `worklog`.

If recording fails, the original work goes on as usual.

## Turning it off

Do one of these:

- Put `"metrics": false` in `.siloroot/config.json`.
- Set the environment variable `SILOROOT_METRICS=0`.

When the file goes over 5 MB, it is moved to `metrics.1.jsonl` and a new one starts.

## Recorded steps

| Step | What it measures |
| --- | --- |
| `turn:siloroot:<skill>` | A turn that used a SiloRoot skill. It is the same whether you called it with a slash command or Claude called it |
| `turn:siloroot-docs` | A turn that read or edited workspace or home documents without a skill |
| `turn:other` | The rest of the turns in the workspace. This is the baseline for comparison |
| `hook:…` | Time taken per hook. The notify hooks and the conventions hook also record how many characters they added for Claude |
| `script:…` | Time and document count for the init, update and viewer build scripts |
| `context:always-loaded` | Character counts for `.siloroot/CLAUDE.md` and `profile.md`. The amount delivered varies by tool and session. |

A turn means one message and its whole response.

For `turn:siloroot-docs`, the state folder and the settings file don't count as documents, but commands that work on the documents folder do. If a SiloRoot skill was used earlier in that session, the summary groups the turn separately as `turn:siloroot-docs (siloroot:<skill> 뒤)` (after `siloroot:<skill>`). This lets you see the follow-up Q&A turns of `note` or `verify` on their own.

The hook names are `hook:autostart`, `hook:notify-session`, `hook:notify-prompt`, `hook:conventions` and `hook:metrics-turn`, and their time includes the time Node takes to start. The script names are `script:init`, `script:update` and `script:build`, and the build sometimes has `:data-only`, `:seen` or `:seen-path` appended.

## How turn records are measured

Turn records are written by the `Stop` hook, which runs when an answer finishes.

- It reads the conversation transcript file (`transcript_path`) from where it stopped last time, and adds up the token counts each response has (input, output, cache read, cache write).
- A response split over several lines is counted once by its message id.
- Tokens used by subagents go in a separate `sub` field.
- The read position is kept separately per session in `.siloroot/state/metrics-cursor/`, so sessions running at the same time don't overwrite each other. If a position is lost and the same turn is recorded twice, the summary still counts it once.
- The `Stop` hook always ends with no output, so it doesn't affect Claude's answer.

To see how much looking up documents costs, it also records these values. It doesn't take any content out; it only counts lengths and numbers.

| Value | Meaning |
| --- | --- |
| `resultChars` | Characters that tool results brought into the conversation, by tool name |
| `docChars` | The part of that from calls that worked on documents |
| `docReads` | Documents read for reference, by place name. Documents edited in the same turn are left out |
| `docEdits` | Documents edited, by place name |
| `codeEdits` | Files outside the documents that were edited |
| `docScripts` | Commands that worked on the documents folder without naming a document path |

Whether something is a document, and whether it was read or edited, is decided by the same rules as the trail in the connection graph.

## Seeing the summary

From the project folder, run the script that comes with the plugin.

```powershell
node "<plugin folder>/scripts/metrics.mjs" . --days 7
```

If you installed from the marketplace, the plugin folder is `~/.claude/plugins/cache/<marketplace>/siloroot/<version>/`. `--days 7` looks only at the last week, and `--json` prints the totals as JSON.

The summary comes out in this order:

1. The steps that used the most time, tokens and cost
2. The turn table (by cost)
3. The turn breakdown table
4. Document counts by place
5. The script and hook table

### Turn breakdown table

This table shows whether the records are actually used in the work. It sorts turns like this.

| Group | Meaning |
| --- | --- |
| 활용 (used) | Read reference documents and edited code |
| 코드만 (code only) | Edited only code, without reference documents |
| 문서 일 (document work) | Read reference documents and didn't edit code |
| 기록만 (record only) | Edited only documents, without reference documents |
| 스크립트로 문서를 다룸 (handled documents by script) | Worked on documents through a script, so they can't be told apart one by one |
| 문서와 코드 모두 안 건드림 (touched neither) | Touched neither documents nor code |

Reference documents are all documents except the work log, folder guides, rule documents and writing rules. Older records without these fields are left out of the count. Documents read and edited inside a script or PowerShell can't be told apart one by one.

## Reading the numbers

- **Cost** is each response converted at the API list price (`lib/pricing.mjs`, as of 2026-11-03). It includes subagents, and 1-hour cache writes and fast mode are counted at their own prices. It is a relative figure for comparing steps, so it differs from what a subscription plan actually bills. Responses from models not in the table are not priced and are counted separately.
- **Cache-read share** is the part of the cost spent re-reading the conversation from cache. Every tool call sends a new request that reads the whole conversation again, so when this share is large, cutting down on tool calls helps the most.
- **Work tokens** are input + output + cache write, and include subagents. Cache-read tokens grow as the conversation gets longer, so they get their own column. Their price is included in the cost.
- **Per-skill numbers are approximate.** A whole turn goes into one step, so a message that used `/siloroot:note` and also did other work counts entirely as `turn:siloroot:note`.
- **Result characters are characters, not tokens.** In Korean, one character is roughly one token or more.
- **Turn time includes time spent waiting for you.** While you answer a question or approve a permission, it shows up as tool time (`AskUserQuestion`, `Edit`, `Write` and so on).
- Tokens of background subagents that keep running after the turn ends are not counted.
