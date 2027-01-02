import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {nativeAvailable} from '../lib/native.mjs';

test('업무 뷰의 공유 근거와 개인 사건은 분리되며 외부 요청과 경로 변경을 거부한다',
    {skip:!nativeAvailable(),timeout:30000},async t=>{
  const child=spawn(process.execPath,['scripts/preview-demo.mjs'],{windowsHide:true});
  t.after(()=>child.kill());
  let log='',err='';
  child.stderr.on('data',buf=>err+=buf);
  const url=await new Promise((resolve,reject)=>{
    child.once('error',reject);
    child.once('exit',()=>reject(Error(err)));
    child.stdout.setEncoding('utf8').on('data',buf=>{
      log+=buf;
      const match=log.match(/뷰어: (http:\/\/127\.0\.0\.1:\d+)/);
      if(match) resolve(match[1]);
    });
  });
  const target='src/orders.rs';
  const post=(options={},origin=url)=>fetch(url+'/api/work',{method:'POST',
    headers:{origin,'content-type':'application/json'},body:JSON.stringify({target,...options})});
  assert.equal((await post({},'https://example.org')).status,403);
  assert.equal((await post({target:'../outside.rs'})).status,400);
  assert.equal((await post({'from-project':'other'})).status,400);
  const report=await (await post()).json();
  assert.equal(report.engine,'rust',JSON.stringify(report).slice(0,180));
  assert.equal(report.localObservation,undefined);
  assert.equal(report.localMemory,undefined);
  assert.ok(report.required.some(rule=>rule.path.endsWith('errors.md')));
  assert.deepEqual(report.blockers,[]);
  assert.ok(!JSON.stringify(report).includes('refund-test'));
  assert.match(JSON.stringify([...report.candidates,...report.appliedEvidence]),/환불 처리 책임/);
  assert.ok(report.trace.paths.some(t=>t.path.endsWith('orders.md')));
  const local=await (await post({memory:true})).json();
  assert.equal(local.localMemory.recent[0].event.claim,'refund-test');
});
