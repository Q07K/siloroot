---
type: issue
status: 열림
created: 2026-11-30
related: [shared/ideas/update-migration.md, shared/design/update-split-design.md]
---

# 마켓플레이스로 설치한 SiloRoot가 새 버전을 알지 못함

## 겪은 일

- 2026-11-30 사용자 보고. 마켓플레이스에서 등록한 SiloRoot(사용자 범위 설치로 보임)에서 `/siloroot:update`를 돌림
- 그 세션은 `claude` 명령을 셸에서 찾지 못해 새 버전 확인을 건너뜀
  - 설치 기록(`installed_plugins.json`)의 0.8.6만 보고 맞추기만 함
  - 그때 최신은 0.8.13
- 데스크톱 앱 플러그인 화면도 0.8.6, "4일 전 업데이트됨"으로 보이고 "업데이트" 단추가 흐림

## 원인

원인이 셋 겹침.

| 원인 | 확인 |
| --- | --- |
| 서드파티 마켓플레이스는 자동 업데이트가 기본으로 꺼짐. 사용자가 켜기 전에는 마켓플레이스 사본을 새로 받지 않아, 앱도 새 버전을 모름 | 공식 문서 `https://code.claude.com/docs/en/plugins/install.md` "Keep plugins updated". 작성자가 `marketplace.json`으로 켤 수 없음 |
| `/siloroot:update`가 새 버전 확인과 올리기를 모두 `claude` CLI에 맡김(`plugin list`, `marketplace update`, `plugin update`). 데스크톱 앱만 깔린 PC에서는 Bash에 `claude`가 없어 이 단계를 통째로 건너뜀 | `skills/update/SKILL.md` 1~3단계 |
| 세션 시작 훅은 설치된 플러그인과 작업 공간의 버전만 견줌. 마켓플레이스에 새 버전이 있는지는 보지 않음 | `lib/update-check.mjs` |

- 이 PC에서는 재현하지 않음. 이 PC는 winget으로 깐 `claude`가 PATH에 있고, siloroot 설치가 모두 프로젝트 범위임(`installed_plugins.json`)

## 해결

일부 고침(2026-11-30, 사용자가 "파일 읽기 + 안내"를 고름). 브랜치 `fix/update-without-cli`.

- `/siloroot:update`가 `claude` 명령이 없으면 `--versions --from-files`로 Claude Code 파일(`installed_plugins.json`, `known_marketplaces.json`)을 읽음(`scripts/update.mjs` `versionsOf`)
  - 받아 둔 목록이 언제 것인지(`marketUpdated`) 보이고 "최신"이라고 말하지 않음
  - 올리는 길(터미널 `claude` 명령, 자동 업데이트 켜기)을 알림
- 자동 업데이트가 켜져 있지 않으면 사용자 설정 `extraKnownMarketplaces`의 `autoUpdate`로 켜는 법을 알리고, 허락하면 더함(`skills/update/SKILL.md`, README 두 벌)

남은 것:

- 이 수정은 새 버전에 들어 있어, 이미 낡은 버전에 머문 설치에는 닿지 않음. README와 직접 안내로만 닿음
- 마켓플레이스 사본이 낡으면 새 버전을 여전히 모름. 자동 업데이트를 켜야 풀림
- 세션 시작 훅은 여전히 원격을 보지 않음
- 데스크톱 앱 플러그인 화면에서 올리는 길은 문서에 없어 안내하지 않음

처음 견준 방향 (AI 제안):

| 방향 | 하는 일 | 걸리는 것 |
| --- | --- | --- |
| CLI 없을 때 파일로 읽기 | `installed_plugins.json`, `known_marketplaces.json`, 마켓플레이스 사본에서 설치 버전과 받아 둔 버전을 읽음. `CLAUDE_CONFIG_DIR`, `CLAUDE_CODE_PLUGIN_CACHE_DIR`를 따름 | 문서가 보장하는 API가 아니라 경로 약속에 기댐 |
| 최신 버전을 직접 봄 | 마켓플레이스 사본에서 `git fetch` 뒤 원격의 `plugin.json` 버전만 읽음(사본은 바꾸지 않음) | 네트워크, git 필요 |
| CLI 없이 올리는 길 안내 | 세션에서 `/plugin` → Marketplaces → siloroot → "Update marketplace"를 누르라고 알림. 이 단추는 목록과 설치한 플러그인을 함께 올림 | 사용자가 손으로 해야 함. 데스크톱 앱 Code 탭에서 `/plugin`이 열리는지 문서에 없어 이번에 안내하지 않음 |
| 자동 업데이트 켜기 안내 | README와 init 끝에 "siloroot 마켓플레이스 자동 업데이트 켜기"를 안내 | 켜도 첫 메시지 뒤 최대 10분 지나 받음 |
| 훅이 새 버전을 알림 | 받아 둔 마켓플레이스 사본의 버전이 설치 버전보다 새것이면 세션 시작 때 한 줄 알림 | 사본이 낡았으면 여전히 모름 |

## 확인하지 못한 것

- 보고한 세션이 어느 PC, 어느 설치 방식(사용자 범위, claude.ai에서 추가)이었는지. claude.ai에서 추가한 마켓플레이스는 자동 업데이트가 기본으로 켜진다고 문서에 있음
- 데스크톱 앱 "업데이트" 단추가 마켓플레이스를 먼저 새로 받는지. 문서에 없음

## 다시 안 나게

- 고친 뒤 `claude`가 PATH에 없는 셸에서 `/siloroot:update`를 돌려 설치 버전과 받아 둔 버전, 올리는 길이 나오는지 확인
