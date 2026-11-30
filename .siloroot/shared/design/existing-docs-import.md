---
type: design
status: 제안
created: 2026-11-30
related: [shared/requirements/existing-docs-import.md, shared/ideas/existing-docs-import.md]
---

# 기존 문서 가져오기 설계 (1단계: 혼자 써 보기)

- 요구사항 `shared/requirements/existing-docs-import.md`의 1단계
- 2026-11-30 사용자가 "혼자 먼저 써 보고 괜찮으면 팀에 들이고 싶다"고 해서, 옮기기 전에 복사 단계를 둠

## 혼자 쓰기

- `init.mjs --solo`: 설정에 `"solo": true`
- 맞추기가 git 제외 목록에 `.siloroot/` 한 줄을 넣음(`shared/`도 빠짐)
  - 지금 줄(`.siloroot/*`, `!.siloroot/shared/`)이 있어도 `.siloroot/`가 폴더째 빼서 `shared/`가 안 보임
- 관리 블록의 git 안내 두 줄을 혼자 쓰기용 문장으로 바꿈(`{{git-area}}`)
- 팀에 들일 때 푸는 것은 2단계

## 가져올 문서 찾기

- 프로젝트 폴더 안의 마크다운(`.md`, `.markdown`)
  - git 저장소: `git ls-files --cached --others --exclude-standard`. 무시된 파일은 안 봄
  - git이 아니면: 폴더를 돌며 찾음
- 뺄 것
  - `.siloroot/` 안
  - 점 폴더, `node_modules`, `dist`, `build`, `vendor`, `target` 같은 폴더(git이 추적해도)
  - 어느 깊이에 있어도: `CHANGELOG`, `LICENSE`, `CODE_OF_CONDUCT`, `SECURITY`, `AGENTS`, `CLAUDE`, `CLAUDE.local`, `GEMINI`, `SKILL`
  - 맨 위에 있을 때만: `README`, `HISTORY`, `CONTRIBUTING`, `SUPPORT`, `AUTHORS`
  - 언어 표시가 붙은 이름(`README.ko.md`)도 같음
  - 이미 가져왔거나 "남김"으로 고른 문서(`state/import.json`)

## 갈 자리 추정

| 근거 | 갈 자리 |
| --- | --- |
| 속성 `type`이 자리 종류(`decision` 등) | 그 자리 |
| 경로나 파일 이름에 `adr`, `decision`, 결정 | `shared/decisions/` |
| `design`, `architecture`, 설계 | `shared/design/` |
| `requirement`, `prd`, `spec`, `rfc`, 요구 | `shared/requirements/` |
| `plan`, `roadmap`, `todo`, 계획 | `shared/plans/` |
| `issue`, `bug`, `incident`, `postmortem`, `troubleshoot`, 이슈, 장애 | `shared/issues/` |
| `idea`, 아이디어 | `shared/ideas/` |
| `convention`, `guideline`, `style`, 컨벤션, 규칙 | `shared/conventions/` |
| `note`, `meeting`, `memo`, `draft`, `journal`, 회의, 메모 | 남김(개인 문서) |
| 하위 폴더의 `README.md` | 남김(폴더 안내) |
| `templates`, `test`, `fixtures`, `examples` 같은 폴더 안 | 남김(틀·테스트·예시) |
| 나머지 | 남김, 확인 표시 |

- 낱말은 경로 조각을 `-`, `_`, `.`, 공백으로 나눈 단어와 견줌
- 상태 기본값: 결정·설계·구현 계획 `확정`, 요구사항 `진행 중`, 이슈 `열림`, 아이디어 `아이디어`, 컨벤션 `사용 중`. 원래 속성의 `status`가 그 종류에 맞으면 그대로

## 계획과 답

- `init.mjs <폴더> --import-plan`: 파일을 바꾸지 않음. 폴더별 묶음과 문서별 줄(갈 곳, 종류, 상태, 까닭, 확인 표시)
- `init.mjs <폴더> --import <답 파일>`
  - 답: `{ "folders": { "<폴더>": "<자리>" | "keep" }, "files": { "<경로>": "<자리>" | "keep" | { "to", "status" } } }`
  - 문서 줄이 폴더 줄보다 먼저. 답에 없으면 계획의 기본값
  - 자리는 `shared/decisions` 같은 자리 폴더. 파일 이름은 원래 이름, 겹치면 `<부모 폴더>-<이름>`, 그래도 겹치면 `-2`
- init 결과에 `importable`(가져올 수 있는 문서 수, 폴더 수)을 더함. 스킬이 이것을 보고 물음

## 복사

- 순서: 백업 → 새 자리에 씀 → `state/import.json` 기록 → 백업 봉인
- 팀과 나누는 작업 공간(혼자 쓰기가 아님)에서도 물음. 스킬이 복사본이 git에 보이는 `shared/`에 생겨 두 벌이 될 수 있다고 알림(2026-11-30, 사용자)
- 이름 겹침은 대소문자를 가리지 않음(Windows, macOS)
- 속성: 원래 머리말이 있으면 키를 남기고 `type`, `status`를 맞춤. 없으면 `type`, `status`, `created`를 새로 씀
  - `created`: git의 첫 커밋 날짜, 없으면 파일 수정 날짜
  - `origin`: 원래 경로(프로젝트 기준). 다시 돌릴 때와 2단계 옮기기가 씀
- 링크
  - 마크다운 링크: 원래 자리 기준으로 풀어서, 가져온 문서면 새 자리 사이의 상대 경로로. 저장소의 다른 파일이면 새 자리에서 그 파일까지의 상대 경로로
  - 백틱 경로: 가져온 문서의 경로와 똑같을 때만 SiloRoot 경로(`shared/decisions/x.md`)로
  - 찾은 자리만 바꿈. BOM과 줄바꿈(CRLF)은 그대로
  - 파일 이름만 같은 것은 바꾸지 않음(`lib/links.mjs` `resolveTarget`에 이름 맞추기를 끄는 선택을 더함)
  - 원래 링크가 `%`로 적혀 있었으면 새 경로도 `%`로, 아니면 공백만 `%20`으로
  - 참조식 링크(`[글][이름]`)와 HTML `<img>`는 고치지 않음

## 다시 돌릴 때

- `state/import.json`: `{ copied: { <원래 경로>: { to, hash } }, kept: [<원래 경로>] }`
- 남은 문서 = 찾은 문서 − copied − kept
- 전에 남긴 문서를 답의 `files`에 적으면 계획에 다시 넣어 가져옴
- copied인데 원본 해시가 달라졌으면 계획의 `changed`에 보임(다시 가져오지는 않음)

## 백업과 되돌리기

- `createBackup`에 `kind: 'import'`를 더함. 이름 `<시각>-import`
  - 맞추기 백업(from = to)처럼 5개만 남기고 지우는 대상에서 뺌
- 만든 파일만 `creates`에 파일 단위로 넣음. 되돌리면 그 파일들이 지워짐
- 되돌리기는 지금처럼 최신 백업부터(`/siloroot:migrate`)
- `state/import.json`은 백업에 안 들어감. 되돌린 뒤 copied에서 사라진 문서를 다시 물을 수 있게 되돌리기 뒤에 copied에서 뺌

## 바꾸는 곳

- `lib/import-docs.mjs` 새로: 찾기, 추정, 계획, 복사
- `lib/links.mjs`: `resolveTarget`에 `{ byName: false }`
- `lib/backup.mjs`: `kind`
- `lib/config.mjs`, `lib/workspace-sync.mjs`: `solo`
- `templates/project/CLAUDE.block.md`: `{{git-area}}`
- `scripts/init.mjs`: `--solo`, `--import-plan`, `--import`, 결과의 `importable`
- `scripts/update.mjs`: 되돌린 백업이 import면 `state/import.json`에서 뺌
- `skills/init/SKILL.md`, `skills/migrate/SKILL.md`, README 두 벌, CHANGELOG
- `SCHEMA`는 그대로(작업 공간 모양은 안 바뀜)
