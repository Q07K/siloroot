---
layout: home

hero:
  name: SiloRoot
  text: Claude와 하던 작업을 새 세션에서 이어갑니다
  tagline: SiloRoot는 프로젝트의 결정과 작업 내역을 마크다운으로 남기는 Claude Code 플러그인입니다. Claude는 지난 기록을 읽고, 사용자는 같은 문서를 뷰어에서 확인합니다.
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
  - title: 결정과 해결 과정을 기록합니다
    details: Claude는 무엇을 왜 정했는지 결정 기록에, 문제의 원인과 해결 방법은 이슈에 적습니다. 여러 프로젝트에서 다시 볼 공부 노트는 개인 홈에 모읍니다.
  - title: 팀 약속을 세션마다 불러옵니다
    details: API 경로를 짓는 법처럼 팀에서 정한 약속을 문서로 두면, Claude Code가 새 세션을 시작할 때 불러옵니다.
  - title: Claude가 참고한 문서를 볼 수 있습니다
    details: 내 컴퓨터에서 열리는 뷰어로 문서를 읽고 편집하거나 댓글을 달 수 있습니다. 연결 그래프에는 Claude가 문서를 읽고 고친 순서가 표시됩니다.
---

![SiloRoot 뷰어의 연결 그래프. 문서가 shared, private, home 영역과 폴더별로 모여 있고, Claude가 읽고 고친 문서에 1부터 7까지 번호가 붙어 있다](/images/viewer-graph.png)

할 일 앱을 만드는 예시 작업 공간입니다. 점 하나가 문서 하나이며, 번호는 Claude가 한 번의 답변에서 문서를 읽거나 고친 순서입니다.
