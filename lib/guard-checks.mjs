// 프로젝트가 명시한 값만 검사한다. 문서와 설정에서 가져온 명령은 실행하지 않는다.
import fs from 'node:fs';
import path from 'node:path';
import { digest } from './documents.mjs';
import { validPath } from './rule-path.mjs';
import { linkTokens } from './links.mjs';

export const manifest = '.siloroot/guard.json';
export function sourcePath(target) {
  return validPath(target) && !target.split('/').some(p => ['.git','.siloroot','node_modules'].includes(p.toLowerCase()) ||
    /[. ]$|[\x00-\x1f]/.test(p));
}

// 링크나 특수 파일을 따라가지 않는다. 검사 실패 시 입력 파일의 내용은 보고하지 않는다.
export function readLocal(root, target) {
  let file = root;
  for (const part of target.split('/')) {
    file = path.join(file, part);
    const st = fs.lstatSync(file, {throwIfNoEntry:false});
    if (!st) return null;
    if (st.isSymbolicLink()) throw Error('link');
  }
  const st = fs.lstatSync(file);
  if (!st.isFile() || st.size > 2 * 1024 * 1024) throw Error('invalid file');
  return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
}

export function validCheck(c, rules) {
  if (!c || !rules.has(c.rule) || !sourcePath(c.target)) return false;
  const fields = Object.keys(c).sort().join(',');
  if (fields === 'contains,rule,target' || fields === 'excludes,rule,target') {
    const value = c.contains ?? c.excludes;
    return typeof value === 'string' && value.trim().length > 0;
  }
  return fields === 'equals,keys,rule,target' && Array.isArray(c.keys) && c.keys.length > 0 &&
    c.keys.every(k => typeof k === 'string' && k.length) &&
    (c.equals === null || ['string','boolean','number'].includes(typeof c.equals));
}

function satisfies(text, check) {
  if (text == null) return false;
  if (check.contains !== undefined) return text.includes(check.contains);
  if (check.excludes !== undefined) return !text.includes(check.excludes);
  let obj = JSON.parse(text);
  for (const k of check.keys) {
    if (obj === null || typeof obj !== 'object' || !Object.hasOwn(obj, k)) return false;
    obj = obj[k];
  }
  return obj === check.equals;
}

export function checkImplementation(cfg, rules, shared) {
  const raw = readLocal(cfg.root, manifest);
  if (shared) {
    const local=raw===null?null:JSON.parse(raw);
    if (raw!==null && (local?.version!==1 || !Array.isArray(local.checks) || !local.checks.length))
      throw Error('local guard shadows team');
    const additional=(local?.checks??[]).filter(c=>!shared.some(s=>JSON.stringify(c)===JSON.stringify(s)));
    return runChecks(cfg,rules,[...shared,...additional],shared.length ? digest(JSON.stringify(shared)) : null);
  }
  if (raw === null) return { hash:null, checks:[], violations:[] };
  const data = JSON.parse(raw);
  if (data?.version !== 1 || !Array.isArray(data.checks) || !data.checks.length) throw Error('invalid guard.json');
  return runChecks(cfg,rules,data.checks,digest(raw));
}

function runChecks(cfg,rules,items,hash) {
  if (!items.every(c => validCheck(c,rules))) throw Error('invalid guard.json');
  const files = new Map(), checks = [], violations = [];
  for (const [i,c] of items.entries()) {
    const item = {number:i+1, rule:c.rule, target:c.target};
    checks.push(item);
    try {
      if (!files.has(c.target)) files.set(c.target,readLocal(cfg.root,c.target));
      if (satisfies(files.get(c.target),c)) continue;
    } catch { /* 파일이나 JSON을 읽을 수 없어도 검사를 통과시키지 않는다. */ }
    violations.push(item);
  }
  return {hash, checks, violations};
}

// 기존 문서는 코드 경로와 표에 나온 값의 동시 출현만 관찰한다.
// 같은 값이 사라진 행은 사람이 대조할 단서이며 의미상 위반으로 단정할 수 없다.
export function tableEvidence(cfg,docs) {
  const files = new Map(), rows = [];
  const byPath = new Map(docs.map(d=>[d.path,d]));
  const tokens = new Map();
  function parts(d) {
    if (!tokens.has(d.path)) tokens.set(d.path,linkTokens(d.text));
    return tokens.get(d.path);
  }
  const seen = new Set();
  let limited = false;
  for (const d of docs) {
    const targets = new Set(parts(d).map(t=>t.raw.replace(/^\.\//,''))
      .filter(p=>sourcePath(p) && p.includes('/') && /\.\w+$/.test(p)));
    if (!targets.size) continue;
    const related = new Set([d]);
    for (const refs of d.refs) {
      const other = refs.map(p=>byPath.get(p)).find(Boolean);
      if (other?.fm.type === 'decision') related.add(other);
    }
    for (const doc of related) {
      if (!doc.text.includes('|')) continue;
      const literals = parts(doc).filter(t=>t.kind==='code' && t.raw.length >= 3 && t.raw.length <= 96 &&
        !t.raw.includes('/') && !/\s/.test(t.raw));
      if (!literals.length) continue;
      for (const target of targets) {
        const id = JSON.stringify([doc.path,target]);
        if (seen.has(id)) continue;
        seen.add(id);
        if (seen.size > 256 || literals.length > 512) { limited = true; continue; }
        if (!files.has(target)) {
          try { files.set(target,readLocal(cfg.root,target)?.toLowerCase()); }
          catch { files.set(target,null); limited = true; }
        }
        const source = files.get(target);
        if (!source || source.includes('\0')) continue;
        const matches = new Map();
        const lines = doc.text.split('\n');
        let n = 0, offset = 0;
        for (const {start,raw} of literals) {
          while (n < lines.length && offset + lines[n].length < start) offset += lines[n++].length+1;
          if (!lines[n]?.trimStart().startsWith('|') || !source.includes(raw.toLowerCase())) continue;
          if (!matches.has(n+1)) matches.set(n+1,[]);
          matches.get(n+1).push(start);
        }
        for (const [line,positions] of matches) rows.push({rule:doc.path,target,line,positions});
      }
    }
  }
  return {rows,limited};
}
