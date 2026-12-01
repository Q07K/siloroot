---
type: issue
status: 해결
created: 2026-12-01
related: [shared/issues/plugin-update-not-detected.md]
---

# 자동 업데이트가 켜져 있어도 업데이트 스킬이 켜라고 안내함

## 겪은 일

- 0.8.18에서 `/siloroot:update`를 돌림. `--versions` 출력이 `autoUpdate: null`, `marketSource: null`, `marketUpdated: null`
- 스킬이 그대로 "자동 업데이트 켜기"를 안내했고, 사용자가 켜 달라고 함
- 실제로는 이미 켜져 있었음
  - 사용자 설정 `~/.claude/settings.json`의 `extraKnownMarketplaces.siloroot.autoUpdate`: `true`
  - Claude Code의 `~/.claude/plugins/known_marketplaces.json`의 `siloroot.autoUpdate`: `true`, `lastUpdated`도 있음

## 원인

- `claude` 명령이 있을 때 `versionsOf`(`scripts/update.mjs`)는 `claude plugin marketplace list --json` 결과만 읽음
- 이 결과에는 `autoUpdate`, `lastUpdated`가 없고, `source`가 객체가 아니라 글자(`"github"`)에 `repo`가 따로 붙음
- 그래서 claude 명령이 있는 셸에서는 세 값이 늘 `null`. 스킬은 `autoUpdate`가 `true`가 아니면 켜기를 안내함
- 파일을 직접 읽는 길(`--from-files`)은 `known_marketplaces.json`을 읽어 세 값이 나옴

## 해결

- `withKnownMarkets`(`scripts/update.mjs`): CLI 결과의 빈 `autoUpdate`, `lastUpdated`를 같은 이름의 `known_marketplaces.json` 항목으로 채움
  - `source`는 기록의 객체를 먼저 쓰고, 없으면 CLI 결과의 글자와 `repo`·`url`을 `{ source, repo }` 꼴로 묶음
  - 사용자 설정의 `extraKnownMarketplaces`는 읽지 않음. Claude Code가 이 값을 `known_marketplaces.json`에 옮겨 둠(이 PC에서 둘 다 `true`)
- 테스트: CLI 결과의 실제 모양으로, 기록 파일이 없을 때(모름)와 있을 때(`true`)
- 이 PC의 실제 설치에서 `autoUpdate: true`, `marketUpdated`, `marketSource`가 나오는 것 확인
- PR #71(`fix/update-autoupdate-detect`) 머지, 0.8.19로 냄(2026-12-01)

## 다시 안 나게

- 스킬이 안내하기 전에 쓰는 값은 실제 `claude` 출력 모양으로 테스트함
