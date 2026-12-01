# 업데이트

[English](update.md) | **한국어** · [README로 돌아가기](../README.ko.md)

평소 업데이트는 `/siloroot:update` 하나다. 마켓플레이스에서 더 새 SiloRoot가 있는지 보고, 이 프로젝트의 플러그인을 올릴지 묻고, 작업 공간과 홈의 관리 블록과 안내 문서를 맞추고, 옛 버전으로 떠 있는 뷰어 서버를 새 버전으로 바꾸고(열린 뷰어 탭은 스스로 새로 읽는다), `CHANGELOG.md`에서 바뀐 것을 보인다. 새 스킬과 훅은 다음 세션부터 적용된다. 작업 공간 모양이 바뀌는 버전이면 `/siloroot:migrate`가 옮긴다. 부 버전(0.x.0)은 모양이 바뀔 때만 오르고, 나머지는 모두 패치(0.x.y)로 나온다.

SiloRoot 마켓플레이스는 직접 추가한 마켓플레이스라 Claude Code의 자동 업데이트가 기본으로 꺼져 있다. 꺼져 있으면 Claude Code가 마켓플레이스를 새로 받지 않아 새 버전을 모른다. 사용자 설정(`~/.claude/settings.json`)에 아래 항목을 두면 켜진다. `/siloroot:update`도 꺼져 있으면 알리고, 허락하면 더한다.

```json
{
  "extraKnownMarketplaces": {
    "siloroot": { "source": { "source": "github", "repo": "Q07K/siloroot" }, "autoUpdate": true }
  }
}
```

`claude` 명령이 없는 셸(데스크톱 앱만 깐 PC)에서는 `/siloroot:update`가 플러그인을 올리지 못한다. 설치 버전과 받아 둔 목록의 버전만 보이고 작업 공간을 맞춘다. 올리려면 `claude` 명령이 있는 터미널에서 `claude plugin marketplace update siloroot`와 `claude plugin update siloroot@siloroot --scope <범위>`를 돌리거나, 위처럼 자동 업데이트를 켠다.

세션을 시작할 때 모양이 뒤처졌으면(`/siloroot:migrate`) 또는 맞출 것이 있으면(`/siloroot:update`) 훅이 한 번 알린다. 버전 번호만 다르고 맞출 것이 없으면 알리지 않고 새 번호만 적는다. 작업 공간이 뒤처졌으면 세션을 시작할 때 훅이 한 번 알린다. 메시지마다 붙지는 않는다.

- 작업 공간은 `.siloroot/config.json`에 자기 모양 번호(`schema`)와 마지막으로 맞춘 플러그인 버전(`plugin`)을 적어 둔다.
- 모양이 바뀐 버전이면 `/siloroot:migrate`가 마이그레이션으로 옮긴다. 한 번에 한 칸씩 오르고, 한 칸을 올린 뒤 다음 칸을 다시 미리 보여 준다. 마이그레이션은 셋이다.
  - 모양 1(문서가 프로젝트 맨 위에 있는 예전 방식)에서 2(`.siloroot/` 안에 감싼 방식)로.
  - 모양 2에서 3으로(0.7.0). 프로젝트 문서를 `shared/`와 `private/`로 나누고, 공부 노트, 사용자 정보, 글쓰기 규칙, 규칙과 사용자 정보 후보는 홈으로 옮긴다. 홈이 없으면 고른 자리에 만든다. 문서마다 갈 곳을 보여 주고 목록을 한 번 승인받는다. 아이디어는 규칙으로 가를 수 없어 기본값이 `shared/ideas/`다. 개인 아이디어는 `home:ideas/`로 바꾸면 그 결정 문서와 그림도 따라간다. 옮긴 문서 안의 경로는 새 자리로 고친다(작업 공간 사이는 `home:…`, `<이름>:…`). 홈에 `profile.md`, `writing-guide.md`, `study/README.md`가 이미 있으면 덮어쓰지 않고 표 줄을 합친다. 홈에 같은 이름의 공부 노트가 있으면 묻는다. 커밋은 하지 않는다. `shared/`에서 무엇을 올릴지는 사용자가 고른다. 그다음 같은 스크립트로 홈도 맞춘다.
  - 모양 3에서 4로(0.8.0). 작업 기록(`changelog.md`)을 날짜 제목마다 `private/worklog/YYYY-MM-DD.md`로 나누고, 확인할 것은 `private/open-questions.md`로 옮긴다. 예전 `shared/roadmap/`의 문서는 기능마다의 구현 계획이라 `shared/plans/`로 옮기고, 로드맵 한 장(`shared/roadmap.md`)과 시스템 개요(`shared/architecture.md`), 자리마다 README를 새로 만든다. 아이디어 폴더 안의 결정, 설계, 계획 문서는 제자리로 옮기는데 그 목록을 한 번 승인받는다. 이슈 상태 `원인 찾음`은 `열림`으로, `안 함`은 `안 고침`으로 바꾼다. 옮긴 문서를 가리키던 경로는 홈과 등록된 프로젝트 문서까지 고친다. 홈은 `log/`를 `worklog/`와 `open-questions.md`로 바꾼다.
- 모양 3 이상 프로젝트의 세션 시작 알림은 홈이 뒤처졌을 때도 알린다.
- 바뀌는 것을 먼저 보여 주고, 사람이 고를 것(팀 `CLAUDE.md`의 블록 밖 내용, 맨 위 `.gitignore`, git에 커밋된 문서 등)은 하나씩 묻는다. 답 없이 기본값을 고르지 않는다.
- 옮기지 않고 지금 모양에 머물 수 있다. 그러면 관리 블록 맞추기만 받고, 그 모양 알림은 다시 나오지 않는다(`config.json`의 `hold`).
- 바꾸기 전에 `.siloroot/state/backups/`에 백업한다. "되돌려 줘"라고 하면 최신 백업부터 되돌린다(`/siloroot:migrate`. `/siloroot:update`의 맞추기도 여기서 되돌린다). 업데이트 뒤 고친 파일이 있으면 멈추고 묻는다. 모양을 바꾼 백업은 저절로 지우지 않고, 맞추기만 한 백업은 최근 5개만 남긴다.
