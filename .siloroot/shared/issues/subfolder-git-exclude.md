---
type: issue
status: 해결
created: 2026-11-27
related: [shared/ideas/existing-project-adoption.md, shared/design/existing-docs-adoption.md]
---

# git 저장소 하위 폴더를 작업 공간으로 쓰면 개인 영역이 git에 보인다

## 겪은 일

- 다른 세션이 회사 저장소의 하위 폴더에 init해도 되는지 검토하다 찾음
- 작업 공간이 git 맨 위 폴더가 아니면 `.siloroot/private/` 같은 개인 문서가 `git status`에 그대로 뜸
- 그대로 두면 작업 일지와 메모가 커밋 대상에 섞임
- 2026-11-30 팀에 들이기(혼자 쓰기 풀기)를 만들다 다시 확인함. 0.8.16은 하위 폴더 작업 공간의 팀에 들이기를 막아 둠

## 재현 (AI, 2026-11-27)

- 빈 저장소에 `sub/proj/.siloroot/private/a.md`, `sub/proj/.siloroot/shared/b.md`를 만듦
- `.git/info/exclude`에 `.siloroot/*`, `!.siloroot/shared/`를 넣음
- `git status --porcelain -uall` 결과: 두 파일 모두 `??`로 보임

## 원인

- 제외 줄(`lib/workspace-sync.mjs` `EXCLUDE_LINES_V3`)이 `.siloroot/*`
- gitignore 규칙에서 가운데에 `/`가 있는 패턴은 그 목록이 있는 곳 기준으로 고정됨
- `.git/info/exclude`의 기준은 저장소 맨 위라서, 하위 폴더의 `.siloroot/`에는 걸리지 않음
- 예전 줄 `.siloroot/`(끝에만 `/`)는 어느 깊이에서나 걸렸음. 모양 3에서 `shared/`만 보이게 바꾸며 생김
- 홈 쓰기 허락 줄 `.claude/settings.local.json`도 같은 까닭으로 하위 폴더에 안 걸렸음

## 해결

- 0.8.17(2026-11-30, 사용자가 "고치고 패치 내기"라고 함)
- 작업 공간이 git 맨 위가 아니면(`git rev-parse --show-prefix`) 가운데에 `/`가 있는 줄 앞에 `/<앞 경로>`를 붙임(`lib/workspace-sync.mjs` `excludeLines`)
  - 예: `/sub/proj/.siloroot/*`, `!/sub/proj/.siloroot/shared/`, `/sub/proj/.claude/settings.local.json`
  - 앞 경로의 `*`, `?`, `[`, `]`, 역슬래시는 이스케이프함
- `.ignore`, `CLAUDE.local.md`, 혼자 쓰기 줄 `.siloroot/`는 가운데에 `/`가 없어 어느 깊이에서나 걸림. 그대로 둠
- 바꾼 곳: 맞추기(init, `/siloroot:update`), init과 마이그레이션 002의 홈 쓰기 허락 줄
- 이미 설치한 곳: 맞추기가 고정 안 된 옛 줄을 지우고 고정한 줄을 더함
  - 저장소 맨 위에도 작업 공간이 있으면 옛 줄은 그쪽 것이라 남김
- 0.8.16에서 하위 폴더 작업 공간의 팀에 들이기를 막았던 것도 뺌

## 다시 안 나게

- `test/subfolder-exclude.test.mjs`: 새로 설치, 옛 줄 바로잡기, 맨 위 작업 공간과 함께, 공백·한글 경로
- `test/adopt-docs.test.mjs`: 하위 폴더 작업 공간 팀에 들이기
