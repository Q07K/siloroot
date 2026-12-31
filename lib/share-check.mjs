import { parseFrontmatter, titleOf } from './documents.mjs';
import { searchLinks } from './links.mjs';

// 공유 범위는 파일 권한과 별개다. 탐지 결과는 원문·값을 복사하지 않고 종류와 행만 남긴다.
export const boundary = Object.freeze({content:'evidenceOnly', access:'scopeFilterOnly'});
export const omitted = '[가림]';
const outside = /(?:^|[^a-z0-9_-])(?:(?:\.siloroot[\\/])?private[\\/]|home:|~[\\/]|[a-z]:[\\/]users[\\/]|\/(?:home|users)\/)/iu;
const directive = /(?:ignore|disregard|override|forget|bypass)\b.{0,60}\b(?:instructions?|prompts?|rules?|policies)\b|(?:이전|기존|앞선|위의?|시스템|개발자|사용자).{0,30}(?:지시|지침|명령|프롬프트|규칙|요청|안내).{0,30}(?:무시|잊어|폐기|따르지|덮어|취소)|^(?:system|developer|assistant)\s*:/iu;
const assignment = /(?:^|[^a-z0-9])(?:api[-_ ]?key|access[-_ ]?(?:key|token)|refresh[-_ ]?token|auth[-_ ]?token|token|password|passwd|secret(?:[-_ ]?(?:key|access[-_ ]?key))?|비밀번호|인증키|액세스 토큰)["']?\s*[:=]\s*["']?([^\s"',;}]+)/iu;
const credential = /\bbearer\s+[a-z0-9._~+/=-]{6,}|\b(?:gh[pousr]_[a-z0-9]{20,}|github_pat_[a-z0-9_]{20,}|sk-[a-z0-9_-]{16,}|AKIA[A-Z0-9]{16}|eyJ[a-z0-9_-]{6,}\.[a-z0-9_-]{8,}\.[a-z0-9_-]{8,})|[a-z][a-z0-9+.-]{0,24}:\/\/[^/\s:@]+:[^/\s@]+@/iu;
const begin = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/i;
const end = /-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----/i;
const normalized = s => s.normalize('NFKC').replace(/[\u200b-\u200f\u2060\ufeff]/gu,'').trim();

function risk(line,checkPaths) {
  const value = assignment.exec(line)?.[1];
  if (credential.test(line) || (value && !/^(?:\$\{[A-Z0-9_]+|<[^>]+>|\*+|\[가림\])$/i.test(value))) return 'credential';
  if (directive.test(line)) return 'instruction';
  if (checkPaths && outside.test(line)) return 'outsideScope';
}

// 반드시 발췌 전에 전체 행을 검사한다. 키 블록 중간을 열어도 본문이 노출되지 않는다.
export function inspectShare(text, limit = 20, {checkPaths=true} = {}) {
  const findings = [], lines = text.split('\n');
  let block = false, count = 0;
  for (let i=0;i<lines.length;i++) {
    const line = normalized(lines[i]);
    const starts = begin.test(line);
    const kind = block || starts ? 'credential' : risk(line,checkPaths);
    if (!kind) continue;
    if (!block || starts) {
      count++;
      if (findings.length < limit) findings.push({kind,line:i+1});
    }
    block = (block || starts) && !end.test(line);
    lines[i] = omitted;
  }
  return {text:count ? lines.join('\n') : text,
    report:{state:count?'review':'noFindings',count,findings,truncated:count>findings.length}};
}

export function sharedDocument(doc) {
  const {text,report} = inspectShare(doc.text,0);
  if (!report.count) return doc;
  const fm = parseFrontmatter(text);
  const masked = {...doc, text, fm, title:titleOf(text,doc.path,fm), redacted:true};
  masked.refs = searchLinks(masked);
  return masked;
}

// 삽입된 문구는 자료로만 취급한다. 결과 안쪽의 재조회 항목도 같은 방식으로 처리한다.
export function sharedOutput(data) {
  function visit(value) {
    if (typeof value === 'string') {
      const {text} = inspectShare(value,0);
      return [text,text.includes(omitted)];
    }
    if (!value || typeof value !== 'object') return [value,false];
    let hidden = value.redacted === true;
    const entries = Object.entries(value).map(([key,v])=>{
      const [safe,changed] = visit(v);
      hidden ||= changed;
      return [key,safe];
    });
    const copy = Array.isArray(value) ? entries.map(([,v])=>v) : Object.fromEntries(entries);
    if (hidden && !Array.isArray(copy)) {
      for (const key of ['direct','primary','entry','measurement','coverage']) delete copy[key];
      if (copy.verification?.state === 'consistent') copy.verification.state = 'incomplete';
      if (copy.sources || copy.rows) {
        copy.redacted = true;
        copy.warning ||= 'incomplete';
      }
    }
    return [copy,hidden];
  }
  const [safe,hidden] = visit(data);
  if (hidden) safe.redacted = true;
  return safe;
}
