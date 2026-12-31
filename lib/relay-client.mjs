import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import {createHmac} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {fingerprint,readTrusted} from './decision-approval.mjs';
import {pinFile,teamPin,localTeam,requireTeam as ensure} from './team-trust.mjs';
import {moduleImpact,relative} from './workspace-policy.mjs';
import {spaceFor,registration,randomId,announcement,checkEvent,isId} from './relay-protocol.mjs';

function address(value){
  const url=new URL(value);
  ensure(!url.username&&!url.password&&!url.search&&!url.hash&&url.pathname==='/'&&
    (url.protocol==='https:'||(url.protocol==='http:'&&['127.0.0.1','[::1]'].includes(url.hostname))),'https-required');
  return url.origin;
}
function save(file,value){
  const tmp=file+'.'+randomId();
  fs.writeFileSync(tmp,JSON.stringify(value),{flag:'wx',mode:0o600});
  try{fs.renameSync(tmp,file);}finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp);}
}
const read=file=>JSON.parse(readTrusted(path.dirname(file),path.basename(file)));
const settings=cfg=>pinFile(cfg.root)+'.relay';
const tag=(conn,parts)=>createHmac('sha256',Buffer.from(conn.secret,'hex')).update(JSON.stringify(parts)).digest('hex');

function peers(c){
  if(c.cluster===undefined){ensure(c.urls===undefined,'invalid-cluster');return [c.url];}
  ensure(isId(c.cluster)&&Array.isArray(c.urls)&&c.urls.length>0&&c.urls.length<=16&&
    c.urls.includes(c.url)&&c.urls.every(u=>address(u)===u)&&new Set(c.urls).size===c.urls.length,'invalid-cluster');
  return [c.url,...c.urls.filter(u=>u!==c.url)];
}
const destination=c=>fingerprint([c.cluster??c.url,c.space]);
const channels=new WeakMap();
// In ordinary hook processes the outbox lives next to the device pin. Raw
// protocol clients keep the same reconciliation queue for their process.
const journals=new WeakMap(),outbox=new Map();
const owner=c=>fingerprint([destination(c),c.token]);
function remember(c,record){
  const key=owner(c),dir=journals.get(c);
  if(dir){
    fs.mkdirSync(dir,{recursive:true,mode:0o700});
    ensure(fs.lstatSync(dir).isDirectory(),'invalid-outbox');
    save(path.join(dir,record.ticket),record);
  }else{
    if(!outbox.has(key))outbox.set(key,new Map());
    const entries=outbox.get(key);
    ensure(entries.has(record.ticket)||entries.size<2048,'outbox-limit');
    entries.set(record.ticket,record);
  }
}
function forget(c,ticket){
  const key=owner(c),dir=journals.get(c);
  if(dir){
    try{fs.unlinkSync(path.join(dir,ticket));}catch(e){if(e.code!=='ENOENT')throw e;}
  }else{
    outbox.get(key)?.delete(ticket);
    if(!outbox.get(key)?.size)outbox.delete(key);
  }
}
function pending(c){
  const dir=journals.get(c);
  if(!dir)return [...(outbox.get(owner(c))?.values()??[])];
  if(!fs.existsSync(dir))return [];
  ensure(fs.lstatSync(dir).isDirectory(),'invalid-outbox');
  const entries=[];
  for(const ticket of fs.readdirSync(dir).filter(isId)){
    try{
      const r=read(path.join(dir,ticket));
      ensure(r.ticket===ticket&&isId(r.session)&&Number.isFinite(r.after),'invalid-outbox');
      entries.push(r);
    }catch(e){if(fs.existsSync(path.join(dir,ticket)))throw e;}
  }
  return entries;
}
export async function reconcile(c,timeout=600){
  const deadline=performance.now()+timeout;
  let cleared=0;
  for(const r of pending(c)){
    if(r.after>Date.now())continue;
    if(performance.now()>=deadline)break;
    try{
      if(Date.now()-r.after<910000)await exchange(c,'cancel',{session:r.session,targets:[],ticket:r.ticket},deadline);
      forget(c,r.ticket);cleared++;
    }catch{break;}
  }
  return {cleared,remaining:pending(c).length};
}
// One authenticated socket per device. Callers still verify every policy receipt.
export function bindRelaySocket(c,socket){
  const pending=new Map();
  const channel={socket,pending,url:c.url,space:c.space,token:c.token};
  channels.set(c,channel);
  socket.addEventListener('message',e=>{
    let data;
    try{data=JSON.parse(e.data);}catch{return;}
    const job=pending.get(data?.rpc);
    if(!job)return;
    pending.delete(data.rpc);clearTimeout(job.timer);
    try{
      ensure(data.reply,/^[a-z-]{1,40}$/.test(data.error)?data.error:'relay-error');
      ensure(data.reply.device===fingerprint(c.token)&&Number.isSafeInteger(data.reply.seq)&&data.reply.seq>=0,'invalid-receipt');
      if(performance.now()>job.deadline)throw new DOMException('deadline','TimeoutError');
      job.resolve(data.reply);
    }catch(err){job.reject(err);}
  });
  socket.addEventListener('close',()=>{
    if(channels.get(c)===channel)channels.delete(c);
    for(const job of pending.values()){clearTimeout(job.timer);job.reject(Error('connection-lost'));}
    pending.clear();
  },{once:true});
}
function viaSocket(channel,op,params,deadline){
  return new Promise((resolve,reject)=>{
    const rpc=randomId(),budgetMs=deadline-performance.now();
    if(budgetMs<=0)throw new DOMException('deadline','TimeoutError');
    const wire=JSON.stringify({rpc,op,params:{...params,budgetMs}});
    ensure(Buffer.byteLength(wire)<=512*1024,'request-limit');
    channel.socket.send(wire);
    const timer=setTimeout(()=>{channel.pending.delete(rpc);reject(new DOMException('deadline','TimeoutError'));},budgetMs);
    channel.pending.set(rpc,{resolve,reject,deadline,timer});
  });
}

export function connection(cfg){
  const file=settings(cfg);
  if(!fs.lstatSync(file,{throwIfNoEntry:false}))return;
  const pin=teamPin(cfg.root),c=read(file);
  peers(c);
  ensure(pin&&c.space===spaceFor(pin)&&c.url===address(c.url)&&isId(c.token)&&isId(c.secret),'invalid-relay');
  journals.set(c,settings(cfg)+'.outbox.'+owner(c));
  return c;
}
export function disconnect(cfg){
  const file=settings(cfg);
  if(fs.existsSync(file))fs.unlinkSync(file);
}
// 같은 단말의 동시 편집 요청은 연결 수를 제한하고 준비·확정 사이에 소켓을 재사용한다.
// 사전 확인·예약·활성화는 최초 호출의 시간 제한을 공유한다. 초대·발행은 자동 재전송하지 않는다.
// 작은 요청 묶음은 적은 연결로 시작하고, 같은 목적지의 대기열이 길어질 때만 확장한다.
const agents=[http,https].map(proto=>new class extends proto.Agent{
  addRequest(req,options){
    const backlog=this.requests[this.getName(options)]?.length??0;
    this.maxSockets=Math.min(64,12+Math.floor(backlog/8));
    super.addRequest(req,options);
  }
}({keepAlive:true,maxFreeSockets:16,timeout:3000}));
async function exchange(conn,op,params,deadline){
  const urls=peers(conn);
  const read=['status','edit','receipt','members','metrics'].includes(op);
  for(let attempt=0;;attempt++){
    const url=urls[attempt%urls.length];
    const retryable=read||op==='cancel';
    const budget=retryable&&attempt<urls.length-1?Math.min(deadline,performance.now()+
      Math.max(op==='cancel'?1100:250,Math.min(650,(deadline-performance.now())/(urls.length-attempt)))):deadline;
    try{
      const channel=channels.get(conn);
      const use=channel?.socket.readyState===1&&channel.url===url&&channel.token===conn.token&&
        channel.space===conn.space&&['status','edit','commit','confirm','receipt','stop','cancel','report'].includes(op);
      const reply=await (use?viaSocket(channel,op,params,budget):once({...conn,url},op,params,budget));
      if(conn.cluster){
        ensure(reply.cluster===conn.cluster&&Number.isSafeInteger(reply.epoch)&&reply.epoch>0&&
          Number.isSafeInteger(reply.revision)&&reply.revision>0,'wrong-cluster');
        conn.url=url;
      }
      return reply;
    }
    catch(error){
      if(attempt+1<urls.length&&performance.now()<deadline&&
        (error.code==='ECONNREFUSED'||(retryable&&(!error.teamCode||error.teamCode==='storage-unavailable'))))continue;
      // TCP 연결 단계의 거절만 분산 재시도한다. 서버 수신 여부가 불명확한 쓰기는 재전송하지 않는다.
      if(error.code!=='ECONNREFUSED'||!['edit','commit','stop','cancel','report','status'].includes(op)||attempt>=3)throw error;
      const pause=Math.floor((25+Math.random()*75)*2**attempt);
      if(performance.now()+pause>=deadline)throw error;
      await delay(pause);
    }
  }
}
function once(conn,op,params,deadline){
  const remaining=Math.ceil(deadline-performance.now());
  if(remaining<=0)return Promise.reject(new DOMException('deadline','TimeoutError'));
  const url=new URL(address(conn.url)+'/v1/'+op);
  const secure=url.protocol==='https:',transport=secure?https:http;
  const pooled=['edit','commit','confirm','receipt','stop','cancel','report'].includes(op);
  return new Promise((resolve,reject)=>{
    const req=transport.request(url,{method:'POST',agent:pooled?agents[Number(secure)]:false,
      headers:{authorization:'Bearer '+conn.token,'content-type':'application/json'}},res=>{
      const parts=[];let bytes=0;
      res.on('data',buf=>{
        if((bytes+=buf.length)>2*1024*1024){res.destroy(Error('response-limit'));return;}
        parts.push(buf);
      });
      res.once('error',reject);
      res.once('end',()=>{
        try{
          const data=JSON.parse(Buffer.concat(parts).toString());
          ensure(res.statusCode===200,/^[a-z-]{1,40}$/.test(data?.error)?data.error:'relay-error');
          ensure(data.device===fingerprint(conn.token)&&Number.isSafeInteger(data.seq)&&data.seq>=0,'invalid-receipt');
          if(performance.now()>deadline)throw new DOMException('deadline','TimeoutError');
          resolve(data);
        }catch(e){reject(e);}
      });
    });
    const timer=setTimeout(()=>req.destroy(new DOMException('deadline','TimeoutError')),remaining);
    req.once('error',reject);
    req.once('close',()=>clearTimeout(timer));
    req.once('socket',()=>{
      const budgetMs=deadline-performance.now();
      if(budgetMs<=0){req.destroy(new DOMException('deadline','TimeoutError'));return;}
      req.end(JSON.stringify({...params,space:conn.space,cluster:conn.cluster,budgetMs}));
    });
  });
}
export async function request(conn,op,params={},timeout=2000,verify){
  const deadline=performance.now()+timeout;
  if(['status','edit','stop','metrics'].includes(op)&&timeout>0&&
    (journals.has(conn)||outbox.size))await reconcile(conn,Math.min(timeout/4,400));
  if(op!=='edit'&&op!=='commit')return exchange(conn,op,params,deadline);
  const initial=op==='edit'?await exchange(conn,op,{...params,prepare:true},deadline):params;
  if(op==='edit'&&(!params.targets.length||initial.event?.body.head!==params.head||verify&&!verify(initial)))return initial;
  const ticket=params.ticket??randomId(),session=params.session;
  ensure(isId(ticket)&&isId(session),'bad-ticket');
  const data={...params,ticket,seq:initial.seq,epoch:initial.epoch,checked:!!verify,
    generation:initial.generation,validUntil:initial.validUntil??Date.now()+timeout,reserve:true};
  let activating=false;
  const accept=result=>{
    ensure(result.ticket===ticket&&result.state==='active'&&result.seq===initial.seq&&
      result.event?.body.head===params.head,'changed-during-check');
    if(verify)ensure(verify(result),'invalid-receipt');
    forget(conn,ticket);
    return result;
  };
  try{
    const reservedAt=performance.now();
    const r=await exchange(conn,'commit',data,deadline);
    ensure(r.ticket===ticket&&['active','pending'].includes(r.state),'invalid-receipt');
    // Never start a new activation after its parent request has timed out.
    const elapsed=performance.now()-reservedAt;
    if(r.state==='pending'&&deadline-performance.now()<Math.min(800,elapsed*0.85))
      throw new DOMException('deadline','TimeoutError');
    remember(conn,{session,ticket,after:Date.now()+Math.max(0,deadline-performance.now())+1500});
    activating=true;
    return accept(await exchange(conn,'confirm',data,deadline));
  }catch(e){
    if(['ticket-closed','ticket-mismatch','changed-during-check','unauthorized'].includes(e.teamCode))throw e;
    if(activating&&performance.now()<deadline){
      try{
        const latest=await exchange(conn,'receipt',data,deadline);
        if(latest.state==='active')return accept(latest);
      }catch{}
    }
    // Never expose a pending registration as active. An ambiguous activation
    // remains in the outbox until its cancellation is acknowledged.
    if(activating)remember(conn,{session,ticket,after:Date.now()});
    try{
      await exchange(conn,'cancel',{session,targets:[],ticket},performance.now()+(activating?2000:500));
      forget(conn,ticket);
    }catch{
      if(activating)e.teamCode='outcome-unknown';
    }
    e.ticket=ticket;
    throw e;
  }
}
function newConnection(cfg,url,secret,{activity=true,cluster,urls}){
  const pin=teamPin(cfg.root);
  ensure(pin&&localTeam(cfg),'not-enrolled');
  const c={url:address(url),space:spaceFor(pin),token:randomId(),secret,activity,cluster,urls};
  peers(c);return c;
}
export async function createRelay(cfg,url,key,options={}){
  const c=newConnection(cfg,url,randomId(),options);
  const pin=teamPin(cfg.root),device=fingerprint(c.token);
  const proof=registration(c.space,device,key).signature;
  const event=announcement(pin,localTeam(cfg),key);
  await request(c,'create',{name:fingerprint(pin.id),key:pin.key,proof});
  save(settings(cfg),c);
  return sendEvent(cfg,event);
}
export async function invite(cfg,user,role='member'){
  const c=connection(cfg),code=randomId();
  ensure(typeof user==='string'&&user.length>0&&user.length<=128,'invalid-member');
  await request(c,'invite',{user:tag(c,['member',user]),role,code:fingerprint(code)});
  // 공유 지문용 키는 초대받는 계정에만 전달한다. 서버에는 초대 코드의 지문만 보낸다.
  return [destination(c),code,c.secret].join('.');
}
export async function joinRelay(cfg,url,invitation,options={}){
  const parts=invitation.split('.');
  ensure(parts.length===3&&parts.every(isId),'invalid-invitation');
  const [dest,code,secret]=parts,c=newConnection(cfg,url,secret,options);
  ensure(dest===destination(c),'wrong-destination');
  const pin=teamPin(cfg.root);
  const result=await request(c,'join',{code,head:pin.head});
  if(result.event)observe(cfg,c,result);
  save(settings(cfg),c);
  return {device:result.device,seq:result.seq};
}
export async function members(cfg){
  const c=connection(cfg),team=localTeam(cfg);
  const names=new Map((team.policy.members??[]).map(m=>[tag(c,['member',m.id]),m.id]));
  const result=await request(c,'members',{head:team.head});
  return result.members.map(({id,user,role,seen,head,current,status,seq})=>({id,member:names.get(user)??user,role,seen,head,current,status,seq}));
}
export async function relayMetrics(cfg){
  const c=connection(cfg);
  const {event,device,...metrics}=await request(c,'metrics');
  return {...metrics,localUnresolved:pending(c).length};
}
export async function setRelayRole(cfg,id,role){
  const reply=await request(connection(cfg),'role',{id,role});
  return {id,role,revision:reply.revision};
}
export async function revoke(cfg,id){
  const result=await request(connection(cfg),'revoke',{id});
  return {revoked:id,seq:result.seq};
}

// 관측 순번은 프로젝트 밖에서 기기별로 기억한다. 이전 응답과 순서가 뒤집혀도 후퇴하지 않는다.
function observe(cfg,c,reply){
  const b=checkEvent(reply.event,c.space,teamPin(cfg.root).key);
  const dir=settings(cfg)+'.'+destination(c);
  try{fs.mkdirSync(dir,{mode:0o700});}catch(e){if(e.code!=='EEXIST')throw e;}
  ensure(fs.lstatSync(dir).isDirectory()&&reply.seq>0,'invalid-receipt');
  const name=reply.seq+'-'+b.head+(c.cluster?'-'+reply.epoch+'-'+reply.revision:'');
  for(const file of fs.readdirSync(dir)){
    const [seq,head,epoch,revision]=file.split('-');
    if(c.cluster)ensure(Number(epoch)<=reply.epoch&&Number(revision)<=reply.revision,'relay-rollback');
    ensure((Number(seq)<reply.seq&&b.ancestors.includes(head))||(Number(seq)===reply.seq&&head===b.head),'relay-rollback');
  }
  try{fs.mkdirSync(path.join(dir,name));}catch(e){if(e.code!=='EEXIST')throw e;}
  return b;
}
async function sendEvent(cfg,event){
  const c=connection(cfg),team=localTeam(cfg);
  ensure(event.body.head===team.head,'stale-pin');
  const queue=settings(cfg)+'.pending';
  save(queue,event);
  const reply=await request(c,'publish',{event,head:team.head});
  const b=observe(cfg,c,reply);
  ensure(b.head===event.body.head,'invalid-receipt');
  await request(c,'report',{status:'verified',head:b.head,seq:reply.seq});
  if(fs.existsSync(queue)&&read(queue).body.head===b.head)fs.unlinkSync(queue);
  return {status:'verified',published:b.head,version:b.version,seq:reply.seq};
}
export function publishRelay(cfg,key){
  const pin=teamPin(cfg.root);
  return sendEvent(cfg,announcement(pin,localTeam(cfg),key));
}
export function retryRelay(cfg){return sendEvent(cfg,read(settings(cfg)+'.pending'));}

function activity(c,team,{session,paths,scope,stopping,features=[],contracts=[],modules=[]}){
  const items=new Set(),add=(...p)=>items.add(tag(c,p));
  const targets=paths.map(p=>relative(team.root,path.resolve(scope,p)));
  for(const p of targets)add('file',team.repo,p.normalize('NFC').toLowerCase());
  const impact=moduleImpact(team,targets,features,contracts,modules);
  for(const m of impact.affected){
    add('module',m.id);
    for(const f of m.features??[])add('feature',f);
    for(const k of m.contracts??[])add('contract',k);
  }
  for(const f of features)add('feature',f);
  for(const k of contracts)add('contract',k);
  return {op:stopping?'stop':'edit',session:tag(c,['session',c.token,session,scope]),targets:[...items]};
}

export async function liveStatus(cfg,local,work,active){
  const c=active??connection(cfg);
  if(!c)return local;
  const team={...localTeam(cfg),root:cfg.root};
  const common={kind:'relay',strict:true,checkedAt:new Date().toISOString(),source:local.status,
    ...(local.issues?.length?{sourceIssues:local.issues}:{})};
  try{
    const {op='status',...fields}=work&&c.activity&&(!local.hold||work.stopping)?activity(c,team,work):{};
    const deadline=performance.now()+2000;
    let checked,verifiedBody;
    const reply=await request(c,op,{...fields,head:team.head},2000,receipt=>{
      verifiedBody=observe(cfg,c,receipt);
      checked=receipt;
      return verifiedBody.head===team.head&&!local.hold&&!['pending','diverged'].includes(local.status);
    });
    if(!reply.event)return {...common,status:'publishing',hold:true};
    const remote=checked===reply?verifiedBody:observe(cfg,c,reply);
    const state={...common,seq:reply.seq,head:remote.head,version:remote.version,overlaps:reply.overlaps??0};
    const report=async result=>{
      if(!reply.reported||result.status!=='verified')
        await request(c,'report',{status:result.status,head:team.head,seq:reply.seq},deadline-performance.now());
      return result;
    };
    if(local.hold||local.status==='diverged')return await report({...state,status:local.status,hold:true});
    if(remote.head===team.head){
      if(local.status==='pending')return await report({...state,status:'publishing',hold:true});
      return await report({...state,status:'verified'});
    }
    if(team.history.has(remote.head))return await report({...state,status:'publishing',hold:true});
    if(!remote.ancestors.includes(team.head))return await report({...state,status:'diverged',hold:true});
    if(local.status==='pending'&&local.head===remote.head&&local.bundle){
      // 원문이 도착한 경우에만 기존 범위 검사를 재사용한다. 본문은 진단 출력에서 제외한다.
      return await report(Object.defineProperties({...state,status:'pending'},
        {policy:{value:local.policy},bundle:{value:local.bundle}}));
    }
    return await report({...state,status:'pending',hold:true});
  }catch(e){
    return {...common,status:e.teamCode==='unauthorized'?'revoked':'offline',reason:e.teamCode??'unreachable',hold:true};
  }
}

// 같은 계정과 작업 공간에서 두 도구가 감시 프로세스를 하나만 사용한다.
// 종료된 프로세스의 등록만 회수한다. 감시기 중단 여부와 무관하게 편집 훅은 직접 재확인한다.
export async function follow(cfg,onStatus,options={}){
  ensure(connection(cfg),'no-relay');
  const file=settings(cfg)+'.watch',owner={pid:process.pid,id:randomId()};
  if(fs.existsSync(file)){
    const {pid}=read(file);
    ensure(Number.isSafeInteger(pid)&&pid>0,'invalid-watcher');
    try{process.kill(pid,0);ensure(false,'already-watching');}
    catch(e){if(e.code!=='ESRCH')throw e;}
    fs.unlinkSync(file);
  }
  fs.writeFileSync(file,JSON.stringify(owner),{flag:'wx',mode:0o600});
  try{return await listen(cfg,onStatus,options);}
  finally{if(fs.existsSync(file)&&read(file).id===owner.id)fs.unlinkSync(file);}
}

// 변경 알림에는 순번만 있다. 초기 연결·누락·재연결 때도 항상 최신 서명본을 다시 읽는다.
async function listen(cfg,onStatus,{signal,heartbeat=30000}){
  let backoff=1000,index=0;
  while(!signal?.aborted){
    const c=connection(cfg);
    if(!c)return;
    const refresh=async()=>{
      const {synchronization}=await import('./team-sync.mjs');
      const state=await liveStatus(cfg,synchronization(cfg),undefined,c);
      await onStatus(state);
      return state;
    };
    await new Promise(resolve=>{
      const addresses=peers(c);
      c.url=addresses[index++%addresses.length];
      const socket=new WebSocket(c.url.replace(/^http/,'ws')+'/v1/events');
      let bound=false,revision=0;
      let last=Date.now(),busy=false,again=false,ended=false;
      const stop=()=>{
        if(ended)return;
        ended=true;clearInterval(timer);signal?.removeEventListener('abort',stop);
        socket.close();resolve();
      };
      const read=async()=>{
        if(busy){again=true;return;}
        busy=true;
        try{
          do{again=false;await refresh();}while(again&&!ended);
        }catch{stop();}finally{busy=false;}
      };
      const timer=setInterval(()=>{
        try{if(connection(cfg)?.token!==c.token){stop();return;}}catch{stop();return;}
        if(Date.now()-last>heartbeat*2){stop();return;}
        if(socket.readyState===1)socket.send('ping');
        else read();
      },heartbeat);
      signal?.addEventListener('abort',stop,{once:true});
      socket.addEventListener('open',()=>socket.send(JSON.stringify({token:c.token,space:c.space,cluster:c.cluster})));
      socket.addEventListener('message',e=>{
        last=Date.now();
        let msg;
        try{msg=JSON.parse(e.data);}catch{stop();return;}
        if(!msg||typeof msg!=='object'){stop();return;}
        if(msg.rpc)return;
        if(msg.revision&&msg.revision<revision)return;
        revision=msg.revision??revision;
        if(!bound&&msg.revision&&c.cluster){bindRelaySocket(c,socket);bound=true;}
        read();
      });
      socket.addEventListener('error',stop);socket.addEventListener('close',stop);
    });
    if(signal?.aborted)return;
    await delay(Math.floor(Math.random()*300),undefined,{signal}).catch(()=>{});
    if(signal?.aborted)return;
    const recovered=await refresh();
    if(recovered.status==='revoked')return;
    if(recovered.status==='verified')backoff=1000;
    await delay(Math.floor(backoff*(0.5+Math.random()/2)),undefined,{signal}).catch(()=>{});
    backoff=Math.min(60000,backoff*2);
  }
}
