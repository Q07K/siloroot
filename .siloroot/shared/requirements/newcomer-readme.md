---
type: requirement
status: 진행 중
created: 2026-12-01
related: [shared/ideas/newcomer-guide.md, shared/roadmap.md]
---

# 처음 보는 사람을 위한 README

## 문제

- 처음 보는 사람은 "무엇이 알아서 되나"와 "어떻게 시작하나"를 먼저 물음
- 지금 README는 설치와 동작을 자세히 적은 참고 설명서. 그 답이 중간 문단에 묻혀 있음
- 그림이 없음

## 목표와 비목표

- 목표
  - README 맨 위만 읽고 무엇을 해 주는지, 나에게 맞는지, 어떻게 시작하는지 앎
  - 데모 작업 공간으로 찍은 화면 그림 하나
  - 긴 참고 설명은 `docs/`로 옮기고 README에서 가리킴. 내용은 그대로 옮김
- 비목표
  - GitHub Pages 사이트(`docs/`가 여러 장이 되면 다시 봄)
  - 참고 설명 내용 고치기
- 성공 기준
  - README 두 벌이 같은 구조
  - 옮긴 참고 설명이 빠짐없이 `docs/`에 있음
  - 금지어 검사가 `docs/`도 봄

## 거쳐 온 길

| 종류 | 문서 |
| --- | --- |
| 아이디어 | `shared/ideas/newcomer-guide.md` |
| 결정 | 아이디어 문서 "정한 것" |
| 설계 | |
| 구현 계획 | |
| 이슈 | |

## 결과

- PR #67(`docs/readme-landing`) main에 머지(2026-12-01). 문서는 PR #68. 0.8.18로 내보냄(PR #69)
  - README 두 벌 맨 위: 한 줄 소개(AI 초안), 데모 그림, 무엇을 해 주나, 맞는 사람·안 맞는 사람, 처음 써 보기, 더 읽기 표
  - `docs/`로 옮긴 문서 5개 × 두 벌: workspace, update, viewer, metrics, codex. 옛 줄이 모두 남았는지 스크립트로 비교(일부러 고친 4줄만 다름)
  - README 241줄 → 126줄
  - 테스트: 금지어 검사가 `docs/`도 봄, 두 벌 짝·README 링크·상대 링크 검사
- GitHub에서 README 그림과 링크가 보이는 것 확인(2026-12-01)
- 남은 것: 첫 줄 포지션 정하기
