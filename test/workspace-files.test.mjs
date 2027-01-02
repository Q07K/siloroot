// 임시 폴더의 로컬 파일만 사용한다. 모델이나 사용자 작업 공간을 호출하지 않는다.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {makeProject} from './fixtures.mjs';
import path from 'node:path';
import {digest} from '../lib/documents.mjs';
import {writeConfig,loadConfig} from '../lib/config.mjs';
import {guard} from '../lib/decision-guard.mjs';
import {family} from '../lib/workspace-policy.mjs';
import {inventory,changes} from '../lib/workspace-files.mjs';

function fixture(t) {
  const root=makeProject();
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const write=(p,body)=>{
    const file=path.join(root,p);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,body);
  };
  return {cfg:{root},root,write};
}

test('목록과 바이트 한도에서 지문의 순서와 종류가 기존 기준 파일과 호환된다',t=>{
  const {cfg,root,write}=fixture(t);
  for(let i=0;i<275;i++) write(String(i).padStart(3,'0')+'.txt','AB');
  const names=fs.readdirSync(root,{withFileTypes:true}).map(e=>e.name);
  const entries=names.map((name,i)=>{
    const st=fs.lstatSync(path.join(root,name));
    return [name,i<257?digest(Buffer.from('AB')):[st.size,st.mtimeMs,st.ctimeMs].join(':')];
  });
  const res=inventory(cfg,{maxBytes:514});
  assert.equal(res.limited,true);
  assert.deepEqual(Object.entries(res.files),entries);
  const partial=inventory(cfg,{maxFiles:258,maxBytes:514});
  assert.equal(partial.limited,true);
  assert.deepEqual(Object.entries(partial.files),entries.slice(0,258));
  const exact=inventory(cfg,{maxFiles:275});
  assert.equal(exact.limited,false);
  assert.equal(Object.keys(exact.files).length,275);
});

test('빌드 폴더·점 폴더도 검사하고 새 훅에서는 변경·생성·삭제를 다시 관측한다',t=>{
  const {root,cfg,write}=fixture(t);
  write('engine/target/cache/x','ab');
  write('.config/rules','ab');
  write('gone','ab');
  for(const p of ['.git/a','.siloroot/private/a','node_modules/a','sub/.git/head','sub/other']) write(p,'ignored');
  const base=inventory(cfg);
  assert.equal(base.limited,false);
  assert.deepEqual(Object.keys(base.files).sort(),['.config/rules','engine/target/cache/x','gone']);
  assert.deepEqual(changes(cfg,base).paths,[]);
  write('engine/target/cache/x','ac');
  write('.config/rules','ac');
  fs.unlinkSync(path.join(root,'gone'));
  write('new','ab');
  const delta=changes(cfg,base);
  assert.deepEqual(delta.paths.sort(),['.config/rules','engine/target/cache/x','gone','new']);
  assert.equal(delta.files.new,digest(Buffer.from('ab')));
  assert.equal(changes(cfg,{...base,limited:true}).limited,true);
});

test('파일 하나를 읽을 수 없어도 누락을 알리고 나머지는 비교한다',t=>{
  const {cfg,write}=fixture(t);
  for (const name of ['a','b','c']) write(name,'original');
  const base=inventory(cfg);
  write('c','changed');
  const read=fs.readFileSync;
  t.mock.method(fs,'readFileSync',(file,...args)=>{
    if (path.basename(file)==='b') throw Error('read failure');
    return read(file,...args);
  });
  const delta=changes(cfg,base);
  assert.equal(delta.limited,true);
  assert.equal(Object.hasOwn(delta.files,'b'),false);
  assert.deepEqual(delta.paths.sort(),['b','c']);
});

test('작업 공간과 지문 검사는 한 훅 안에서만 같은 목록을 읽고 다음 훅에서 다시 탐색한다',async t=>{
  const {root,write}=fixture(t);
  writeConfig(root,{schema:4,layout:'wrapped',mode:'project'});
  write('app/build/output/x','one');
  write('.config/a','two');
  const cfg=loadConfig(root);
  const listings=new Map();
  family(cfg,undefined,{enforce:true,listings});
  assert.deepEqual(inventory(cfg,{listings}),inventory(cfg));
  const dir=path.join(root,'app','build','output');
  const read=fs.readdirSync;
  let count=0;
  t.mock.method(fs,'readdirSync',(name,...args)=>{
    if (name===dir) count++;
    return read(name,...args);
  });
  const input={cwd:root,session_id:'temp-inventory'};
  const before=await guard({...input,hook_event_name:'PreToolUse',tool_name:'mcp__example__change',tool_input:{}});
  assert.notEqual(before?.hookSpecificOutput?.permissionDecision,'deny');
  assert.equal(count,1);
  write('app/build/output/new','new file');
  const listed=fs.lstatSync;
  let newFile=false;
  t.mock.method(fs,'lstatSync',(name,...args)=>{
    if (name===path.join(dir,'new')) newFile=true;
    return listed(name,...args);
  });
  await guard({...input,hook_event_name:'Stop'});
  assert.equal(count,2);
  assert.equal(newFile,true);
});
