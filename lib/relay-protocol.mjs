// v1은 승인 원문, 경로, 프롬프트를 운반하지 않는다. 정책 지문을 승인하는 서명과
// 설치된 정책 자체의 서명은 서로 다른 용도이며 양쪽을 따로 확인한다.
import {createPublicKey,sign,verify,randomBytes} from 'node:crypto';
import {fingerprint} from './decision-approval.mjs';
import {requireTeam as ensure} from './team-trust.mjs';

export const randomId=()=>randomBytes(32).toString('hex');
export const isId=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export const spaceFor=pin=>fingerprint([fingerprint(pin.id),pin.key]);
const bytes=body=>Buffer.from('SiloRoot relay v1\n'+JSON.stringify(body));
const encode=(body,key)=>({body,signature:sign(null,bytes(body),key).toString('base64')});
export const registration=(space,device,key)=>encode({space,device},key);
export function announcement(pin,team,key) {
  const body={space:spaceFor(pin),head:team.head,version:team.version,
    ancestors:[...team.history].filter(h=>h!==team.head)};
  const event=encode(body,key);
  checkEvent(event,body.space,pin.key);
  return event;
}
export function checkSignature(record,publicKey) {
  const key=createPublicKey({key:Buffer.from(publicKey,'base64'),type:'spki',format:'der'});
  ensure(key.asymmetricKeyType==='ed25519'&&typeof record.signature==='string'&&
    verify(null,bytes(record.body),key,Buffer.from(record.signature,'base64')),'relay-signature');
}
export function checkEvent(event,space,key) {
  const b=event?.body;
  ensure(b && Object.keys(event).length===2 && Object.keys(b).length===4 && b.space===space &&
    isId(b.head)&&Number.isSafeInteger(b.version)&&b.version>0&&Array.isArray(b.ancestors)&&
    b.ancestors.every(isId)&&b.ancestors.length>=b.version-1&&
    new Set([...b.ancestors,b.head]).size===b.ancestors.length+1,'invalid-announcement');
  checkSignature(event,key);
  return b;
}
