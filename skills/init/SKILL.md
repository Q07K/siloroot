---
name: init
description: 지금 프로젝트 폴더를 SiloRoot 작업 공간으로 초기화한다. 프로젝트의 .siloroot/ 안에 공유 영역(shared/)과 개인 영역(private/), 규칙 문서, 문서 속성 가이드, 뷰어 설정을 만들고, 홈(사람마다 하나인 공부 노트와 사용자 정보 폴더)이 없으면 홈도 만든 뒤 뷰어를 연다. 사용자가 "SiloRoot로 초기화", "SiloRoot 시작", "/siloroot:init"이라고 할 때 쓴다. 기존 문서를 가져올 때, 혼자 써 본 SiloRoot를 "팀에 들이자", "팀에 공유하자", "혼자 쓰기 풀자", "원본 옮기자"고 할 때, 홈만 만들 때도 쓴다. Claude 기본 /init(CLAUDE.md만 만드는 명령)과 다르다.
---

# SiloRoot 초기화

팀 정책을 만들거나 참여·동기화·점검하려는 요청은 `/siloroot:team`으로 처리한다. 이때 5단계 문서 이동이나 `--team`을 자동 실행하지 않는다. 5단계는 기존 원본을 옮기겠다는 명시적인 요청에만 사용한다.

지금 프로젝트 폴더(작업 디렉터리)를 SiloRoot 작업 공간으로 만든다. 파일을 직접 쓰지 말고 아래 스크립트를 실행한다. 스크립트는 없는 파일만 만들고 이미 있는 파일은 건드리지 않는다.

## 작업 공간 두 가지

| 종류 | 자리 | 무엇이 있나 |
| --- | --- | --- |
| 프로젝트 | 프로젝트 폴더의 `.siloroot/` | 공유 영역 `shared/`(로드맵, 시스템 개요, 요구사항, 제품 아이디어, 결정, 설계, 구현 계획, 이슈, 컨벤션)와 개인 영역 `private/`(작업 일지, 확인할 것, 원자료, 메모, 논의, 뷰어 댓글). 자리 폴더마다 README가 있다 |
| 홈 | 사람마다 하나. 기본 `<사용자 폴더>/siloroot-home` | 공부 노트, 개인 아이디어, 사용자 정보, 글쓰기 규칙, 후보 |

홈 위치와 등록한 프로젝트 목록은 `~/.siloroot/user.json`에 적힌다. 홈 없는 프로젝트는 없다. 처음 init하는 프로젝트는 홈도 함께 만든다.

## 프로젝트에 생기는 것

| 자리 | 하는 일 |
| --- | --- |
| `.siloroot/` | 규칙(`CLAUDE.md`), 속성 약속(`metadata-guide.md`), `shared/`, `private/`, 설정(`config.json`), 뷰어 생성물(`state/`) |
| `CLAUDE.local.md` | `@.siloroot/CLAUDE.md` 한 줄로 SiloRoot 규칙을 불러온다. 이미 있으면 표시 블록만 끝에 붙인다 |
| `.ignore` | git은 `.siloroot/`를 무시해도 Claude의 검색은 찾게 한다. 이미 있으면 빠진 줄만 더한다 |
| git 제외 목록(`.git/info/exclude`) | `.siloroot/` 가운데 `shared/`만 남기고, `.ignore`, `CLAUDE.local.md`와 함께 이 PC의 이 저장소에서만 커밋 대상에서 뺀다. git 저장소일 때만 쓴다 |

`shared/`는 `git status`에 보인다. 올릴지는 사용자가 커밋할 때 고른다. 팀이 같이 쓰는 `.gitignore`와 `CLAUDE.md`는 고치지 않는다. 팀원이 받은 저장소에 `shared/`가 이미 있으면 그대로 쓰고 나머지만 만든다.

이미 초기화된 폴더는 그 모양을 그대로 따르고 맞추기만 한다. SiloRoot의 예전 모양을 옮기는 것은 `/siloroot:migrate`가 한다. 출력의 `warnings`에 모양 안내가 있으면 `/siloroot:migrate`를 권한다.

## 혼자 쓰기

팀 저장소에서 팀이 SiloRoot를 쓰기 전에 혼자 먼저 써 볼 때 쓴다. `--solo`를 붙이면 `shared/`까지 `.siloroot/` 전체를 이 PC의 git 제외 목록에 넣는다. 팀 파일도 `git status`도 그대로다. 규칙 블록의 git 안내도 혼자 쓰기 문장으로 바뀐다. 이미 초기화한 프로젝트에 `--solo`를 붙여 다시 실행해도 혼자 쓰기로 바뀐다.

## 기존 문서 가져오기

프로젝트에 이미 있는 마크다운(정해진 폴더가 아니라 곳곳에 흩어진 것도)을 SiloRoot 자리로 복사해 온다. 원본과 팀 파일은 건드리지 않는다. 복사본에는 `type`, `status`, `created`와 원래 경로 `origin`이 붙고, 같이 가져온 문서끼리의 링크는 새 자리로 고친다. 맨 위의 `README`, `AGENTS.md` 같은 저장소 안내 파일, 점 폴더, git이 무시하는 파일은 찾지 않는다. 회의 메모나 초안처럼 개인 문서로 보이는 것과 자리를 가를 근거가 없는 것은 기본으로 남긴다(`keep`).

## 팀에 들이기

혼자 써 보고 팀에 들일 때 쓴다. 사용자가 "팀에 들이자", "팀에 공유하자", "원본 옮기자"처럼 말하면 아래 순서의 5단계로 간다. 가져온 문서의 원본을 지우고(복사본이 이제 원본), 원본이 있던 폴더마다 안내 한 장을 남기고, 저장소 안에서 원본을 가리키던 경로를 고치고, 혼자 쓰기를 푼다. 혼자 쓰기인 채로 원본을 지우면 팀원에게서 문서가 사라지므로 혼자 쓰기는 반드시 함께 푼다. 옮기지 않고 혼자 쓰기만 풀 때는 `--team`을 붙여 init을 다시 실행한다. 이때 가져온 복사본과 원본이 둘 다 남아, 커밋하면 팀 저장소에 같은 문서가 두 벌 올라간다고 함께 알린다.

## 순서

0. 처음 초기화하는 폴더면(`.siloroot/config.json`이 없으면) 실행하기 전에 위 표를 짧게 보여 주고 진행할지 묻는다. 다시 실행하는 것이면 묻지 않는다.
   - git 저장소면 같은 질문에서 "혼자 쓰기(팀에 들이기 전, `.siloroot/` 전체를 git에서 숨김)"와 "팀과 나누기(`shared/`가 git에 보임)" 가운데 고르게 한다. 혼자 쓰기를 고르면 1단계 명령에 `--solo`를 붙인다.

1. 초기화 스크립트를 실행한다.

   ```bash
   node "${CLAUDE_PLUGIN_ROOT}/scripts/init.mjs" "<프로젝트 폴더 절대 경로>"
   ```

   - 종료 코드 2와 `"error": "need-home"`이 나오면 홈이 아직 없다. 아무것도 만들지 않았다. 두 가지를 한 번에 묻는다.
     - 홈 위치. 기본값은 출력의 `defaultHome`.
     - 홈 쓰기 허락. 기본값은 "더함". 물을 때 이유를 한 문장으로 말한다: 홈은 프로젝트 밖이라 공부 노트나 후보를 홈에 쓸 때마다 Claude Code가 허락을 물을 수 있어서, 이 프로젝트의 개인 설정(`.claude/settings.local.json`)에 홈 폴더를 더해 둔다.
     - 답을 받으면 다시 실행한다: `node "${CLAUDE_PLUGIN_ROOT}/scripts/init.mjs" "<프로젝트>" --home "<홈>" --home-access add` (더하지 않기로 했으면 `skip`).
   - `"error": "user-json-invalid"`면 `~/.siloroot/user.json`이 깨진 것이다. 아무것도 만들지 않았다. 파일 경로를 알리고 고치거나 지울지 사용자에게 묻는다.
   - `"error": "not-home"`이면 고른 홈 자리에 프로젝트 작업 공간이 있다. 다른 위치를 묻는다.
   - `"error": "home-in-project"`면 고른 홈이 이 프로젝트(또는 등록된 프로젝트, 출력의 `project`)와 같거나 그 안이나 바깥이다. 그대로 두면 개인 문서가 팀 저장소에 들어간다. 프로젝트 밖의 다른 위치를 묻는다.
   - `"error": "home-path-space"`면 홈 경로(사용자 폴더 아래면 그 뒤)에 공백이 있다. 규칙 블록의 `@` 불러오기가 공백에서 끊기므로 공백 없는 위치를 묻는다.
   - 이미 초기화된 프로젝트에서 `warnings`에 "홈을 찾지 못해"가 나오면 `~/.siloroot/user.json`을 잃은 것이다. 규칙 블록은 그대로 두었다. 홈 위치를 묻고 `--home "<홈>"`을 붙여 다시 실행하면 홈을 다시 잇고 이 프로젝트를 다시 등록한다. "user.json이 깨져서"가 나오면 그 파일을 고치거나 지울지 묻는다.

   성공하면 출력은 JSON이다: `mode`, `layout`, `name`(이 프로젝트를 다른 문서에서 `<이름>:경로`로 가리킬 때 쓰는 이름), `home`, `homeCreated`, `homeAccess`(`added`, `present`, `invalid`, `skipped`, `not-asked`), `created`, `updated`, `skipped`, `warnings`, `notes`, `port`, `url`, `codex`(Codex를 쓰는 PC일 때만: Codex 전역 지침 파일 `file`과 그 SiloRoot 블록의 `state`). 경로는 프로젝트 맨 위 기준이고, 빈 폴더는 끝에 `/`가 붙는다. `warnings`가 있으면 3단계에서 그대로 전한다. `homeAccess`가 `invalid`면 `.claude/settings.local.json`이 JSON이 아니라 건드리지 않았다고 알린다.

   이미 있던 `metadata-guide.md`나 후보 자리의 `README.md`가 예전 버전이라 새 템플릿의 표 항목이 빠졌으면 `warnings`에 나온다. 파일을 덮어쓰지 말고, `${CLAUDE_PLUGIN_ROOT}/templates/`의 같은 파일과 비교해 빠진 줄만 더할지 사용자에게 묻는다. 사용자가 일부러 지운 줄일 수 있다.

2. 뷰어 서버를 켜고 브라우저로 연다. 프로젝트 폴더에서 실행한다. 홈 뷰어도 함께 켜진다(브라우저는 프로젝트 뷰어만 연다).

   ```bash
   node "${CLAUDE_PLUGIN_ROOT}/viewer/autostart.mjs"
   ```

   다른 폴더가 같은 포트를 쓴다거나 막힌 번호라는 알림이 나오면 그대로 사용자에게 전하고, 그 작업 공간의 `.siloroot/config.json`의 `port`를 다른 값으로 바꿀지 묻는다.

3. 사용자에게 짧게 알린다.
   - 결과에 `team`이 있으면 `/siloroot:team`을 한 번 안내한다. `start`면 팀 기준 만들기, `accept`면 받은 정책 확인, `review`면 변경 검토, `doctor`면 적용 점검이다. `blocked`면 원인을 먼저 알린다. 사용자가 팀 설정을 요청했다면 해당 스킬로 이어 간다.
   - 새로 만든 파일, 줄을 더한 파일, 이미 있어서 그대로 둔 파일. 홈을 새로 만들었으면 홈 위치도
   - 뷰어 주소 (`url`). 사용자 정보와 "나" 화면은 홈 뷰어에 있다
   - SiloRoot 규칙은 `CLAUDE.local.md`가 불러오므로 다음 세션부터 적용된다
   - `codex`가 있으면 `notes`의 Codex 줄을 전한다. Codex는 `CLAUDE.local.md`를 읽지 않아서, 전역 지침(`~/.codex/AGENTS.md`)의 SiloRoot 블록과 세션 시작 훅이 규칙을 넣는다. Codex에서 SiloRoot 훅을 아직 신뢰하지 않았으면 신뢰해야 규칙 본문이 들어간다(데스크톱 **설정 → Hooks**, CLI `/hooks`)
   - 다음에 할 수 있는 것: 기술 질문을 하면 홈에 공부 노트가 생긴다(`/siloroot:note`), "검증해 줘"라고 하면 Claude가 질문한다(`/siloroot:verify`)
   - 다음 세션부터는 세션을 열 때 뷰어가 자동으로 켜진다

4. 출력에 `importable`이 있으면 기존 마크다운을 가져올지 묻는다. 없으면 이 단계를 건너뛴다.
   - 물을 때 함께 말한다: 남은 문서 수(`count`), 그 가운데 자리를 추정한 수(`take`), 복사라 원본과 팀 파일은 그대로라는 것
   - `importable.solo`가 없으면(팀과 나누는 작업 공간이면) 복사본이 git에 보이는 `shared/`에 생겨, 커밋하면 팀 저장소에 같은 문서가 두 벌 올라간다고 함께 알린다. 혼자 먼저 써 보려면 `--solo`로 다시 실행해 혼자 쓰기로 바꾼 뒤 가져올 수 있다
   - 자리를 가르지 못한 문서(`review`)가 많으면 하나씩 늘어놓지 말고 폴더별로 묶어 보인다
   - `changed`가 0보다 크면 전에 가져온 문서 가운데 원본이 바뀐 것이 있다고 알린다(다시 가져오지는 않는다). 목록은 계획의 `changed`에 있다
   - 가져오기로 하면 계획을 본다. 파일을 바꾸지 않는다.

     ```bash
     node "${CLAUDE_PLUGIN_ROOT}/scripts/init.mjs" "<프로젝트 폴더>" --import-plan
     ```

   - 폴더별 묶음(`folders`: 폴더, 문서 수, 기본 갈 곳, 섞였는지)을 표로 보이고, 섞인 폴더와 확인 표시(`review`)가 붙은 문서(`docs`)를 따로 보인다. 문서마다 갈 곳, 종류, 상태, 까닭이 있다. 갈 곳은 `slots`의 자리 폴더나 `keep`(남김)이다
   - 사용자가 고친 것을 답 파일로 쓴다. 문서 줄이 폴더 줄보다 먼저이고, 답에 없는 문서는 계획의 기본값을 따른다. 답 파일은 `.siloroot/state/import-answers.json`에 둔다

     ```json
     { "folders": { "docs/adr": "shared/decisions", "misc": "keep" }, "files": { "misc/bug-login.md": "shared/issues", "docs/x.md": { "to": "shared/decisions", "status": "제안" } } }
     ```

     ```bash
     node "${CLAUDE_PLUGIN_ROOT}/scripts/init.mjs" "<프로젝트 폴더>" --import "<프로젝트 폴더>/.siloroot/state/import-answers.json"
     ```

   - `error`가 `bad-answers`면 아무것도 쓰지 않았다. `bad`의 문서와 까닭(자리가 아님, 그 종류에 없는 status)을 보이고 고쳐 다시 실행한다
   - 결과를 알린다: 가져온 문서(`copied`: 원래 경로 → 새 경로), 남긴 문서 수(`kept`), 고친 링크 수(`links`), 백업 이름(`backup`)
   - 되돌리려면 "되돌려 줘"라고 하면 된다고 알린다(`/siloroot:migrate`의 되돌리기, 최신 백업부터만). 남긴 문서는 init을 다시 돌려도 묻지 않고, 다시 보려면 `--import-plan --include-kept`로 본다. 전에 남긴 문서를 답의 `files`에 적으면 그대로 가져온다

5. 팀에 들이기(사용자가 말했을 때만). 아직 가져오지 않은 문서가 있으면(`importable`) 4단계 가져오기를 먼저 할지 묻는다.
   - 계획을 본다. 파일을 바꾸지 않는다.

     ```bash
     node "${CLAUDE_PLUGIN_ROOT}/scripts/init.mjs" "<프로젝트 폴더>" --adopt-plan
     ```

   - 보일 것
     - 옮길 문서(`docs`의 `action: move`, `move`개). `state`가 `changed`(가져온 뒤 원본이 바뀜)면 기본으로 그대로 둔다(`conflicts`개). 팀원이 고친 내용이 복사본에 없으니, 옮기려면 복사본에 반영한 뒤 옮기거나 `move`로 골라 원본 내용을 버린다고 알린다. `gone`(원본 없음), `no-copy`(복사본 없음)는 할 일이 없다
     - 폴더 안내(`notices`: 파일, `create` 새로 만듦 / `section` 기존 README 맨 위에 절 / `replace` 앞서 만든 안내를 다시 씀, 옮긴 수, 남은 문서 수). 맨 위 폴더의 문서(`rootDocs`)는 안내를 남기지 않는다. `unreadable`은 UTF-8이 아니거나 너무 큰 README라 건드리지 않는다. 안내는 사용자가 직접 더해야 한다고 알린다
     - 고칠 경로(`edits`: 파일, 줄, `link` 마크다운 링크 / `code` 백틱 / `path` 코드·설정의 경로 글자, 전, 후). 많으면 파일별로 묶어 보인다
     - 고치지 않는 것: 파일 이름만 맞는 글자(`mentions`), 규칙 파일에서 옮긴 폴더를 말하는 줄(`rules`). `rules`가 있으면 규칙 문장(예: "결정은 docs/adr/에")을 어떻게 고칠지 사용자에게 묻고, 고치기로 하면 적용 뒤 그 줄만 고친다
     - `solo`면 혼자 쓰기를 풀어 `shared/`의 파일 `shared`개가 모두 `git status`에 보이게 된다는 것. 커밋은 사용자가 고른다
   - 사용자가 고른 것을 답 파일로 쓴다. 계획의 `token`을 그대로 넣는다. `files`에는 기본값과 다르게 고른 문서만 적는다(`move` 또는 `skip`). 답 파일은 `.siloroot/state/adopt-answers.json`에 둔다

     ```json
     { "token": "<계획의 token>", "files": { "docs/adr/0002-cache.md": "move", "misc/bug-login.md": "skip" } }
     ```

     ```bash
     node "${CLAUDE_PLUGIN_ROOT}/scripts/init.mjs" "<프로젝트 폴더>" --adopt "<프로젝트 폴더>/.siloroot/state/adopt-answers.json"
     ```

   - `error`가 `plan-changed`면 계획을 본 뒤 파일이 바뀐 것이다. 아무것도 쓰지 않았다. 계획을 다시 보고 다시 묻는다. `bad-answers`면 `bad`의 문서와 까닭을 보이고 고쳐 다시 실행한다
   - 결과를 알린다: 옮긴 문서(`moved`), 그대로 둔 문서(`skipped`), 폴더 안내(`notices`), 고친 경로 수(`edits`)와 파일 수(`files`), 혼자 쓰기를 풀었는지(`leftSolo`), 백업 이름(`backup`). 원본 지움, 팀 파일 고침, 안내, `shared/`가 `git status`에 보이니 확인하고 커밋하라고 알린다. AI는 커밋하지 않는다
   - 되돌리려면 "되돌려 줘"라고 하면 된다고 알린다(`/siloroot:migrate`의 되돌리기). 원본, 고친 파일, 혼자 쓰기, git 제외 목록이 전과 같아진다

이미 초기화된 폴더에서 다시 실행해도 된다. 그때는 `created`와 `updated`가 비어 있다. 다시 실행할 때 홈 쓰기 허락을 더하려면 `--home-access add`를 붙인다. 아직 가져오지도 남기지도 않은 마크다운이 있으면 4단계처럼 다시 묻는다.

## 홈만 만들기

사용자가 홈만 만들거나 맞추고 싶어 하면 홈 폴더를 인자로 준다. 이미 있으면 맞추기만 한다.

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/init.mjs" "<홈 폴더 절대 경로>" --mode home
```
