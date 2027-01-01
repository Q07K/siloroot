// 프로젝트의 .siloroot/config.json을 읽고 쓴다. 모든 SiloRoot 스크립트가 이 파일로 폴더 이름과 포트를 정한다.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { execute, nativeAvailable,sourceOnly } from './native.mjs';
export { pluginVersion } from './native.mjs';

// 작업 공간 모양 번호. 폴더 배치, 문서 위치, 속성 규칙처럼 옮겨야 하는 변화가 있을 때만 오른다(lib/migrations/).
// 1: 예전 배치(flat), 2: .siloroot/ 안에 감싼 배치(wrapped),
// 3: 프로젝트는 shared/와 private/로 나누고 공부와 사용자 정보는 홈(mode: home)에 둔다(lib/layout.mjs)
// 모양 2에서 3으로는 마이그레이션 002(lib/migrations/002-project-areas.mjs)가 옮긴다. 모양 2에 머문 작업 공간도 계속 돈다.
export const SCHEMA = 4;
// 계속 읽고 관리 블록을 맞춰 주는 모양. 여기서 빼는 것(호환을 끊는 것)은 메이저 버전에서만 한다.
export const SUPPORTED_SCHEMAS = Object.freeze([1, 2, 3, 4]);

export const DEFAULT_DIRS = Object.freeze({ log: '01-log', study: '02-study', ideas: '03-ideas', feedback: '04-feedback', profile: '05-profile' });

const fileOf = (root) => path.join(path.resolve(root), '.siloroot', 'config.json');
// 설정 내용이 바뀌면 같은 크기·시각이어도 다시 판정한다. 호출자가 바꾼 객체는 재사용하지 않는다.
const cache = new Map();


// 문서를 두는 배치는 두 가지다.
// - wrapped: SiloRoot 문서를 모두 프로젝트의 .siloroot/ 안에 둔다. 새로 초기화하는 폴더의 기본값.
// - flat: 문서를 프로젝트 맨 위에 바로 둔다. layout 값이 없는 예전 설정은 이것으로 읽는다.
// root는 늘 프로젝트 폴더이고, 문서가 있는 곳은 docsRoot다. 문서 안의 경로(related, 백틱 경로)는 docsRoot 기준이다.
export const LAYOUTS = Object.freeze(['wrapped', 'flat']);

// 설정이 없으면 null. SiloRoot 폴더가 아니라는 뜻이다.
export function loadConfig(root) {
  const abs = path.resolve(root);
  let raw, text;
  try {
    const file=fileOf(abs);
    if (!fs.lstatSync(path.dirname(file)).isDirectory() || !fs.lstatSync(file).isFile()) return null;
    text=fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'');
    const hit=cache.get(abs);
    if(hit?.text===text) return structuredClone(hit.cfg);
    raw=JSON.parse(text);
    if(!raw || typeof raw!=='object' || Array.isArray(raw)) return null;
  } catch { return null; }
  if(nativeAvailable()){
    const cfg=execute('workspace',{action:'normalize',root:abs,data:raw});
    if(cache.size>=64) cache.delete(cache.keys().next().value);
    cache.set(abs,{text,cfg});
    return structuredClone(cfg);
  }
  return sourceOnly().normalize(abs,raw,DEFAULT_DIRS);
}

export function writeConfig(root, { port, dirs, layout, schema, plugin, mode } = {}) {
  if(nativeAvailable()){
    execute('workspace',{action:'write',root:path.resolve(root),data:{port,dirs,layout,schema,plugin,mode}});
    return;
  }
  return sourceOnly().write(root,{port,dirs,layout,schema,plugin,mode},fileOf);
}

// 설정 파일의 원래 JSON에 patch를 얕게 합쳐 쓴다. 값이 null인 칸은 지우고, 모르는 칸은 남긴다.
export function updateConfig(root, patch) {
  if(nativeAvailable()){
    execute('workspace',{action:'patch',root:path.resolve(root),data:patch});
    return;
  }
  return sourceOnly().patch(root,patch,fileOf);
}

function canListen(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.listen(port, '127.0.0.1', () => srv.close(() => resolve(true)));
  });
}

// avoid: 지금 꺼져 있어도 다른 작업 공간이 쓰는 포트(lib/user.mjs의 usedPorts)
export async function findFreePort(start = 4180, end = 4299, { avoid = new Set() } = {}) {
  for (let p = start; p <= end; p++) if (!avoid.has(p) && (await canListen(p))) return p;
  throw new Error(`${start}~${end} 사이에 빈 포트가 없습니다`);
}
