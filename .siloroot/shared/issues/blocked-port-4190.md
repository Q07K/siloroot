---
type: issue
status: 해결
created: 2026-12-30
related: []
---

# 포트 4190을 배정받은 작업 공간은 뷰어가 열리지 않음

0.8.23으로 `/siloroot:update`를 돌린 다른 프로젝트에서 나옴(2026-12-30).

## 겪은 일

- 세션 시작 때마다 "포트 4190을 다른 폴더가 쓰는 중입니다" 알림. `update.mjs --servers`도 `state: other`
- 실제로 4190을 듣는 프로세스는 없음. 서버가 켜지지 않아 뷰어를 못 엶
- 작업 공간이 10개쯤 되면 순서대로 4190이 배정됨

## 원인

- 4190은 Fetch 표준의 막힌 포트(bad port). 브라우저와 Node `fetch`가 접속해 보지도 않고 실패시킴
  - 4180~4299를 모두 재 보니 막힌 번호는 4190 하나(Node 22.20)
- `findFreePort`(`lib/config.mjs`)와 `pickHomePort`(`lib/migrations/002-project-areas.mjs`)가 듣기 가능한지, 이미 쓰는지만 보고 고름
- `whoIsThere`(`lib/servers.mjs`)가 `ECONNREFUSED` 아닌 실패를 모두 `other`로 판정. 까닭이 틀린 알림이 나감

## 해결

- `BLOCKED_PORTS`(`lib/config.mjs`)를 두고 포트를 고르는 두 곳에서 건너뜀
- `whoIsThere`에 `blocked` 상태를 더함. 사용자가 직접 적은 다른 막힌 번호도 잡음
- 세션 시작 알림(`viewer/autostart.mjs`)이 막힌 번호라고 말하고 `port`를 바꾸라고 안내함
- 0.8.27로 냄
- 이미 4190을 쓰는 작업 공간의 설정은 저절로 바꾸지 않음. 알림을 보고 사용자가 바꿈

## 다시 안 나게

- 테스트: 새 포트 고르기, 모양 2 → 3의 홈 포트 고르기, 막힌 번호 알림
