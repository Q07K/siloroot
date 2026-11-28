---
type: design
status: 확정
created: 2026-11-29
related: [shared/requirements/unified-doc-view.md, shared/decisions/doc-view-header-links.md, shared/decisions/selection-comment-box.md, shared/design/narrow-doc-view.md, shared/conventions/viewer-responsive.md, shared/conventions/reuse-existing-implementation.md]
---

# 문서 뷰: 기술 블로그처럼 읽기

`shared/requirements/unified-doc-view.md` 2단계(문서 뷰 디자인 개선)의 두 번째 항목. 좁은 문서 뷰의 단추 줄(`shared/design/narrow-doc-view.md`)을 대신함.

## 의도

- 속성이 같은 색 `key: value` 칩으로 쌓여 읽히지 않음
- 연결 목록과 댓글 카드가 오른쪽 칸을 차지해 목차가 밀림
- 넓은 화면에서 본문 한 줄이 너무 김(1920 창에서 1499px)
- 사용자: "문서뷰가 최대한 기술블로그 디자인처럼 읽혔으면 좋겠음"

## 정한 것

| 무엇 | 모양 | 근거 |
| --- | --- | --- |
| 머리 | 한 줄 속성(종류 · 상태 · 만든 날 · 고친 날 · 태그 · 연필), 제목, 개수 단추(관련 · 가리킴 · 가리켜짐 · 피드백). 단추를 누르면 그 목록 상자 | `shared/decisions/doc-view-header-links.md` |
| 읽기 | 카드 없이 바탕 위 글. 본문 16px(그릇 640 이상 17px), 줄 간격 1.8, 읽기 폭 720px | 같은 결정 |
| 목차 | 그릇 960px 이상: 본문 720 + 간격 56 + 목차 232 묶음을 가운데에, 목차는 붙어 다니고 지금 절을 표시. 미만: 오른쪽 아래 떠 있는 "목차" 단추 | 같은 결정 |
| 줄어든 머리 | 개수 단추 줄이 위로 넘어가면 위에 붙음. 상태 · 제목 › 지금 절 · 개수 · 연필, 아래에 읽은 만큼 줄. 그릇 640 미만은 개수 이름 없이 아이콘과 숫자 | 같은 결정 |
| 편집 | 머리 한 줄 끝 연필. 위 편집 줄은 없앰 | 같은 결정 |
| 댓글 | 고른 문장 위에 뜨는 작은 상자. 따로 여는 단추 없음. 문서 전체 댓글은 제목을 고름 | `shared/decisions/selection-comment-box.md` |
| 상태 색 | 완료·확정·해결·사용 중 초록, 진행 중·열림·제안·아이디어 파랑, 접음·폐기·안 고침·바뀜 빨강, 보류·보관·끝남 회색. 모든 화면의 상태 칩이 같은 색 | AI가 정함, 사용자가 받음(2026-11-29) |
| 종류 이름 | `lib/vocab.mjs`의 `TYPE_LABEL`. 빌드가 뷰어 데이터(`typeLabel`)로 넘김 | AI가 정함, 사용자가 받음 |
| 다른 작업 공간 문서 | 같은 문서 뷰. 편집과 댓글 없음, 관련은 글자로만, 가리켜짐은 이 작업 공간에서 가리키는 문서 | 같은 구현을 쓰는 컨벤션 |

## 만드는 법

- 그리기: `docViewHtml` 하나가 머리, 본문, 목차, 줄어든 머리, 댓글 상자를 그림. `renderDocView`(내 문서)와 `renderExtDocView`(다른 작업 공간 문서)가 부름
- 동작: `wireDocView`가 목차, 목록 상자, 줄어든 머리, 지금 절, 읽은 만큼 줄을 한 스크롤 처리로 맡음. 스크롤은 문서 화면이면 창, 패널이면 패널 몸통(`.xb`)
- 위에 붙은 화면 머리 높이 `--dvtop`, 보이는 높이 `--dvh`를 `wireDocView`가 정함(창 크기, 그릇 크기가 바뀔 때)
- 지금 절과 읽은 만큼은 순수 함수 `curSection`, `readRatio`(`@areas` 구역, `test/graph-areas.test.mjs`)
- 댓글 상자: `wireCommentBox`. 보내기, 인용, 패널의 쓰던 글 보존은 기존 `wireDocTools`가 그대로 맡음(id를 바꾸지 않음)
  - 입력 칸으로 포커스가 가도 고른 부분은 CSS Highlight로 칠함
  - 입력 칸에서 아무것도 고르지 않고 복사하면 고른 문장이 복사됨
  - 한 줄 속성, 개수 단추, 목록 상자에서 고른 것은 띄우지 않음
  - Esc는 상자를 닫고 쓰던 글을 버림(숨은 글이 실시간 갱신을 막거나 패널을 떠날 때 묻지 않게). 바깥 누르기는 쓰던 글이 없을 때만 닫음
  - 패널이 다시 그려지며 쓰던 글을 되살리면 머리 아래에 다시 엶
- 줄어든 머리는 숨었을 때 `inert`라 탭 이동에서도 빠짐

## 확인

- 크기: 1920·1280 문서 화면, 960×1040, 640×1040(화면 머리가 위에 붙음), 연결 패널 기본(1280 창), 1920 창에서 넓게 끈 패널(목차가 옆으로), 아래 패널(640×1040), 전체 패널(640×520), 다크 모드
- 쓰기: 복사한 작업 공간에서 문서 화면과 패널에서 댓글 보내기, 문서 화면에서 편집 저장
- 문서: 절 없음, 속성 없음, 맨 앞 `#` 제목 없음, 피드백 있음, 홈 문서
- 서버 없이 연 정적 뷰어(편집, 댓글 없음)는 브라우저에서 열어 보지 못함. 코드로만 확인

## 바꾸는 곳

- 코드: `viewer/template.html`, `viewer/build.mjs`, `lib/vocab.mjs`, 테스트 `test/graph-areas.test.mjs`, `test/build.test.mjs`
- 문서: `README.md`, `README.ko.md`, `CHANGELOG.md`, 피드백 폴더 템플릿의 "댓글 창" 표현
