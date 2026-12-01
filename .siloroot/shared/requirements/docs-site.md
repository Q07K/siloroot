---
type: requirement
status: 완료
created: 2026-12-01
related: [shared/ideas/newcomer-guide.md, shared/decisions/docs-site-vitepress.md, shared/decisions/docs-guide-explanatory-voice.md, shared/issues/docs-site-korean-wrap.md, shared/issues/docs-site-korean-anchor.md, shared/requirements/newcomer-readme.md, shared/roadmap.md]
---

# 사용자 가이드 사이트(GitHub Pages)

## 문제

- README는 첫 소개와 설치까지만 다룸. 써 보면서 생기는 "무슨 말을 하면 어디에 무엇이 생기나", "토큰은", "팀과는" 같은 물음에 답할 곳이 없음
- `docs/`의 참고 문서는 동작을 자세히 적은 설명서라 처음 쓰는 사람이 따라가기 어려움

## 목표와 비목표

- 목표
  - GitHub Pages 주소 하나로 사용자 가이드를 줄 수 있음
  - 가이드 장: 처음 써 보기, 하루 써 보기(말 → 생기는 문서), 문서 자리 안내, 자주 묻는 것
  - 참고 장: 지금 `docs/`의 5개 문서
  - 한국어, 영어 두 벌. 왼쪽 목차와 검색
  - `main`에 올라가면 자동으로 다시 냄
- 비목표
  - 플러그인 쪽에 의존성 더하기
  - 참고 문서 내용 고치기 → 2026-12-01 뒤집음. 참고 문서도 다시 씀(`shared/decisions/docs-guide-explanatory-voice.md`)
- 성공 기준
  - 로컬에서 빌드가 깨지지 않고, 두 언어 모든 쪽이 열림
  - 금지어 검사와 두 벌 짝 검사가 새 구조에서도 돎

## 거쳐 온 길

| 종류 | 문서 |
| --- | --- |
| 아이디어 | `shared/ideas/newcomer-guide.md` |
| 결정 | `shared/decisions/docs-site-vitepress.md`, `shared/decisions/docs-guide-explanatory-voice.md` |
| 설계 | |
| 구현 계획 | |
| 이슈 | `shared/issues/docs-site-korean-wrap.md`, `shared/issues/docs-site-korean-anchor.md` |

## 결과

- PR #73(`feat/docs-site`) main에 머지(2026-12-01). GitHub Pages(Source: GitHub Actions)를 켜고 첫 배포 성공. 주소는 README "더 읽기"에 있음
  - VitePress 1.6.4, 한국어 루트, 영어 `/en/`. 가이드 4장 × 두 벌, 참고 5장 × 두 벌
  - 로컬 빌드·미리보기에서 두 언어 모든 쪽, 그림, 한국어 검색 확인
- 실제 주소에서 한국어 첫 화면, 영어 가이드, 참고 쪽, 그림, 한국어 검색 확인
- PR #75: 워크플로 액션을 Node 24 버전으로 올림(2026-12-01). 머지 뒤 배포에서 Node 20 경고가 사라지고 배포 성공
- 2026-12-01 다시 쓰기: 사용자가 "읽기 싫고 설명력이 떨어지고 디테일이 망가짐"이라고 함
  - 한글 줄바꿈, 글꼴, 표 간격 고침. 한글 제목 링크가 제목으로 가지 못하던 것 고침
  - 가이드·참고 문서를 합니다체 설명글로 다시 쓰고 "SiloRoot가 일하는 방식" 쪽을 더함
  - PR #77(`docs/guide-rewrite`) main에 머지(merge commit `8eb472e`, 2026-12-01). 배포 성공, 실제 주소에서 한글 줄바꿈과 처음 써 보기 → FAQ 제목 링크 확인
- 남은 것: 첫 화면 문구(README 첫 줄과 함께), 다시 쓴 가이드 사용자 확인
