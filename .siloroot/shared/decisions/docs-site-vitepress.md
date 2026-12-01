---
type: decision
status: 확정
created: 2026-12-01
related: [shared/ideas/newcomer-guide.md, shared/requirements/docs-site.md]
---

# 사용자 가이드 사이트는 VitePress로 GitHub Pages에 낸다

## 맥락

- README 맨 위를 처음 보는 사람용으로 바꾸고 참고 설명을 `docs/`로 옮김(0.8.18, `shared/requirements/newcomer-readme.md`)
- 아이디어 문서의 B안(GitHub Pages 사이트)을 이어서 하기로 함

## 정한 것 (사용자, 2026-12-01)

- 도구: VitePress. GitHub Actions가 빌드해 GitHub Pages에 냄
- 내용: 사용자 가이드 장을 새로 쓰고, 지금 `docs/`의 참고 문서 5개는 "참고" 장으로 둠

## 버린 것

| 안 | 까닭 |
| --- | --- |
| Jekyll + just-the-docs | 의존성과 워크플로가 없지만 두 언어 전환이 없음. 문서마다 목차 순서 속성을 붙여야 함 |
| Jekyll 기본 | 목차·검색이 없어 가이드가 아니라 README를 웹으로 옮긴 모양 |

## 근거

- 두 언어(한국어, 영어) 전환, 왼쪽 목차, 검색이 기본으로 있음
- 원본은 그대로 마크다운. AI도 파일로 읽음
- 의존성은 `docs/` 안에만 둠. 플러그인 쪽은 지금처럼 의존성 없음

## 반영

- 코드: PR #73 머지, `.github/workflows/docs.yml`로 배포(2026-12-01)
- 문서: `docs/`(가이드 4장, 참고 5장, 두 벌), README "더 읽기", `CLAUDE.md` 두 벌 규칙
