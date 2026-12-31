# 처음 써 보기

프로젝트 폴더에서 `node --version`으로 Node.js를 확인하세요. 기존 사용자는 [업데이트](../reference/update.md)로 이동하세요.

## 1. 플러그인 설치하기

사용하는 도구의 명령만 실행하세요.

**Codex**

```sh
codex plugin marketplace add Q07K/siloroot
codex plugin add siloroot@siloroot
```

설정의 **Hooks** 또는 CLI의 `/hooks`에서 [훅을 검토하고 신뢰하세요](../reference/codex.md).

**Claude Code**

```sh
claude plugin marketplace add Q07K/siloroot
claude plugin install siloroot@siloroot --scope project
```

## 2. 작업 공간 만들기

새 세션에서 `/siloroot:init`을 실행하고 만들 파일을 확인하세요. 공유 문서가 있는 저장소도 기기마다 초기화합니다.

### 혼자 쓸지, 팀과 나눌지

프로젝트가 git 저장소이면 먼저 이것을 묻습니다.

- **팀과 나누기**를 고르면 `.siloroot/shared/`의 새 문서가 `git status`에 표시됩니다. 팀에 공유할 문서는 직접 골라 커밋합니다.
- **혼자 쓰기**를 고르면 이 PC의 Git 제외 목록에 `.siloroot/` 전체를 넣습니다. 먼저 써 본 뒤 공유하고 싶다면 [팀에 들이기](../reference/workspace.md#팀에-들이기)를 보세요.

### 홈을 어디에 둘지

홈을 처음 만들 때 위치를 정합니다. 홈은 여러 프로젝트에서 함께 쓰는 개인 폴더입니다. 공부 노트와 승인한 작업 선호가 여기에 모입니다. 기본 위치는 `<사용자 폴더>/siloroot-home`입니다.

홈 위치를 직접 정한다면 [경로에 공백이 있을 때의 기준](./faq.md#홈-경로에-공백이-있으면-어떻게-되나요)을 확인하세요.

같은 질문에서 홈 쓰기 허락도 묻습니다. 홈은 프로젝트 밖에 있어서, Claude Code가 홈에 쓸 때마다 허락을 물을 수 있습니다. "더함"을 고르면 이 프로젝트의 개인 설정(`.claude/settings.local.json`)에 홈 폴더를 넣어 그 질문을 줄입니다.

### 기존 문서를 가져올지

프로젝트에 마크다운 문서가 이미 있으면, Claude가 문서마다 어느 자리에 맞을지 추정해 표로 보이고 복사해 올지 묻습니다. 복사이므로 원본은 그대로 남습니다. 자세한 것은 [만들어지는 폴더](../reference/workspace.md#기존-문서-가져오기)에 있습니다.

## 3. 팀 기준 확인하기

새 세션에서 [팀 설정](./team.md)을 열고 `/siloroot:team`으로 내 기기의 상태를 확인하세요. 팀 관리자가 이미 있다면 받은 정책을 검토하세요. 혼자 쓸 때는 이 단계를 건너뛰세요.

## 4. 첫 변경 준비하기

> 이 파일을 바꾸기 전에 /siloroot:context로 적용 규칙을 확인하고, /siloroot:search로 마지막 결정과 근거를 찾아 줘.

실제 파일 경로를 함께 알려 주세요. 결과에 충돌이 있으면 먼저 팀과 기준을 확인하세요. [하루 써 보기](./a-day.md)에서 결정과 작업 기록을 남기는 예를 볼 수 있습니다.
