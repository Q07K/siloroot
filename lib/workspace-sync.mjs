// 작업 공간을 지금 플러그인 템플릿에 맞추는 "안전한 부분". init과 업데이트(scripts/update.mjs)가 같이 쓴다.
// - 관리 블록(START~END)을 새 템플릿으로 바꾼다. 블록 밖은 건드리지 않는다.
// - 없는 파일만 만든다. 이미 있는 안내 문서는 덮어쓰지 않고, 새 템플릿의 표 항목이 빠졌으면 알리기만 한다.
// - 감싼 배치(wrapped)면 맨 위 CLAUDE.local.md 블록, .ignore와 git 제외 목록의 빠진 줄을 더한다.
// 경로는 모두 프로젝트 맨 위 기준이고 /로 잇는다.

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readUser, importPath, userFile } from './user.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const TPL = path.join(here, '..', 'templates');
export const START = '<!-- siloroot:start -->';
export const END = '<!-- siloroot:end -->';

// 템플릿 → 문서 뿌리(docsRoot) 안 경로
export const FILES = [
  ['metadata-guide.md', 'metadata-guide.md'],
  ['writing-guide.md', 'writing-guide.md'],
  ['01-log/changelog.md', '01-log/changelog.md'],
  ['01-log/open-questions.md', '01-log/open-questions.md'],
  ['02-study/README.md', '02-study/README.md'],
  ['03-ideas/README.md', '03-ideas/README.md'],
  ['04-feedback/README.md', '04-feedback/README.md'],
  ['05-profile/profile.md', '05-profile/profile.md'],
];

// 감싼 배치에서 프로젝트 맨 위에 두는 것
export const LOCAL_BLOCK = `${START}\nSiloRoot 작업 공간 규칙(\`.siloroot/CLAUDE.md\`)을 불러온다. 이 블록은 \`/siloroot:init\`이 관리한다.\n\n@.siloroot/CLAUDE.md\n${END}`;
// .ignore: git은 .siloroot/를 무시해도 검색 도구(ripgrep)는 다시 찾게 한다. 뷰어 생성물과 감싼 폴더의 git 기록은 계속 뺀다.
export const IGNORE_HEAD = '# SiloRoot: git은 .siloroot/를 무시하지만 검색은 찾게 한다';
export const IGNORE_LINES = ['!.siloroot/', '!.siloroot/private/', '!.siloroot/*.md', '.siloroot/state/', '.siloroot/.git/'];
// git 제외 목록(.git/info/exclude): 팀의 .gitignore를 고치지 않고 이 PC의 이 저장소에서만 뺀다.
export const EXCLUDE_HEAD = '# SiloRoot (커밋하지 않는 개인 작업 공간)';
export const EXCLUDE_LINES = ['.siloroot/', '.ignore', 'CLAUDE.local.md'];
// 모양 3 프로젝트: shared/만 git에 보이게 하고 나머지는 뺀다. .siloroot/.gitignore는 만들지 않는다
export const EXCLUDE_LINES_V3 = ['.siloroot/*', '!.siloroot/shared/', '.ignore', 'CLAUDE.local.md'];
// 혼자 쓰기(cfg.solo): .siloroot/를 폴더째 빼서 shared/도 보이지 않게 한다. 위의 '!.siloroot/shared/'가 남아 있어도 폴더째 빠지면 듣지 않는다
export const EXCLUDE_LINES_SOLO = ['.siloroot/', '.ignore', 'CLAUDE.local.md'];
// 관리 블록의 git 안내 줄(templates/project/CLAUDE.block.md의 {{git-area}})
const GIT_AREA = {
  team: [
    '- `shared/`는 팀과 나눌 수 있는 영역이라 바깥 코드 저장소의 git에 보인다. 올릴지는 사용자가 커밋할 때 고른다. AI는 묻지 않고 커밋하지 않는다.',
    '- `shared/` 밖(`private/`, 이 파일, 설정)은 git에서 빠져 있다(`.git/info/exclude`). 셸에서 직접 찾을 때는 검색 경로를 `.siloroot`로 준다. 검색 도구가 개인 문서를 빼면 두 영역 폴더를 각각 지정한다.',
    '- `shared/` 문서의 `origin` 속성은 가져오기 전 원래 경로다. 그 자리에 원본이 남아 있으면 팀 파일이라 고치지 않는다. 팀에 들이며 옮겼으면 그 폴더에 안내만 있다.',
  ].join('\n'),
  solo: [
    '- 이 작업 공간은 혼자 쓰기다. 팀에 들이기 전이라 `shared/`까지 `.siloroot/` 전체가 git에서 빠져 있다(`.git/info/exclude`). `shared/` 문서도 팀원에게 보이지 않는다. AI는 묻지 않고 커밋하지 않는다.',
    '- 셸에서 직접 찾을 때는 검색 경로를 `.siloroot`로 준다. 검색 도구가 개인 문서를 빼면 두 영역 폴더를 각각 지정한다.',
    '- `shared/` 문서에 `origin` 속성이 있으면 그 경로의 원본에서 복사해 온 것이다. 원본은 팀 파일이라 고치지 않는다. 사용자가 팀에 들이자고 하면 `/siloroot:init`의 팀에 들이기를 따른다.',
  ].join('\n'),
};

// 모양 4 템플릿 → 문서 뿌리 안 경로. 프로젝트는 templates/project/, 홈은 templates/home/.
// 자리 폴더마다 README.md(넣는 것, 넣지 않는 것, 파일 이름, 상태)를 둔다
const SLOT_README_PROJECT = ['shared/requirements', 'shared/ideas', 'shared/decisions', 'shared/design', 'shared/plans', 'shared/issues',
  'shared/conventions', 'private/worklog', 'private/sources', 'private/notes', 'private/discussions', 'private/feedback'].map((d) => d + '/README.md');
const FILES_PROJECT = ['metadata-guide.md', 'shared/README.md', 'private/README.md', 'shared/roadmap.md', 'shared/architecture.md',
  'private/open-questions.md', ...SLOT_README_PROJECT].map((f) => ['project/' + f, f]);
const FILES_HOME = ['metadata-guide.md', 'profile.md', 'writing-guide.md', 'study/README.md', 'feedback/README.md', 'ideas/README.md',
  'worklog/README.md', 'open-questions.md'].map((f) => ['home/' + f, f]);
const DIRS_PROJECT = [];
const DIRS_HOME = [];
// 모양 3(머문 작업 공간). 바뀐 파일은 templates/v3/에 두고, 안 바뀐 것은 지금 템플릿을 쓴다
const FILES_PROJECT_V3 = [['v3/project/metadata-guide.md', 'metadata-guide.md'], ['v3/project/shared/README.md', 'shared/README.md'],
  ['v3/project/private/README.md', 'private/README.md'], ['v3/project/private/log/changelog.md', 'private/log/changelog.md'],
  ['v3/project/private/log/open-questions.md', 'private/log/open-questions.md']];
const FILES_HOME_V3 = [['v3/home/metadata-guide.md', 'metadata-guide.md'], ['home/profile.md', 'profile.md'], ['home/writing-guide.md', 'writing-guide.md'],
  ['home/study/README.md', 'study/README.md'], ['home/feedback/README.md', 'feedback/README.md'], ['v3/home/log/changelog.md', 'log/changelog.md'],
  ['v3/home/log/open-questions.md', 'log/open-questions.md']];
// 모양 3에서 만들어 두는 빈 폴더. 모양 3은 안내를 영역마다 README.md 하나에 모으고 폴더마다 두지 않았다
const DIRS_PROJECT_V3 = ['shared/issues', 'shared/ideas', 'shared/decisions', 'shared/conventions', 'shared/design', 'shared/roadmap',
  'private/feedback', 'private/notes', 'private/discussions', 'private/sources'];
const DIRS_HOME_V3 = ['study', 'ideas', 'feedback', 'log'];

// 이미 있으면 덮어쓰지 않지만, 새 버전의 type이나 폴더 규칙이 빠졌는지 보는 안내 파일
export const STALE_CHECK = ['metadata-guide.md', '04-feedback/README.md'];
const STALE_CHECK_V3 = ['metadata-guide.md', 'feedback/README.md'];

// 표 줄(|로 시작)의 백틱 항목 가운데 템플릿에는 있고 지금 파일에는 없는 것
export function missingTableItems(tplText, curText) {
  const items = (t) => new Set(t.split(/\r?\n/).filter((l) => l.trimStart().startsWith('|')).flatMap((l) => [...l.matchAll(/`([^`]+)`/g)].map((m) => m[1])));
  const cur = items(curText);
  return [...items(tplText)].filter((x) => !cur.has(x));
}

export function today() {
  const d = new Date(), p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

export const readTpl = (rel) => fs.readFileSync(path.join(TPL, rel), 'utf8').replace(/\r\n/g, '\n').split('{{date}}').join(today());

// CLAUDE.md 블록: 배치에 따라 경로 안내와 설정 줄이 다르다.
export function claudeBlock(layout) {
  const wrapped = layout === 'wrapped';
  return readTpl('CLAUDE.block.md')
    .split('{{layout}}').join(wrapped ? readTpl('layout-wrapped.md') : '') // 템플릿의 {{layout}} 줄은 flat이면 빈 줄로 남는다
    .split('{{config-row}}').join(wrapped
      ? '| 설정 | `config.json`, `state/` | 설정과 뷰어 생성물. 직접 고치지 않는다 |'
      : '| 설정 | `.siloroot/` | 설정(`config.json`)과 뷰어 생성물. 직접 고치지 않는다 |')
    .trimEnd();
}

const schemaOf = (cfg) => cfg.schema ?? (cfg.layout === 'wrapped' ? 2 : 1);

// 작업 공간의 CLAUDE.md 블록. 모양 1·2는 claudeBlock, 모양 3은 프로젝트용과 홈용 템플릿.
// 프로젝트 블록은 홈 위치(user.json)를 넣어 만든다. 홈이 옮겨지면 맞추기가 블록을 다시 만든다
export function blockOf(cfg) {
  if (schemaOf(cfg) < 3) return claudeBlock(cfg.layout);
  const dir = schemaOf(cfg) === 3 ? 'v3/' : '';
  if (cfg.mode === 'home') return readTpl(dir + 'home/CLAUDE.block.md').trimEnd();
  const home = readUser().home;
  const at = (f) => importPath(home + '/' + f);
  return readTpl(dir + 'project/CLAUDE.block.md')
    .split('{{home-path}}').join(home || '아직 없음')
    .split('{{profile-import}}').join(home ? '@' + at('profile.md') : '홈을 찾지 못했다. /siloroot:init을 다시 실행해 홈을 만든다.')
    .split('{{writing-guide}}').join(home ? at('writing-guide.md') : 'home:writing-guide.md')
    .split('{{git-area}}').join(cfg.solo ? GIT_AREA.solo : GIT_AREA.team)
    .trimEnd();
}

// 문서 뿌리의 CLAUDE.md가 없을 때 만드는 뼈대
export const claudeSkeleton = (block) => `---\ntype: guide\nstatus: 사용 중\ncreated: ${today()}\n---\n\n# 작업 규칙\n\n${block}\n`;

// 블록을 넣거나 바꾼 뒤의 내용. 쓰지 않는다. 파일이 없으면 state 'created'.
function nextBlock(file, block, fresh) {
  if (!fs.existsSync(file)) return { state: 'created', next: fresh(block) };
  const raw = fs.readFileSync(file, 'utf8');
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const blockEol = block.split('\n').join(eol);
  const starts = raw.split(START).length - 1, ends = raw.split(END).length - 1;
  const a = raw.indexOf(START), b = raw.indexOf(END);
  let next;
  if (starts === 0 && ends === 0) next = raw + (raw.endsWith('\n') || raw === '' ? '' : eol) + eol + blockEol + eol;
  else if (starts === 1 && ends === 1 && b > a) next = raw.slice(0, a) + blockEol + raw.slice(b + END.length);
  else return { state: 'conflict' }; // 표시가 짝이 안 맞으면 사용자가 손댄 것이라 보고 건드리지 않는다
  return next === raw ? { state: 'skipped' } : { state: 'updated', next };
}

// 쓰지 않고 판정만 한다.
export function blockState(file, block) {
  return nextBlock(file, block, (b) => b).state;
}

// 표시 블록(START~END)을 넣거나 바꾼다. 파일이 없으면 fresh(block)로 새로 만든다. 바뀐 것이 없으면 쓰지 않는다.
export function ensureBlock(file, block, fresh) {
  const { state, next } = nextBlock(file, block, fresh);
  if (state === 'created' || state === 'updated') {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, next);
  }
  return state;
}

// 목록 파일에 빠진 줄
function missingOf(file, lines) {
  const raw = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const have = new Set(raw.split(/\r?\n/).map((l) => l.trim()));
  return lines.filter((l) => !have.has(l));
}

// 한 줄에 하나인 목록 파일에 빠진 줄만 더한다. 파일이 없으면 만든다.
export function ensureLines(file, head, lines) {
  const exists = fs.existsSync(file);
  const raw = exists ? fs.readFileSync(file, 'utf8') : '';
  const have = new Set(raw.split(/\r?\n/).map((l) => l.trim()));
  const missing = lines.filter((l) => !have.has(l));
  if (!missing.length) return 'skipped';
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const add = (have.has(head) ? [] : [head]).concat(missing).join(eol) + eol;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, raw + (raw === '' || raw.endsWith('\n') ? '' : eol) + (raw === '' ? '' : eol) + add);
  return exists ? 'updated' : 'created';
}

// 한 줄에 하나인 목록 파일에서 그 줄과 똑같은 줄만 뺀다(앞뒤 공백은 견주지 않음). 다른 줄과 줄바꿈은 그대로 둔다
export function removeLines(file, lines) {
  if (!fs.existsSync(file)) return 'skipped';
  const raw = fs.readFileSync(file, 'utf8');
  const drop = new Set(lines);
  const parts = raw.split(/(\r?\n)/);
  const out = [];
  let removed = false;
  for (let i = 0; i < parts.length; i += 2) {
    if (drop.has(parts[i].trim())) { removed = true; continue; }
    out.push(parts[i], parts[i + 1] ?? '');
  }
  if (!removed) return 'skipped';
  fs.writeFileSync(file, out.join(''));
  return 'updated';
}

// 작업 공간이 git 저장소 맨 위에서 얼마나 아래인지('sub/proj/'). 맨 위면 '', git이 아니면 null
export function gitPrefix(root) {
  try {
    return execFileSync('git', ['-c', 'core.quotepath=false', 'rev-parse', '--show-prefix'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim().replace(/\\/g, '/');
  } catch {
    return null;
  }
}

// 제외 목록 줄을 작업 공간 자리에 맞춘다. git 규칙에서 가운데에 '/'가 있는 줄(.siloroot/*, !.siloroot/shared/)은
// 저장소 맨 위 기준으로 고정돼 하위 폴더 작업 공간에 걸리지 않는다. 그런 줄만 앞에 '/<앞 경로>'를 붙인다.
// 끝에만 '/'가 있거나 '/'가 없는 줄(.siloroot/, .ignore)은 어느 깊이에서나 걸려 그대로 둔다
export function excludeLines(prefix, lines) {
  if (!prefix) return lines.slice();
  const esc = prefix.replace(/[\\*?[\]]/g, '\\$&');
  return lines.map((l) => {
    const neg = l.startsWith('!');
    const body = neg ? l.slice(1) : l;
    if (!body.replace(/\/$/, '').includes('/')) return l;
    return (neg ? '!' : '') + '/' + esc + body;
  });
}

// git 저장소면 이 저장소의 제외 목록 파일 경로, 아니면 null. 워크트리와 서브모듈에서는 .git이 파일이라 git에게 묻는다.
export function gitExcludeFile(root) {
  try {
    const out = execFileSync('git', ['rev-parse', '--git-path', 'info/exclude'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim();
    return out ? path.resolve(root, out) : null;
  } catch {
    return null;
  }
}

// 맞출 대상 목록. cfg는 { schema, mode, layout, tracked }를 쓴다.
function targets(root, cfg) {
  if (schemaOf(cfg) >= 3) return targetsV3(root, cfg);
  const { layout, tracked = false } = cfg;
  const docsRoot = layout === 'wrapped' ? path.join(root, '.siloroot') : root;
  const blocks = [{ file: path.join(docsRoot, 'CLAUDE.md'), block: claudeBlock(layout), fresh: claudeSkeleton }];
  const files = FILES.concat([layout === 'wrapped' ? ['gitignore.wrapped', '.gitignore'] : ['gitignore', '.gitignore']])
    .map(([tpl, dest]) => ({ tpl, dest, file: path.join(docsRoot, dest) }));
  const lists = [];
  let noGit = false;
  if (layout === 'wrapped') {
    blocks.push({ file: path.join(root, 'CLAUDE.local.md'), block: LOCAL_BLOCK, fresh: (b) => b + '\n' });
    lists.push({ file: path.join(root, '.ignore'), head: IGNORE_HEAD, lines: IGNORE_LINES });
    const exclude = gitExcludeFile(root);
    // 문서를 계속 git에 올리기로 한 작업 공간(tracked)은 .siloroot/를 빼지 않는다
    if (exclude) lists.push({ file: exclude, head: EXCLUDE_HEAD, lines: tracked ? EXCLUDE_LINES.filter((l) => l !== '.siloroot/') : EXCLUDE_LINES });
    else noGit = true;
  }
  return { blocks, files, dirs: [], lists, noGit, stale: STALE_CHECK, warn: [] };
}

// 모양 3. 프로젝트는 감싼 배치(.siloroot/), 홈은 폴더 자체가 문서 뿌리다
function targetsV3(root, cfg) {
  const home = cfg.mode === 'home';
  const docsRoot = home ? root : path.join(root, '.siloroot');
  const blocks = [];
  const warn = [];
  const claudeFile = path.join(docsRoot, 'CLAUDE.md');
  // 프로젝트 블록은 홈 위치로 사용자 정보를 불러온다. user.json이 깨졌거나 홈을 모르면 이미 있는 블록을 그대로 둔다(불러오기 줄을 지우지 않게)
  const u = home ? null : readUser();
  if (u && (u.invalid || !u.home) && fs.existsSync(claudeFile)) {
    warn.push(u.invalid
      ? `user.json(${userFile().split(path.sep).join('/')})이 깨져서 규칙 블록(.siloroot/CLAUDE.md)을 맞추지 않았습니다. 고치거나 지운 뒤 다시 실행하세요.`
      : '홈을 찾지 못해 규칙 블록(.siloroot/CLAUDE.md)을 맞추지 않았습니다. /siloroot:init --home <홈 경로>로 홈을 다시 이으세요.');
  } else {
    blocks.push({ file: claudeFile, block: blockOf(cfg), fresh: claudeSkeleton });
  }
  const v3 = schemaOf(cfg) === 3;
  const files = (home ? (v3 ? FILES_HOME_V3 : FILES_HOME) : (v3 ? FILES_PROJECT_V3 : FILES_PROJECT)).map(([tpl, dest]) => ({ tpl, dest, file: path.join(docsRoot, dest) }));
  const dirs = (home ? (v3 ? DIRS_HOME_V3 : DIRS_HOME) : (v3 ? DIRS_PROJECT_V3 : DIRS_PROJECT)).map((d) => path.join(docsRoot, d));
  const lists = [];
  let noGit = false;
  if (!home) {
    blocks.push({ file: path.join(root, 'CLAUDE.local.md'), block: LOCAL_BLOCK, fresh: (b) => b + '\n' });
    lists.push({ file: path.join(root, '.ignore'), head: IGNORE_HEAD, lines: IGNORE_LINES });
    const exclude = gitExcludeFile(root);
    if (exclude) {
      const prefix = gitPrefix(root);
      const lines = excludeLines(prefix, cfg.solo ? EXCLUDE_LINES_SOLO : EXCLUDE_LINES_V3);
      // 하위 폴더 작업 공간: 예전에 넣은 고정 안 된 줄은 아무 데도 걸리지 않으니 고정한 줄로 바꾼다.
      // 저장소 맨 위에 다른 작업 공간이 있으면 그 줄이 그쪽 것이라 남긴다
      let drop = [];
      if (prefix && !fs.existsSync(path.join(root, ...prefix.split('/').filter(Boolean).map(() => '..'), '.siloroot', 'config.json'))) {
        const old = (cfg.solo ? [] : EXCLUDE_LINES_V3).concat(['.claude/settings.local.json']).filter((l) => !lines.includes(l));
        drop = old.filter((l) => missingOf(exclude, [l]).length === 0);
        if (drop.includes('.claude/settings.local.json')) lines.push(...excludeLines(prefix, ['.claude/settings.local.json']));
      }
      lists.push({ file: exclude, head: EXCLUDE_HEAD, lines, drop });
      // 예전 줄 '.siloroot/'가 남아 있으면 폴더째 빠져서 '!.siloroot/shared/'가 듣지 않는다(혼자 쓰기는 일부러 그렇게 한다)
      if (!cfg.solo && missingOf(exclude, ['.siloroot/']).length === 0) warn.push('git 제외 목록(' + exclude.split(path.sep).join('/') + ')에 예전 줄 `.siloroot/`가 있어 shared/가 git에 보이지 않습니다. 팀과 나누려면 그 줄을 지우세요.');
    } else noGit = true;
  }
  return { blocks, files, dirs, lists, noGit, stale: STALE_CHECK_V3, warn };
}

const relOf = (root) => (full) => path.relative(root, full).split(path.sep).join('/');

// 안내 문서에 빠진 표 항목. declined({ <file>: [items] })에 있는 것은 뺀다.
function gapsOf(root, files, declined, stale = STALE_CHECK) {
  const rel = relOf(root);
  const out = [];
  for (const { tpl, dest, file } of files) {
    if (!stale.includes(dest) || !fs.existsSync(file)) continue;
    const skip = new Set(declined[rel(file)] || []);
    const items = missingTableItems(readTpl(tpl), fs.readFileSync(file, 'utf8')).filter((x) => !skip.has(x));
    if (items.length) out.push({ file: rel(file), tpl, items });
  }
  return out;
}

// 무엇을 맞출지 알린다. 파일을 바꾸지 않는다.
export function planRefresh(rootArg, cfg, { declined = {} } = {}) {
  const root = path.resolve(rootArg);
  const rel = relOf(root);
  const t = targets(root, cfg);
  return {
    blocks: t.blocks.map((b) => ({ file: rel(b.file), state: blockState(b.file, b.block) })),
    // 빈 폴더는 끝에 '/'를 붙여 적는다
    missingFiles: t.files.filter((f) => !fs.existsSync(f.file)).map((f) => rel(f.file))
      .concat(t.dirs.filter((d) => !fs.existsSync(d)).map((d) => rel(d) + '/')),
    missingLines: t.lists.map((l) => ({ file: rel(l.file), lines: missingOf(l.file, l.lines) })).filter((l) => l.lines.length),
    guideGaps: gapsOf(root, t.files, declined, t.stale),
  };
}

// 맞춘다. 안내 문서 줄은 더하지 않고 warnings로 알린다(사람 답을 받아 스킬이 더한다).
export function applyRefresh(rootArg, cfg, { declined = {} } = {}) {
  const root = path.resolve(rootArg);
  const rel = relOf(root);
  const created = [], updated = [], skipped = [], warnings = [], notes = [];
  const record = (state, full) => ({ created, updated, skipped, conflict: skipped })[state].push(rel(full));
  const t = targets(root, cfg);

  for (const b of t.blocks) {
    const st = ensureBlock(b.file, b.block, b.fresh);
    record(st, b.file);
    if (st !== 'conflict') continue;
    if (path.basename(b.file) === 'CLAUDE.local.md') warnings.push(`CLAUDE.local.md의 SiloRoot 표시가 짝이 맞지 않아 건드리지 않았습니다. 이 파일에 \`@.siloroot/CLAUDE.md\` 줄이 없으면 Claude가 SiloRoot 규칙을 읽지 못합니다.`);
    else warnings.push(`${rel(b.file)}의 SiloRoot 표시(${START}, ${END})가 짝이 맞지 않아 건드리지 않았습니다. 두 표시를 한 번씩만 남기거나 모두 지운 뒤 다시 실행하세요.`);
  }

  const gaps = new Map(gapsOf(root, t.files, declined, t.stale).map((g) => [g.file, g]));
  for (const { tpl, file } of t.files) {
    if (fs.existsSync(file)) {
      skipped.push(rel(file));
      const g = gaps.get(rel(file));
      if (g) warnings.push(`${rel(file)}는 이미 있어서 그대로 두었는데, 새 템플릿의 표 항목 ${g.items.map((m) => '`' + m + '`').join(', ')}이(가) 없습니다. 템플릿(templates/${tpl})과 비교해 빠진 줄을 더할지 사용자에게 물어보세요.`);
      continue;
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, readTpl(tpl));
    created.push(rel(file));
  }

  for (const d of t.dirs) {
    if (fs.existsSync(d)) continue;
    fs.mkdirSync(d, { recursive: true });
    created.push(rel(d) + '/');
  }

  for (const l of t.lists) {
    const dropped = l.drop && l.drop.length ? removeLines(l.file, l.drop) : 'skipped';
    const st = ensureLines(l.file, l.head, l.lines);
    record(st === 'skipped' && dropped === 'updated' ? 'updated' : st, l.file);
  }
  warnings.push(...t.warn);
  if (t.noGit) notes.push('git 저장소가 아니어서 git 제외 목록은 쓰지 않았습니다.');
  return { created, updated, skipped, warnings, notes };
}

