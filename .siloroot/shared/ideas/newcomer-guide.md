---
type: idea
status: 진행 중
created: 2026-12-01
related: [shared/ideas/publish-copy.md, shared/ideas/dev-project-use.md, shared/requirements/newcomer-readme.md, shared/requirements/docs-site.md, shared/decisions/docs-site-vitepress.md]
tags: [소개, 문서]
---

# 처음 보는 사람을 위한 소개와 사용 가이드

SiloRoot를 다른 개발자에게 소개하다 나온 이야기. 논의 과정은 private/discussions/2026-12-01-newcomer-guide.md에 있음.

## 왜

- 처음 보는 사람이 묻는 것은 "무엇이 알아서 되나"와 "어떻게 시작하나"
  - 자동으로 쌓이나, 주제별로 나눠 주나, AI가 지침을 정말 읽나
- 지금 README는 설치와 동작을 자세히 적은 참고 설명서
  - 기능은 다 있지만 중간 문단에 묻혀 있음
  - 그림이 없음. 관심은 화면 그림에서 시작되는 경우가 많음

## 안 (AI 의견)

| 안 | 하는 일 | 장점 | 단점 |
| --- | --- | --- | --- |
| A. README 맨 위 바꾸기 | 한 줄 소개, 그림, 알아서 되는 것, 맞는 사람, 3단계 시작. 참고 설명은 `docs/`로 | 지금 링크가 바로 좋아짐. 고칠 곳이 늘지 않음 | 검색, 사이드바 같은 사이트 기능 없음 |
| B. GitHub Pages 문서 사이트 | `docs/`를 사이트로 냄 | 목차, 주소가 깔끔함 | 버전이 빨리 바뀌어 맞출 곳이 늚 |

- A를 먼저 하고, `docs/`가 여러 장이 되면 B를 켬
  - Pages는 `docs/` 폴더를 빌드 없이 낼 수 있어 A의 글을 그대로 씀
- 그림은 데모 작업 공간 데이터로 찍음
- README 두 벌 규칙을 따름. `docs/`도 두 벌로 둘지는 정해야 함

## 정한 것

- **2026-12-01, 사용자:** A(README 맨 위 바꾸기)부터 함. 요구사항 `shared/requirements/newcomer-readme.md`
- **2026-12-01, 사용자:** B(GitHub Pages 사이트)도 함. VitePress로, 사용자 가이드를 새로 쓰고 참고 문서를 함께 둠. 결정 `shared/decisions/docs-site-vitepress.md`, 요구사항 `shared/requirements/docs-site.md`

## 열린 질문

- 소개 첫 줄을 무엇으로 할지("기록하는 AI"인지 "기록 덕분에 일을 더 잘하는 AI"인지)
- 데모 작업 공간을 저장소에 둘지
