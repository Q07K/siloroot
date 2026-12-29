# SiloRoot

[English](README.md) | **한국어**

AI와 일하면서 정한 것, 겪은 문제, 공부한 것을 마크다운 폴더 하나에 쌓고, 다음 세션의 AI가 그것을 다시 읽고 일하게 하는 Claude Code 플러그인이다.

도구마다 흩어진 기록(사일로)을 마크다운 폴더 하나(뿌리)로 모은다. 폴더의 마크다운 파일이 원본이고, 사람은 로컬 뷰어 화면으로, AI는 파일로 같은 내용을 본다. 아직 초기 버전(v0)이다.

![SiloRoot 뷰어의 연결 그래프. 문서가 shared, private, home 영역과 폴더별로 모여 있고, Claude가 읽고 고친 문서에 1부터 7까지 번호가 붙어 있다](docs/public/images/viewer-graph.png)

예시 작업 공간의 연결 그래프다. 문서가 폴더별로 모이고, 번호는 Claude가 이번 답에서 읽고 고친 차례다.

## 무엇을 해 주나

- **규칙을 매번 맥락에 넣는다.** 작업 공간 규칙은 `CLAUDE.local.md`로 세션마다 불러오고, 팀 컨벤션(`shared/conventions/`)은 세션 시작 훅이 본문째 넣는다. "먼저 읽어라"라고 시키지 않아도 되고, `/clear`와 대화 압축 뒤에도 다시 넣는다.
- **대화는 섞여도 문서는 나눈다.** 한 대화가 공부, 아이디어, 결정, 버그 사이를 오가도 Claude가 내용의 종류를 보고 자리를 골라 적고 서로 잇는다. 정한 것은 결정 기록, 겪은 문제는 이슈, 개념 질문은 공부 노트로 간다. 규칙 블록이 시키는 일이라 훅처럼 강제되지는 않는다.
- **한 일이 남는다.** 요청을 마칠 때마다 Claude가 그날 작업 일지에 한 줄을 적고, 사용자가 확인할 것은 따로 모은다.
- **사람은 뷰어로 본다.** 이 PC 안에서만 열리는 뷰어에서 문서를 읽고, 고치고, 문장에 댓글을 단다. 연결 그래프는 문서 사이 연결과 Claude가 이번 답에서 거쳐 간 문서를 순서대로 보인다.
- **공부와 습관은 홈에 쌓인다.** 문답으로 공부한 노트, 승인한 작업 습관, 글쓰기 규칙은 사람마다 하나인 홈 폴더에 모여 모든 프로젝트에서 쓰인다.

## 맞는 사람, 안 맞는 사람

- 맞는 사람
  - Claude Code로 프로젝트를 오래 끌고 가며 결정과 맥락을 남기고 싶은 사람
  - 문서를 마크다운 파일로, 코드 저장소 옆에 두고 싶은 사람
- 안 맞는 사람
  - 토큰을 최대한 아끼려는 사람. 규칙과 컨벤션을 매번 맥락에 넣고 기록을 적느라 토큰을 더 쓴다. 얼마나 쓰는지는 [사용 기록](docs/reference/metrics.md)으로 잴 수 있다
  - Claude Code나 Codex 밖의 도구(로컬 LLM, 다른 채팅 앱)만 쓰는 사람
  - 영어 템플릿이 필요한 사람. 템플릿과 스킬 문구는 지금 한국어뿐이다

## 준비물

- Claude Code
- `PATH`에 잡힌 Node.js (훅과 뷰어가 `node`로 실행된다)

## 설치

```powershell
claude plugin marketplace add Q07K/siloroot
cd <작업 공간으로 쓸 폴더>
claude plugin install siloroot@siloroot --scope project
```

저장소를 내려받아 쓰려면 첫 줄 대신 `claude plugin marketplace add <내려받은 경로>`를 쓴다.

그 폴더에서 Claude Code를 열고 `/siloroot:init`을 실행한다.

### Claude에게 맡기기

명령을 직접 치지 않고 Claude Code에 말로 맡겨도 된다. 데스크톱 앱처럼 터미널을 따로 열지 않고 쓰는 곳에서 편하다. 작업 공간으로 쓸 폴더를 Claude Code에서 프로젝트로 열고 이렇게 말한다.

```text
이 프로젝트에 SiloRoot 플러그인을 설치해 줘. 마켓플레이스는 Q07K/siloroot야.
```

- Claude가 지금 열린 프로젝트 폴더에서 위의 두 명령을 실행한다. 폴더 경로를 말하거나 `cd`할 필요는 없다. 권한 설정에 따라 실행 승인을 한 번 눌러야 할 수 있다.
- 설치를 부탁한 대화에는 적용되지 않는다. 설치가 끝나면 같은 프로젝트에서 새 세션을 열고 `/siloroot:init`을 실행한다.
- 업데이트도 같다. "이 프로젝트의 SiloRoot 플러그인 업데이트해 줘"라고 하면 Claude가 `claude plugin update siloroot@siloroot --scope project`를 실행한다. 적용하려면 새 세션을 연다.

### Codex에서 쓰기

Codex에서도 쓸 수 있다. 설치와 훅 신뢰는 [Codex에서 쓰기](docs/reference/codex.md)에 있다.

## 처음 써 보기

1. 설치한 폴더에서 새 세션을 열고 `/siloroot:init`을 실행한다. 처음이면 홈 위치를 묻고, 끝나면 뷰어가 열린다.
2. 평소처럼 일을 시킨다. 예를 들면 이렇다.
   - "접근 토큰 만료는 15분으로 하자" → 결정 기록
   - "이 에러 원인 찾아 줘" → 원인을 찾으면 이슈 문서
   - "CRDT가 뭐야?" → 홈의 공부 노트
   - "이 회의 내용 문서로 써 줘" → 맞는 자리의 틀대로 만든 문서
3. 뷰어의 "연결" 화면을 본다. 새로 생긴 문서와 연결이 표시되고, Claude가 읽고 고친 문서에 차례 번호가 붙는다.

이미 마크다운 문서가 있는 프로젝트라면 init이 그 문서를 자리로 복사해 올지 묻는다. 팀 저장소에서는 혼자 먼저 써 보고 나중에 팀에 들일 수 있다([만들어지는 폴더](docs/reference/workspace.md)).

## 스킬

| 스킬 | 언제 |
| --- | --- |
| `/siloroot:init` | 폴더를 작업 공간으로 만든다. 없는 파일만 만들고 뷰어를 연다. 프로젝트에 이미 있는 마크다운을 자리로 복사해 올지 묻는다. 팀 저장소에서 혼자 먼저 써 보고 팀에 들일 수 있다 |
| `/siloroot:search` | 이전 기록을 찾고 원문 행을 확인한다. 로컬 뷰어의 **연결 → 흔적**에서 검색 후보와 읽은 행을 구분해 본다 |
| `/siloroot:context` | 작업할 문서의 규칙, 변경 영향과 문서 연결을 점검한다 |
| `/siloroot:note` | 기술 개념을 문답으로 공부한다. 공부 노트가 생기고 이어 적힌다. 질문이 옆 주제로 번지면 노트를 나누고 링크로 묶는다 |
| `/siloroot:verify` | "검증해 줘". Claude가 질문하고 판정해 검증 기록과 이해도를 갱신한다 |
| `/siloroot:feedback` | 뷰어에서 남긴 댓글과 웹 편집을 처리하고, Claude가 일하면서 본 작업 습관과 선호를 사용자 정보 후보로 남긴다. "앞으로 항상 …해 줘"라고 직접 말한 것도 후보를 먼저 만들고, 그 말을 승인으로 보아 사용자 정보(홈의 `profile.md`)에 넣는다. 홈에서 기다리는 후보까지 훅이 알려 준다 |
| `/siloroot:update` | 새 플러그인 버전을 받고(먼저 묻는다), 작업 공간과 홈의 관리 블록과 안내 문서를 맞추고, 뷰어 서버를 새 버전으로 바꾸고, 그 버전에서 무엇이 바뀌었는지 보인다. 새 버전이 나올 때마다 돌린다 |
| `/siloroot:migrate` | 예전 모양의 작업 공간을 새 모양으로 옮긴다(마이그레이션). 모양이 바뀌는 버전에서만 쓴다. 바뀌는 것을 먼저 보여 주고 승인받으며, 백업을 남겨 되돌릴 수 있다 |

한 대화가 공부, 아이디어, 결정, 프로젝트 사이를 오가도 된다. 대화는 흐르게 두고, Claude가 내용의 종류를 보고 알맞은 폴더에 문서를 나눠 서로 잇는다. 규칙은 작업 공간의 `CLAUDE.md` 블록에 들어간다.

## 업데이트

새 버전이 나오면 `/siloroot:update`를 실행한다. 플러그인을 올릴지 묻고, 작업 공간을 맞추고, 바뀐 것을 보인다. 자동 업데이트 켜기, 작업 공간 모양 옮기기(마이그레이션), 되돌리기는 [업데이트](docs/reference/update.md)에 있다.

## 더 읽기

사용자 가이드 사이트: <https://q07k.github.io/siloroot/>. 같은 글이 이 저장소의 `docs/`에 마크다운으로 있다.

| 문서 | 내용 |
| --- | --- |
| [처음 써 보기](docs/guide/getting-started.md) | 설치, init이 묻는 것, 첫 세션 |
| [SiloRoot가 일하는 방식](docs/guide/how-it-works.md) | 작업 공간과 홈, 규칙과 훅, 뷰어, 스킬 |
| [하루 써 보기](docs/guide/a-day.md) | 어떤 말을 하면 어떤 문서가 생기는지, 훅이 하는 일과 규칙이 시키는 일 |
| [문서 자리](docs/guide/doc-places.md) | 프로젝트와 홈의 자리, 대화에서 생기는 일마다 갈 문서 |
| [자주 묻는 것](docs/guide/faq.md) | 토큰, 다른 도구, 팀과 쓰기, 개인 문서, 업데이트 |
| [만들어지는 폴더](docs/reference/workspace.md) | 프로젝트와 홈의 폴더, 기존 문서 가져오기, 팀 저장소에서 혼자 써 보기와 팀에 들이기 |
| [업데이트](docs/reference/update.md) | 업데이트 흐름, 자동 업데이트, 마이그레이션과 되돌리기 |
| [뷰어](docs/reference/viewer.md) | 화면, 연결 그래프, 흔적, 문서 뷰, 훅이 하는 일 |
| [사용 기록](docs/reference/metrics.md) | 단계마다 남는 시간과 토큰 기록, 요약 보기 |
| [Codex에서 쓰기](docs/reference/codex.md) | Codex 설치, 훅 신뢰, 규칙을 넣는 두 길 |

## 개발

```powershell
npm test
claude plugin validate .
```

버전은 PR마다 올리지 않고 내보낼 때 올린다. 기능은 `main`에 쌓았다가 부 버전(0.x.0) 하나로 함께 내보내고, 이미 내보낸 버전의 버그 수정은 바로 패치 버전(0.x.y)으로 낸다. 내보내기 전의 `main`을 써 보려면 내려받은 저장소를 터미널 세션 하나에 불러온다.

```powershell
claude --plugin-dir <내려받은 경로>
```

그 세션에만 적용된다. 그동안 이 프로젝트에 설치된 SiloRoot는 꺼 두어 훅이 같이 돌지 않게 하고(`claude plugin disable siloroot@siloroot --scope project`), 끝나면 다시 켠다(`claude plugin enable siloroot@siloroot --scope project`).

개인 정보 검사 테스트는 git에 올리지 않는 `test/banned-words.local.txt`(한 줄에 낱말 하나)에서 금지어를 읽는다. 파일이 없으면 금지어 없이 지나간다.

README와 사용자 가이드(`docs/`, VitePress)는 영어(`README.md`, `docs/en/…`)와 한국어(`README.ko.md`, `docs/…`) 두 벌이다. 한쪽을 고치면 다른 쪽도 같이 고친다. 가이드는 `docs/`에서 `npm install` 뒤 `npm run dev`로 띄워 보고, `main`에 올라가면 GitHub Actions가 GitHub Pages에 낸다.

## 라이선스

MIT

뷰어에 Pretendard 가변 글꼴(`viewer/fonts/PretendardVariable.woff2`, Pretendard 1.3.9, 길형진)을 함께 넣었다. 이 글꼴은 SIL 오픈 폰트 라이선스 1.1을 따른다. 전문은 `viewer/fonts/LICENSE-Pretendard.txt`에 있다.
