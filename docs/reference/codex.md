# Codex에서 쓰기

`/siloroot:init`으로 만든 작업 공간을 Codex에서 열면 같은 규칙과 문서를 사용할 수 있습니다. 플러그인을 설치하고 훅을 신뢰하면 Codex가 읽거나 고친 문서를 뷰어의 "흔적"에서 확인할 수 있습니다.

## 설치

```powershell
codex plugin marketplace add Q07K/siloroot
codex plugin add siloroot@siloroot
```

작업 중인 저장소 사본을 시험할 때는 첫 줄의 `Q07K/siloroot` 대신 그 폴더의 절대 경로를 넣습니다.

## 훅 신뢰하기

Codex는 플러그인의 훅을 사람이 검토하고 신뢰해야 실행합니다. SiloRoot 규칙을 넣는 일도 훅이 하므로 이 단계가 필요합니다.

- Codex 데스크톱: **설정 → Hooks**
- Codex CLI: `/hooks`

자세한 것은 [Codex 훅 문서](https://developers.openai.com/codex/hooks#review-and-trust-hooks)를 보세요.

신뢰한 뒤 작업 공간에서 새 세션을 열고, SiloRoot 뷰어의 **연결 → 흔적**을 보면 Codex가 거쳐 간 문서가 보입니다.

## 규칙이 들어가는 길

Claude Code는 `CLAUDE.local.md`로 SiloRoot 규칙을 불러오지만, Codex는 이 파일을 읽지 않습니다. 그래서 두 길로 규칙을 넣습니다.

1. **세션 시작 훅**: 규칙 본문(`.siloroot/CLAUDE.md`, 홈은 `CLAUDE.md`)과, 그 안의 `@` 줄이 가리키는 사용자 정보를 Codex에 넣습니다. 이 훅은 출력 한도(`additionalContextLimit`)를 12,000토큰으로 올려 둡니다. 훅을 신뢰해야 돕니다.
2. **Codex 전역 지침**: `/siloroot:init`과 `/siloroot:update`가 Codex 전역 지침 파일에 SiloRoot 블록을 넣습니다. "SiloRoot 폴더에서는 규칙 파일을 먼저 읽고, '문서로 써 줘'는 마크다운 문서로 만든다"는 짧은 안내입니다. 훅을 신뢰하지 않았을 때를 위한 안전망입니다.

전역 지침 파일은 `~/.codex/AGENTS.md`입니다. `CODEX_HOME`이 있으면 그 폴더를 따르고, `AGENTS.override.md`가 있으면 그 파일에 넣습니다. 블록 밖은 건드리지 않고, Codex 폴더가 없으면 만들지 않습니다.

## 컨벤션

모양 3 이상 프로젝트에서는 Codex 세션도 시작할 때 Claude Code와 같은 방식으로 프로젝트 컨벤션을 받습니다([뷰어](./viewer.md#컨벤션-넣기)).

다만 Codex는 훅 출력을 약 2,500토큰으로 제한합니다. 그래서 컨벤션이 3,000자를 넘으면 본문 대신 컨벤션 문서 목록을 넣습니다.

## 뷰어와 흔적

기록을 찾을 때 `/siloroot:search`를 지정하면 검색 도구를 명확하게 선택할 수 있습니다. 업데이트 후 새 세션에서 `/siloroot:update`로 작업 공간의 규칙도 맞추세요. 실행 권한 요청이 오면 플러그인 경로와 검색 인자를 확인하세요. 다른 읽기 도구를 쓰면 행 번호가 남지 않을 수 있습니다.

뷰어가 꺼져 있으면 직접 켭니다.

```powershell
node "<SiloRoot 플러그인 폴더>/viewer/serve.mjs" "<작업 공간 폴더>"
```

Codex의 셸 읽기와 `apply_patch` 편집이 흔적으로 남습니다. 흔적은 그 Codex 세션에서 새 메시지를 보내면 비워집니다.
