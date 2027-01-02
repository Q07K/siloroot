import fs from 'node:fs';
import path from 'node:path';
import {digest} from './documents.mjs';
import {validPath} from './rule-path.mjs';
import {comparePath} from './workspace-policy.mjs';

export function editable(rel) {
  return validPath(rel) && !rel.split('/').some(p=>['.git','.siloroot','node_modules'].includes(comparePath(p)));
}

// 작업 기록에는 경로와 지문만 남긴다. 다른 세션이 한 변경도 관측될 수 있다.
export function inventory(cfg,{maxFiles=50000,maxBytes=128*1024*1024,listings}={}) {
  const files=new Map(),pending=[''];
  let limited=false,bytes=0,dirs=0;
  while (pending.length) {
    const dir=pending.pop();
    if (++dirs>50000) {limited=true;break;}
    const folder=path.join(cfg.root,dir);
    const entries=listings?.get(folder)??fs.readdirSync(folder,{withFileTypes:true});
    if(dir && entries.some(e=>e.name==='.git')) continue;
    for (const entry of entries) {
      const rel=dir?dir+'/'+entry.name:entry.name;
      if (!editable(rel)||entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {pending.push(rel);continue;}
      if (!entry.isFile()) continue;
      if (files.size>=maxFiles) return {files:Object.fromEntries(files),limited:true};
      const name=path.join(folder,entry.name);
      try {
        const st=fs.lstatSync(name);
        if (!st.isFile()) {limited=true;continue;}
        const small=st.size<=2*1024*1024 && (bytes+=st.size)<=maxBytes;
        files.set(rel,small?digest(fs.readFileSync(name)):[st.size,st.mtimeMs,st.ctimeMs].join(':'));
        if (!small) limited=true;
      } catch {limited=true;}
    }
  }
  return {files:Object.fromEntries(files),limited};
}

export function changes(cfg,base,listings) {
  const now=inventory(cfg,{listings});
  const paths=[...new Set([...Object.keys(base.files),...Object.keys(now.files)])]
    .filter(p=>base.files[p]!==now.files[p]);
  return {paths,files:now.files,limited:base.limited||now.limited};
}
