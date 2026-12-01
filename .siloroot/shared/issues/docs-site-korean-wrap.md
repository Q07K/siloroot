---
type: issue
status: 해결
created: 2026-12-01
related: [shared/requirements/docs-site.md, shared/issues/docs-site-korean-anchor.md]
---

# 가이드 사이트에서 한글이 낱말 가운데서 줄이 바뀜

사용자가 가이드 사이트를 보고 "문서 읽히는데 디테일이 다 망가짐"이라고 해서 화면을 열어 보며 찾음.

## 겪은 일

- 한 낱말이 두 줄로 갈림. 예: "끝" / "난 일인지"
- 한글 글꼴이 따로 정해져 있지 않음. 본문 글꼴 목록이 Inter와 system-ui뿐이라 PC마다 다른 대체 글꼴로 나옴
- 본문 폭 688px에 긴 문장이 든 표가 끼어 칸이 좁게 눌림

## 원인

- VitePress 기본 테마의 `word-break`가 `normal`. 한글은 글자 사이 어디서나 줄을 바꿀 수 있다고 봄
- 기본 테마의 `--vp-font-family-base`에 한글 글꼴이 없음

## 해결

- `docs/.vitepress/theme/`에 기본 테마를 잇는 테마와 `custom.css`를 더함
  - `word-break: keep-all`, `overflow-wrap: break-word`
  - 글꼴 목록에 PC의 한글 글꼴(Apple SD Gothic Neo, Malgun Gothic, Noto Sans KR). 웹 글꼴은 받지 않음
  - 본문과 표의 줄 간격, 표 칸 위 맞춤
- 표의 긴 문장은 글을 다시 쓰며 문단으로 옮김
- 로컬 dev 서버에서 `word-break: keep-all`과 글꼴 목록 적용 확인
- PR #77(`docs/guide-rewrite`) main에 머지(merge commit `8eb472e`, 2026-12-01). 배포 성공, 실제 주소에서 한글 줄바꿈과 처음 써 보기 → FAQ 제목 링크 확인
