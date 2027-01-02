// Compatibility for an unbuilt checkout only. Deliberately excluded from plugin archives.
'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {verify}=require('node:crypto');

exports.normalize=function(abs,raw,DEFAULT_DIRS) {
  const layout = raw.layout === 'wrapped' ? 'wrapped' : 'flat';
  const num = (v) => (Number.isInteger(v) ? v : null);
  return {
    root: abs,
    layout,
    docsRoot: layout === 'wrapped' ? path.join(abs, '.siloroot') : abs,
    port: Number(raw.port) || 4180,
    dirs: { ...DEFAULT_DIRS, ...(raw.dirs || {}) },
    stateDir: path.join(abs, '.siloroot', 'state'),
    // 사용 기록(lib/metrics.mjs). "metrics": false면 남기지 않는다.
    metrics: raw.metrics !== false,
    // 작업 공간 모양. 없으면 배치로 추정한다(wrapped면 2, 아니면 1)
    schema: num(raw.schema) ?? (layout === 'wrapped' ? 2 : 1),
    // 마지막으로 맞춘 플러그인 버전. 없으면 알 수 없음
    plugin: typeof raw.plugin === 'string' ? raw.plugin : null,
    // 옛 모양에 머물기로 한 목표 모양 번호(/siloroot:migrate에서 거절). 없으면 null
    hold: num(raw.hold),
    // 예전 배치에서 옮길 때 문서를 계속 바깥 git에 올리기로 했으면 true. 이때 git 제외 목록에 .siloroot/를 넣지 않는다
    tracked: raw.tracked === true,
    // 혼자 쓰기(팀에 들이기 전): shared/까지 .siloroot/ 전체를 이 PC의 git 제외 목록에 넣는다(lib/workspace-sync.mjs)
    solo: raw.solo === true,
    // 작업 공간 종류. 홈은 사람마다 하나이고 공부와 사용자 정보를 둔다. 없으면 프로젝트
    mode: raw.mode === 'home' ? 'home' : 'project',
  };
};

exports.write=function(root,{port,dirs,layout,schema,plugin,mode},fileOf) {
  const file = fileOf(root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const body = { version: 1, port };
  if (layout === 'wrapped') body.layout = 'wrapped';
  if (dirs) body.dirs = dirs;
  if (schema != null) body.schema = schema;
  if (plugin != null) body.plugin = plugin;
  if (mode != null) body.mode = mode;
  fs.writeFileSync(file, JSON.stringify(body, null, 2) + '\n');
};

exports.patch=function(root,patch,fileOf) {
  const body = JSON.parse(fs.readFileSync(fileOf(root),'utf8').replace(/^\uFEFF/,''));
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete body[k];
    else body[k] = v;
  }
  fs.writeFileSync(fileOf(root), JSON.stringify(body, null, 2) + '\n');
};

exports.project=function(cfg,dir,project,count,key,{readTrusted,signedBytes,fingerprint}) {
  let state;
  for (let i=0;i<count;i++) {
    const {record,signature} = JSON.parse(readTrusted(dir,i+'.json'));
    if (!verify(null,signedBytes(record),key,Buffer.from(signature,'base64')) ||
        record.project !== project || record.revision !== i ||
        record.previous !== (state?.head ?? null)) throw Error('승인 기록 검증 실패');
    if (!i) {
      if (record.schema !== cfg.schema || record.layout !== cfg.layout || cfg.mode !== 'project')
        throw Error('승인한 작업 공간과 다름');
      state = {rules:{...record.rules},config:record.config,updated:new Map()};
    } else {
      if (!Object.hasOwn(state.rules,record.target) || state.rules[record.target] !== record.before)
        throw Error('승인 전 기준 불일치');
      state.rules[record.target] = record.after;
      state.updated.set(record.target,record.approvedAt);
    }
    state.head = fingerprint(record);
    state.revision = i;
  }
  return state;
};

// 위임된 키는 이미 배정된 문서 지문과 담당 영역의 local 규칙만 갱신한다.
// 적용 경로, 배정, 예외, 검사와 위임 변경에는 최상위 키가 필요하다.
function reserved(p,areas) {
  return {...p,version:0,rules:p.rules.filter(r=>r.mode!=='local'||!areas.includes(r.area)),
    workspaces:p.workspaces.map(w=>({...w,documents:w.documents.map(d=>areas.includes(d.area)?{...d,hash:null}:d)}))};
}

exports.team=function(bundle,pin,{requireTeam,fields,validatePolicy,fingerprint,keyOf,bytes}) {
  return verifyLegacy(bundle,pin);

  function verifyLegacy(bundle,pin,depth=0) {
    requireTeam(depth<16,'history-depth');
    const history=new Set();
    requireTeam(fields(bundle,['releases']) && Array.isArray(bundle.releases) && bundle.releases.length,'empty-bundle');
    let policy,first,head=null,version=0;
    for (const row of bundle.releases) {
      const {body,signature} = row;
      requireTeam(fields(row,['body','signature']) && fields(body,['key','policy','previous','merge']) &&
        typeof signature==='string' && typeof body.key==='string','invalid-release');
      const key = keyOf(body.key);
      requireTeam(key.asymmetricKeyType==='ed25519' && verify(null,bytes(body),key,Buffer.from(signature,'base64')),'invalid-signature');
      const next = body.policy;
      validatePolicy(next);
      requireTeam(next.id===pin.id && next.version===++version && body.previous===head,'invalid-history');
      if (body.key!==pin.key) {
        const allowed = policy?.delegates.find(d=>d.key===body.key)?.areas;
        requireTeam(allowed && fingerprint(reserved(policy,allowed))===fingerprint(reserved(next,allowed)),'not-authorized');
      }
      if (body.merge!==undefined) {
        requireTeam(body.key===pin.key && version>1,'not-authorized');
        const side=verifyLegacy(body.merge,{...pin,version:0},depth+1);
        requireTeam(side.version<version && side.history.has(first) && !history.has(side.head),'invalid-merge');
        for(const h of side.history) history.add(h);
      }
      head=fingerprint(body);
      first??=head;
      history.add(head);
      policy=next;
    }
    requireTeam(version>=pin.version,'rollback');
    requireTeam(!pin.version || history.has(pin.head),'forked-history');
    requireTeam(policy.workspaces.some(w=>w.repo===pin.repo && w.path===''),'unknown-repository');
    return {policy,head,version,repo:pin.repo,history};
  }
};
