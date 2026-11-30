---
type: requirement
status: 진행 중
created: 2026-11-30
related: [shared/ideas/existing-docs-import.md, shared/design/existing-docs-import.md, shared/design/existing-docs-adoption.md, shared/roadmap.md]
---

# 기존 문서를 SiloRoot로 가져오기

## 문제

- 이미 마크다운 문서가 있는 프로젝트는 SiloRoot를 들이기 어려움
  - init은 빈 자리만 만들고, 기존 문서는 뷰어와 자리에 닿지 않음
  - 문서는 `docs/`에 모여 있기도 하고, 저장소 곳곳에 흩어져 있기도 함
- 팀 저장소에서 팀 전체가 쓰기 전에 혼자 먼저 써 보고 싶음
  - 지금도 혼자 쓸 수는 있지만 `shared/`가 `git status`에 보여서 실수로 올릴 수 있음
- 다른 사용자 피드백도 같은 이야기

## 목표와 비목표

- 목표
  - 1단계(혼자 써 보기)
    - init의 혼자 쓰기: `.siloroot/` 전체를 이 PC의 git 제외 목록에 넣음
    - 기존 마크다운을 SiloRoot 자리로 복사해 옴. 원본과 팀 파일은 건드리지 않음
    - 폴더마다, 문서마다 갈 자리를 표로 보이고 사용자가 고침
    - 복사한 문서에 속성을 붙이고, 복사한 문서끼리의 링크를 SiloRoot 경로로 고침
    - init을 다시 돌리면 아직 가져오지 않은 문서가 있을 때 다시 물음
    - 되돌리기는 `/siloroot:migrate`의 되돌리기로
  - 2단계(팀에 들이기)
    - 혼자 쓰기를 풀고, 원본을 옮기고 폴더마다 안내 한 장, 저장소 안 링크 고치기(아이디어의 정한 것)
- 비목표
  - 개인 영역(private)에 맞는 문서 가져오기. 원래 자리에 둠
  - 문서가 참조하는 그림을 함께 옮기기. 원래 자리를 가리키게 경로만 고침
- 성공 기준
  - 흩어진 마크다운이 있는 저장소에서 init 한 번으로 혼자 쓰기와 가져오기가 끝남
  - `git status`가 init 전과 같음(혼자 쓰기)
  - 되돌리면 가져온 문서가 사라짐

## 거쳐 온 길

| 종류 | 문서 |
| --- | --- |
| 아이디어 | `shared/ideas/existing-docs-import.md` |
| 결정 | 아이디어 문서의 정한 것 표 |
| 설계 | `shared/design/existing-docs-import.md`(1단계), `shared/design/existing-docs-adoption.md`(2단계) |
| 구현 계획 | 설계 문서의 바꾸는 곳 |
| PR | #59(1단계), 0.8.15로 내보냄. #61(2단계), 0.8.16으로 내보냄 |
| 이슈 | `shared/issues/subfolder-git-exclude.md` |

## 결과

- 1단계(혼자 써 보기): main에 머지(PR #59), 0.8.15로 내보냄
  - 혼자 쓰기(`--solo`), 기존 마크다운 복사해 오기(`--import-plan`, `--import`), 다시 돌리면 남은 문서만 묻기, 되돌리기
  - 테스트 20개 더함. 실제 세션에서 스킬 흐름은 아직 확인 전
- 2단계(팀에 들이기): main에 머지(PR #61), 0.8.16으로 내보냄
  - `--adopt-plan`, `--adopt`(원본 지움, 폴더 안내, 저장소 안 링크 고침, 혼자 쓰기 풂), `--team`, 되돌리기
  - 하위 폴더 작업 공간은 0.8.16에서 막았다가 0.8.17에서 풂(`shared/issues/subfolder-git-exclude.md`)
  - 테스트 14개 더함. 실제 세션에서 스킬 흐름은 아직 확인 전
