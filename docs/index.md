---
layout: home

hero:
  name: SiloRoot
  text: AI와 일한 기록을 마크다운 폴더 하나에
  tagline: AI와 일하면서 정한 것, 겪은 문제, 공부한 것을 마크다운 폴더 하나에 쌓고, 다음 세션의 AI가 그것을 다시 읽고 일하게 하는 Claude Code 플러그인
  actions:
    - theme: brand
      text: 처음 써 보기
      link: /guide/getting-started
    - theme: alt
      text: 하루 써 보기
      link: /guide/a-day
    - theme: alt
      text: GitHub
      link: https://github.com/Q07K/siloroot

features:
  - title: 규칙을 매 세션 넣습니다
    details: 작업 공간 규칙은 세션마다 불러오고, 팀 컨벤션은 세션 시작 훅이 본문째 넣습니다. "먼저 읽어라"라고 시키지 않아도 됩니다.
  - title: 대화는 섞여도 문서는 나눕니다
    details: 정한 것은 결정 기록, 겪은 문제는 이슈, 개념 질문은 공부 노트로 갑니다. Claude가 종류를 보고 자리를 골라 적고 서로 잇습니다.
  - title: 한 일이 남습니다
    details: 요청을 마칠 때마다 그날 작업 일지에 한 줄을 적습니다. 내가 확인할 것은 따로 모읍니다.
  - title: 사람은 뷰어로 봅니다
    details: 이 PC 안에서만 열리는 뷰어에서 읽고, 고치고, 댓글을 답니다. Claude가 거쳐 간 문서가 그래프에 차례대로 남습니다.
---

![SiloRoot 뷰어의 연결 그래프. 문서가 shared, private, home 영역과 폴더별로 모여 있고, Claude가 읽고 고친 문서에 1부터 7까지 번호가 붙어 있다](/images/viewer-graph.png)

예시 작업 공간의 연결 그래프입니다. 문서가 폴더별로 모이고, 번호는 Claude가 이번 답에서 읽고 고친 차례입니다.
