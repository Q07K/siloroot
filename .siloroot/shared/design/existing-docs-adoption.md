---
type: design
status: 제안
created: 2026-11-30
related: [shared/requirements/existing-docs-import.md, shared/ideas/existing-docs-import.md, shared/design/existing-docs-import.md]
---

# 기존 문서 가져오기 설계 (2단계: 팀에 들이기)

- 요구사항 `shared/requirements/existing-docs-import.md`의 2단계
- 1단계 설계는 `shared/design/existing-docs-import.md`
- 2026-11-30 사용자가 "2단계 팀에 들이기도 바로 진행하자"고 해서 시작함
- 아이디어 문서의 정한 것(옮기고 안내만 남김, 폴더마다 한 장, 저장소 안 링크 함께 고침)을 따름

## 흐름

1. `init.mjs <폴더> --adopt-plan`: 파일을 바꾸지 않고 계획을 냄
2. 스킬이 계획을 보이고 사용자가 고름(충돌 문서, 고칠 링크 확인)
3. `init.mjs <폴더> --adopt <답 파일>`: 백업 → 원본 지움 → 폴더 안내 → 링크 고침 → 혼자 쓰기 풂 → 봉인
4. 되돌리기는 `/siloroot:migrate`의 되돌리기(최신 백업부터)

- 아직 가져오지 않은 문서는 2단계가 직접 다루지 않음. 스킬이 1단계 가져오기를 먼저 돌림(AI가 정함)

## 옮길 문서

- 대상: `state/import.json`의 `copied`에 있는 문서. 복사본이 원본(SiloRoot 쪽이 기준)

| 상태 | 기본 | 까닭 |
| --- | --- | --- |
| 원본 해시가 가져올 때와 같음 | 옮김(원본 지움) | 복사본에 다 들어 있음 |
| 원본이 가져온 뒤 바뀜 | 그대로 둠(충돌) | 팀원이 고친 내용이 복사본에 없음. 지우면 잃음 |
| 원본이 없음 | 할 일 없음 | 팀이 이미 지우거나 옮김 |
| 복사본이 없음 | 할 일 없음 | 사용자가 지움. 다음 init이 다시 물음 |

- 충돌 문서는 답에서 `move`로 바꿀 수 있음. 원본은 백업과 git 기록에 남음
- 복사본을 원본으로 다시 덮지 않음(사용자가 고쳤을 수 있음)

## 혼자 쓰기 풀기

- 혼자 쓰기면 옮기기와 함께 반드시 풂
  - 혼자 쓰기인 채로 원본을 지우면 팀원에게서 문서가 사라짐
- 설정 `solo`를 지우고, git 제외 목록의 `.siloroot/` 줄을 빼고, 맞추기로 팀 줄(`.siloroot/*`, `!.siloroot/shared/`)과 규칙 블록을 맞춤
- 계획에 `shared/` 파일 수를 보임. 가져온 문서만이 아니라 `shared/` 전체가 `git status`에 보이게 됨
- 옮기지 않고 혼자 쓰기만 풀 때: `init.mjs <폴더> --team`. 복사본과 원본이 두 벌 남는다고 알림
- git 저장소의 하위 폴더 작업 공간은 풀지 않음(`subfolder-solo`)
  - 팀 줄은 가운데 `/`가 있어 저장소 맨 위에만 맞음. 풀면 하위 폴더의 `private/`와 설정이 git에 보임(실제로 확인함)
  - 옮기기도 하지 않음. 고치는 것은 `shared/issues/subfolder-git-exclude.md`

## 폴더 안내 한 장

- 옮긴 원본이 있던 폴더마다 하나
- 폴더에 README 파일이 있으면 맨 위(머리말 다음)에 안내 절을 더함. 없으면 `README.md`를 새로 만듦
  - README 자체를 옮겼으면 그 자리에 안내 `README.md`를 새로 씀
  - UTF-8이 아니거나 1MB 넘는 README는 건드리지 않고 `unreadable`로 알림(다시 쓰면 내용을 잃음)
- 맨 위 폴더의 문서는 안내를 남기지 않음(AI가 정함)
  - 맨 위 README는 팀 저장소의 첫 화면이라 고치지 않음. 저장소 안 링크는 고침
- 안내는 표시 주석(`<!-- siloroot:moved -->` ~ `<!-- /siloroot:moved -->`) 사이에 둠
  - 다시 옮기면 표시 사이를 `state/import.json`의 `moved`로 다시 씀(앞서 옮긴 것도 함께)
  - 표시로 시작하는 파일과 `notices`에 적은 파일은 가져오기 계획에서 뺌
- 내용: 옮긴 날짜, "이 폴더의 문서는 SiloRoot 작업 공간(`.siloroot/`)으로 옮겼음", 원래 이름 → 새 자리 표(링크). 남은 문서가 있으면 그 한 줄

## 저장소 안 링크

- 계획에 고칠 줄을 모두 보임(파일, 줄 번호, 전, 후). 사용자가 본 뒤 씀
- 적용할 때 계획을 다시 계산해 `token`이 다르면(그 사이 파일이 바뀌면) 쓰지 않음

| 찾는 곳 | 고치는 것 | 고치는 법 |
| --- | --- | --- |
| 저장소 마크다운(`.siloroot/` 밖) | 마크다운 링크 | 옮긴 원본을 가리키면 그 파일에서 새 자리까지의 상대 경로. `/`로 시작한 링크는 `/.siloroot/...` |
| 저장소 마크다운 | 참조식 링크 정의(`[이름]: 경로`), HTML `href`·`src` | 마크다운 링크와 같음 |
| 저장소 마크다운 | 링크·백틱 밖의 경로 글자(본문, 코드 펜스) | 프로젝트 기준 경로 전체가 맞을 때만 `.siloroot/...`로 |
| 저장소 마크다운 | 백틱 경로 | 옮긴 원본 경로와 똑같을 때만. 프로젝트 기준이면 `.siloroot/...`, 문서 기준이면 상대 경로 |
| 코드, 설정 같은 텍스트 파일 | 경로 글자 | 프로젝트 기준 경로 전체(`./`, `/` 앞붙임 허용)가 맞을 때만 `.siloroot/...`로 |
| SiloRoot 문서(`.siloroot/` 안) | 마크다운 링크 | 원본을 가리키는 링크(나중에 따로 가져온 문서를 가리키던 것)를 새 자리로 |

- 찾는 파일: git이 보는 파일(무시된 것 뺌). `node_modules` 같은 폴더, 이진 파일, UTF-8이 아닌 파일, 1MB 넘는 파일은 뺌
- 찾은 자리만 바꿈. 지운 원본 안은 고치지 않음
- 남기기로 고른 원본(state `same`)의 링크를 고쳤으면 `copied`의 해시를 새 글로 바꿈. 안 바꾸면 다음 계획이 팀원이 고친 것으로 봄
- 고치지 않고 보이기만 하는 것
  - 파일 이름만 맞는 글자(`mentions`). `README`, `index`는 뺌
  - 규칙 파일(`AGENTS.md`, `CLAUDE.md` 등)에서 옮긴 폴더를 말하는 줄(`rules`). 경로는 고치지만 "문서는 docs/에" 같은 규칙 문장은 사용자에게 물음
- 저장소 밖(위키, 북마크)과 GitHub 주소 링크는 고치지 않음. 폴더 안내의 표로 찾게 함

## 답

```json
{ "token": "<계획의 token>", "files": { "docs/adr/0002.md": "move" } }
```

- `files`: 문서마다 `move` 또는 `skip`. 없으면 계획의 기본값
- `token`이 없거나 다르면 `plan-changed`

## 백업과 되돌리기

- `createBackup`의 `kind: 'adopt'`. 이름 `<시각>-adopt`, 저절로 지우지 않음
- 파일 단위로만 담음(폴더를 담으면 되돌릴 때 그 안에 새로 생긴 것을 모두 지움)
  - `files`: 지울 원본, 링크를 고칠 파일, 안내 절을 더할 README, `.siloroot/config.json`, `.siloroot/CLAUDE.md`, git 제외 목록
  - `creates`: 새로 만들 안내 README
- 되돌리면 원본이 살아나고, 혼자 쓰기와 제외 목록이 전과 같아짐
- `state/import.json`은 백업에 안 들어감. 되돌린 뒤 `moved`, `notices`에서 되살아난 것을 뺌
- 되돌린 백업의 종류는 이름이 아니라 manifest의 `kind`로 가림

## 바꾸는 곳

- `lib/adopt-docs.mjs` 새로: 계획, 적용, 되돌린 뒤 정리
- `lib/import-docs.mjs`: 상태에 `moved`, `notices`. 안내 파일을 계획에서 뺌. 몇 함수를 내보냄
- `lib/workspace-sync.mjs`: 목록 파일에서 줄 빼기(`removeLines`). 팀 git 안내에 `origin` 한 줄
- `scripts/init.mjs`: `--adopt-plan`, `--adopt`, `--team`
- `scripts/update.mjs`: 되돌린 백업의 `kind`로 가져오기·팀에 들이기 정리
- `templates/project/metadata-guide.md`: `origin` 설명
- `skills/init/SKILL.md`, `skills/migrate/SKILL.md`, README 두 벌, CHANGELOG
- `SCHEMA`는 그대로(작업 공간 모양은 안 바뀜)
