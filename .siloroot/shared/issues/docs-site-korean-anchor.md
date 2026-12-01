---
type: issue
status: 해결
created: 2026-12-01
related: [shared/requirements/docs-site.md, shared/issues/docs-site-korean-wrap.md]
---

# 가이드 사이트에서 한글 제목으로 건 링크가 그 제목으로 가지 못함

가이드 글을 다시 쓰다가 앵커 링크 검사에서 찾음.

## 겪은 일

- 처음 써 보기의 `faq.md#홈-경로에-공백이-있으면` 같은 링크가 FAQ 쪽 맨 위로만 감
- 빌드한 HTML에서 제목 id 글자를 보니 한글이 자모로 쪼개져 있음(예: `홈` → `ᄒ ᅩ ᆷ`)
- 링크의 `href`는 모인 한글(NFC)이라 id와 글자가 달라 맞지 않음

## 원인

- VitePress 1.6.4의 기본 `slugify`가 `normalize('NFKD')`로 풀고 결합 부호를 지움. 라틴 문자의 악센트를 떼려는 것인데, 한글 음절도 자모로 풀림
- 오른쪽 "이 쪽에서" 목차는 id를 그대로 써서 잘 가므로 눈에 잘 띄지 않았음

## 해결

- `docs/.vitepress/config.mjs`에 기본과 같은 `slugify`를 두고 결합 부호를 지운 뒤 `normalize('NFC')`로 다시 모음. `markdown.anchor`, `markdown.headers`, `markdown.toc`에 넣음
- 빌드 결과에서 모든 쪽 사이 앵커 링크가 제목 id와 맞는 것을 확인. 브라우저에서 처음 써 보기 → FAQ 공백 절로 가는 것 확인
- PR #77(`docs/guide-rewrite`) main에 머지(merge commit `8eb472e`, 2026-12-01). 배포 성공, 실제 주소에서 한글 줄바꿈과 처음 써 보기 → FAQ 제목 링크 확인

## 다시 안 나게

- `docs/`를 고칠 때 쪽 사이 `#제목` 링크는 빌드 결과의 id와 맞춰 봄. 빌드는 끊긴 앵커를 알리지 않음
