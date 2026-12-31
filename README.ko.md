# SiloRoot

[English](README.md) · **한국어** · [시작하기](https://q07k.github.io/siloroot/guide/getting-started) · [팀 설정](https://q07k.github.io/siloroot/guide/team) · [v0.8.26](https://q07k.github.io/siloroot/reference/releases)

**팀이 정한 기준으로 AI와 개발하세요.** Codex와 Claude Code가 같은 프로젝트에서 팀 공통 규칙과 작업별 결정을 확인합니다. 결정의 이유와 근거는 마크다운으로 남습니다.

> “결제 API를 바꾸기 전에 이 경로에 적용되는 규칙과 마지막 결정의 근거를 보여 줘.”

| 하고 싶은 일 | 사용할 스킬 |
| --- | --- |
| 팀 기준을 만들거나 받은 변경 검토 | `/siloroot:team` |
| 편집할 파일에 적용되는 규칙 확인 | `/siloroot:context` |
| 결정 상태와 근거가 있는 원문 찾기 | `/siloroot:search` |

## 설치

프로젝트 폴더에서 Node.js가 실행되는지 확인하고, 사용하는 도구에 맞춰 설치하세요.

**Codex**

```sh
codex plugin marketplace add Q07K/siloroot
codex plugin add siloroot@siloroot
```

설정의 **Hooks** 또는 CLI의 `/hooks`에서 [훅을 검토하고 신뢰하세요](https://q07k.github.io/siloroot/reference/codex).

**Claude Code**

```sh
claude plugin marketplace add Q07K/siloroot
claude plugin install siloroot@siloroot --scope project
```

## 첫 작업

1. 새 세션에서 `/siloroot:init`을 실행하세요. 기존 사용자는 [플러그인을 업데이트](https://q07k.github.io/siloroot/reference/update)한 뒤 `/siloroot:update`로 작업 공간을 맞추세요.
2. 팀과 함께 쓴다면 `/siloroot:team`에서 팀을 만들거나 받은 기준을 검토하세요. 서명과 승인은 사용자가 별도 터미널에서 합니다.
3. 새 세션에서 수정할 파일을 지정하고 `/siloroot:context`로 적용 규칙을 확인하세요.

Git은 이미 받은 변경만 확인합니다. 공유 폴더 연결과 기기별 상태 비교는 [팀 설정](https://q07k.github.io/siloroot/guide/team)을 참고하세요.

![문서 간 연결과 AI가 읽고 수정한 순서를 보여 주는 SiloRoot 뷰어](docs/public/images/viewer-graph.png)

[뷰어](https://q07k.github.io/siloroot/reference/viewer) · [문서 관리](https://q07k.github.io/siloroot/guide/doc-places) · [버전 노트](https://q07k.github.io/siloroot/reference/releases) · [FAQ](https://q07k.github.io/siloroot/guide/faq)

<details>
<summary>개발 및 라이선스</summary>

로컬 테스트는 `npm test`, 플러그인 검사는 `claude plugin validate .`로 실행합니다. 가이드는 `docs/`에서 `npm ci` 후 `npm run dev`로 확인하세요. 한국어와 영어 문서를 함께 수정합니다.

개인 정보 검사는 로컬 파일 `test/banned-words.local.txt`가 없으면 금지어를 검사하지 않습니다.

MIT · [Pretendard 1.3.9](viewer/fonts/LICENSE-Pretendard.txt) © Kil Hyung-jin, SIL Open Font License 1.1

</details>
