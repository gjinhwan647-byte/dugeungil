// Dugeungil Cloudflare push 0.5.4. Paste into the Worker editor.
const create=(()=>{
'use strict';
// All delivery decisions originate from server-confirmed membership and persisted messages.
// No body, sender name, room ID, or room invite is included in an FCM payload.
const BASE='https://gjinhwan647-byte.github.io/dugeungil/';
const STORE='dg_push_v1';
const validRoom=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
const validDevice=validRoom;
const validFid=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{22}$/.test(x);
const validUid=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const validMessage=x=>typeof x==='string'&&/^[-_A-Za-z0-9]{20}$/.test(x);
const error=(code,message)=>Object.assign(new Error(message),{pushCode:code});
const sameDevice=(r,room,deviceId)=>!!r&&r.room===room&&r.deviceId===deviceId&&validFid(r.fid);
function payload(fid,kind='message'){
 if(!validFid(fid))throw error('invalid-argument','기기 등록 정보가 올바르지 않아요.');
 const test=kind==='test';
 return {fid,notification:{title:'두근길',body:test?'알림센터 수신 테스트입니다.':'새 메시지가 도착했어요.'},
  data:{dgKind:test?'test':'message'},webpush:{headers:{TTL:'3600',Urgency:'normal'},notification:{icon:BASE+'icon-192.png',tag:test?'dugeungil-test':'dugeungil-message'},fcmOptions:{link:BASE+'?open=chat'}}};
}
// Adapter interface: get(path), transaction(path, update) -> {committed,value}, remove(path), send(payload).
function create({get,transaction,remove,send,now=Date.now}){
 const devicePath=uid=>STORE+'/devices/'+uid;
 const deliveryPath=(room,uid)=>STORE+'/delivery/'+room+'/'+uid;
 async function pair(uid,expected){
  if(!validUid(uid))throw error('unauthenticated','먼저 기기를 연결해 주세요.');
  const room=await get('dg_v1/users/'+uid);
  if(!validRoom(room)||(expected&&room!==expected))return null;
  const meta=await get('dg_v1/rooms/'+room+'/meta');
  if(!meta||!validUid(meta.host)||!validUid(meta.guest)||meta.host===meta.guest)return null;
  const peer=meta.host===uid?meta.guest:meta.guest===uid?meta.host:null;
  if(!peer||await get('dg_v1/users/'+peer)!==room)return null;
  return {room,peer};
 }
 async function command(uid,data){
  if(!validUid(uid))throw error('unauthenticated','먼저 기기를 연결해 주세요.');
  const {action,deviceId,fid,replace}=data||{};
  if(!validDevice(deviceId)||!['status','register','disable','test'].includes(action))throw error('invalid-argument','알림 설정을 확인해 주세요.');
  const path=devicePath(uid);
  if(action==='disable'){
   await transaction(path,r=>r?.deviceId===deviceId?null:undefined);
   return {enabled:false};
  }
  const current=await pair(uid);
  if(!current)throw error('failed-precondition','두 사람이 연결된 커플방에서 이용해 주세요.');
  if(action==='status'){
   const reg=await get(path);
   return {enabled:sameDevice(reg,current.room,deviceId),otherDevice:!!reg&&reg.room===current.room&&reg.deviceId!==deviceId};
  }
  if(action==='register'){
   if(!validFid(fid)||typeof replace!=='boolean')throw error('invalid-argument','알림 등록 정보를 확인해 주세요.');
   const time=now();
   const result=await transaction(path,r=>{
    if(!replace&&!sameDevice(r,current.room,deviceId))return undefined;
    // Only one active installation per Firebase account, explicit activation replaces it.
    // Throttle changes without blocking a routine refresh of the same registration.
    if(r&&r.deviceId!==deviceId&&time-Number(r.updatedAt||0)<10000)return undefined;
    if(r&&r.deviceId===deviceId&&r.fid!==fid&&time-Number(r.updatedAt||0)<3000)return undefined;
    return {room:current.room,deviceId,fid,updatedAt:time,lastTestAt:r?.deviceId===deviceId?Number(r.lastTestAt)||0:0};
   });
   if(!result.committed)throw error('failed-precondition','다른 기기 연결 또는 빠른 재시도입니다. 잠시 뒤 직접 알림을 켜 주세요.');
   // Room could have been removed during registration; never leave a stale device active.
   if(!await pair(uid,current.room)){await transaction(path,r=>sameDevice(r,current.room,deviceId)&&r.fid===fid?null:undefined);throw error('failed-precondition','커플방 연결을 다시 확인해 주세요.');}
   return {enabled:true};
  }
  const time=now();
  const claimed=await transaction(path,r=>sameDevice(r,current.room,deviceId)&&time-Number(r.lastTestAt||0)>=60000?{...r,lastTestAt:time}:undefined);
  if(!claimed.committed)throw error('failed-precondition','알림을 먼저 켜거나 1분 뒤 다시 테스트해 주세요.');
  await deliver(uid,claimed.value,'test');
  return {sent:true};
 }
 async function deliver(uid,reg,kind){
  try{await send(payload(reg.fid,kind));}
  catch(e){
   // Remove only the invalid registration we attempted, never a replacement.
   if(['messaging/registration-token-not-registered','messaging/installation-id-not-registered','messaging/invalid-registration-token','messaging/requested-entity-not-found'].includes(e?.code)){
    await transaction(devicePath(uid),r=>r?.deviceId===reg.deviceId&&r?.fid===reg.fid&&r?.room===reg.room?null:undefined);
   }
   throw error('unavailable','알림 발송을 완료하지 못했어요. 알림 등록을 다시 확인해 주세요.');
  }
 }
 async function message(room,id,msg){
  const at=Number(msg?.createdAt),time=now(),sender=msg?.sender;
  if(!validRoom(room)||!validMessage(id)||!validUid(sender)||!['text','letter','course','photo','question'].includes(msg?.kind)||!Number.isFinite(at)||at<=0||at>time+60000||time-at>3600000)return {sent:false,reason:'invalid-or-stale'};
  const current=await pair(sender,room);
  if(!current)return {sent:false,reason:'not-paired'};
  const uid=current.peer,path=devicePath(uid),reg=await get(path);
  if(!reg||reg.room!==room||!validFid(reg.fid)||!validDevice(reg.deviceId)||time-Number(reg.updatedAt||0)>90*86400000)return {sent:false,reason:'not-registered'};
  const read=await get('dg_v1/rooms/'+room+'/reads/'+uid);
  if(Number(read?.at||0)>=at)return {sent:false,reason:'already-read'};
  // Monotonic per-room recipient watermark. At-least-once/out-of-order trigger events collapse.
  // The chat is still persisted even if FCM delivery fails; do not blindly retry a send.
  const lock=await transaction(deliveryPath(room,uid),r=>Number(r?.at||0)>=at?undefined:{at});
  if(!lock.committed)return {sent:false,reason:'duplicate-or-older'};
  const latest=await get(path);
  if(!latest||latest.deviceId!==reg.deviceId||latest.fid!==reg.fid||latest.room!==room||!await pair(sender,room))return {sent:false,reason:'changed'};
  await deliver(uid,latest,'message');return {sent:true};
 }
 async function cleanup(room,meta){
  if(!validRoom(room))return;
  for(const uid of new Set([meta?.host,meta?.guest].filter(validUid)))await transaction(devicePath(uid),r=>r?.room===room?null:undefined);
  await remove(STORE+'/delivery/'+room);
 }
 return {command,message,cleanup};
}
return create;
})();
// Cloudflare Workers native Web APIs only — no Node packages, no chat-body reads.
const PROJECT='dugeungil';
const ORIGIN='https://gjinhwan647-byte.github.io';
const DB='https://dugeungil-default-rtdb.firebaseio.com';
const OAUTH='https://oauth2.googleapis.com/token';
const LOOKUP='https://identitytoolkit.googleapis.com/v1/accounts:lookup';
const FCM='https://fcm.googleapis.com/v1/projects/dugeungil/messages:send';
const API_KEY="AIzaSyA9By-sxel1ts9mUEN5k38cYItHbltDJG4";
const VERSION='0.5.4';
const scopes=['firebase.database','userinfo.email','firebase.messaging'].map(x=>'https://www.googleapis.com/auth/'+x).join(' ');
const uidOK=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const midOK=x=>typeof x==='string'&&/^[-_A-Za-z0-9]{20}$/.test(x);
const roomOK=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
const code=(pushCode,message)=>Object.assign(Error(message),{pushCode});
const statuses={'unauthenticated':401,'permission-denied':403,'invalid-argument':400,'failed-precondition':409,'unavailable':503,'resource-exhausted':429};
const encoder=new TextEncoder(),decoder=new TextDecoder();
function b64url(input){let str='';for(const x of input)str+=String.fromCharCode(x);return btoa(str).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');}
function from64(s){return Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),x=>x.charCodeAt(0));}
const encodeJson=x=>b64url(encoder.encode(JSON.stringify(x)));
function claimsOf(token){try{const parts=token.split('.');if(parts.length!==3)return null;const h=JSON.parse(decoder.decode(from64(parts[0]))),c=JSON.parse(decoder.decode(from64(parts[1])));return h.alg==='RS256'?c:null;}catch{return null;}}
function secret(env){try{const c=JSON.parse(env.DUGEUNGIL_FIREBASE_SERVICE_ACCOUNT||'{}');if(c.type!=='service_account'||c.project_id!==PROJECT||typeof c.client_email!=='string'||!c.client_email.endsWith('.gserviceaccount.com')||typeof c.private_key_id!=='string'||typeof c.private_key!=='string'||!c.private_key.startsWith('-----BEGIN PRIVATE KEY-----'))return null;return c;}catch{return null;}}
function makeServices({env,fetcher=(input,init)=>globalThis.fetch(input,init),clock=Date.now,webcrypto=crypto,cache={}}){
 const service=secret(env);if(!service)throw code('unavailable','알림 서버의 Firebase 연결 설정이 필요해요.');
 const cacheKey=service.client_email+':'+service.private_key_id;
 const authError='알림 서버의 Firebase 인증을 확인해 주세요.',dbError='알림 서버의 Firebase 접근 권한을 확인해 주세요.',sendError='알림 발송을 완료하지 못했어요.';
 // Older Workers compatibility dates reject redirect: "error" before sending a request.
 // Manual mode plus explicit rejection is fail-closed on redirect on all supported dates.
 async function noRedirect(url,init,message){
  let r;try{r=await fetcher(url,{...init,redirect:'manual'});}catch{throw code('unavailable',message);}
  if(r.redirected||r.status>=300&&r.status<400)throw code('unavailable',message);
  return r;
 }
 async function jsonResponse(r,message){try{return await r.json();}catch{throw code('unavailable',message);}}
 async function access(){
  const t=Math.floor(clock()/1000);if(cache.key===cacheKey&&cache.token&&cache.exp>t+60)return cache.token;
  const unsigned=encodeJson({alg:'RS256',typ:'JWT',kid:service.private_key_id})+'.'+encodeJson({iss:service.client_email,scope:scopes,aud:OAUTH,iat:t,exp:t+3600});
  let sig;try{
   const der=from64(service.private_key.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g,''));
   const key=await webcrypto.subtle.importKey('pkcs8',der,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['sign']);
   sig=await webcrypto.subtle.sign('RSASSA-PKCS1-v1_5',key,encoder.encode(unsigned));
  }catch{throw code('unavailable',authError);}
  const data=new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:unsigned+'.'+b64url(new Uint8Array(sig))});
  const r=await noRedirect(OAUTH,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:data},authError);
  if(!r.ok)throw code('unavailable',authError);const v=await jsonResponse(r,authError);if(typeof v?.access_token!=='string'||!Number.isFinite(Number(v.expires_in))||Number(v.expires_in)<=0)throw code('unavailable',authError);
  cache.key=cacheKey;cache.token=v.access_token;cache.exp=t+Math.min(3600,Number(v.expires_in));return cache.token;
 }
 async function verify(token){
  const c=claimsOf(token),t=Math.floor(clock()/1000);
  if(!c||c.aud!==PROJECT||c.iss!=='https://securetoken.google.com/'+PROJECT||!uidOK(c.sub)||!Number.isFinite(c.exp)||c.exp<=t||!Number.isFinite(c.iat)||c.iat>t+60||!Number.isFinite(c.auth_time)||c.auth_time>t+60)throw code('unauthenticated','기기 연결을 다시 확인해 주세요.');
  // Google's authenticated end-user lookup verifies the token; unsigned claims alone are never trusted.
  const r=await noRedirect(LOOKUP+'?key='+encodeURIComponent(API_KEY),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({idToken:token})},authError);
  if(!r.ok)throw code('unauthenticated','기기 연결을 다시 확인해 주세요.');
  const v=await jsonResponse(r,authError),u=v?.users?.[0];if(v?.users?.length!==1||u?.localId!==c.sub||u.disabled===true||Number(u.validSince||0)>c.auth_time)throw code('unauthenticated','기기 연결을 다시 확인해 주세요.');return c.sub;
 }
 const id='[A-Za-z0-9_-]{1,128}',room='[a-f0-9]{32}',mid='[-_A-Za-z0-9]{20}';
 const writable=new RegExp('^dg_push_v1/(?:devices/'+id+'|delivery/'+room+'/'+id+')$');
 const readOnly=new RegExp('^dg_v1/(?:users/'+id+'|rooms/'+room+'/(?:meta/(?:host|guest)|reads/'+id+'|messages/'+mid+'/(?:sender|kind|createdAt)))$');
 async function request(path,method='GET',body,etag,expectEtag=false){
  if(method==='GET'?!(writable.test(path)||readOnly.test(path)):!writable.test(path))throw Error('Forbidden DB path');
  const headers={'Authorization':'Bearer '+await access()};if(expectEtag)headers['X-Firebase-ETag']='true';if(etag)headers['if-match']=etag;if(method==='PUT')headers['Content-Type']='application/json';
  const r=await noRedirect(DB+'/'+path+'.json',{method,headers,body:method==='PUT'?JSON.stringify(body):undefined},dbError);
  if(!r.ok&&r.status!==412)throw code('unavailable',dbError);return {status:r.status,etag:r.headers.get('etag'),value:await jsonResponse(r,dbError)};
 }
 async function get(path){if(/^dg_v1\/rooms\/[a-f0-9]{32}\/meta$/.test(path)){const [host,guest]=await Promise.all(['host','guest'].map(k=>get(path+'/'+k)));return host&&guest?{host,guest}:null;}return (await request(path)).value;}
 async function transaction(path,update){
  if(!writable.test(path))throw Error('Forbidden transaction path');
  let old=await request(path,'GET',undefined,undefined,true);
  for(let i=0;i<3;i++){
   const next=update(old.value);if(next===undefined)return {committed:false,value:old.value};
   if(typeof old.etag!=='string'||!old.etag)throw code('unavailable','알림 서버가 저장 상태를 확인하지 못했어요.');
   let r=await request(path,next===null?'DELETE':'PUT',next,old.etag);if(r.status!==412)return {committed:true,value:next};
   old=r.etag?r:await request(path,'GET',undefined,undefined,true);
  }
  return {committed:false,value:old.value};
 }
 async function send(msg){
  // HTTP v1 uses snake_case instead of the Admin SDK's camelCase fcmOptions.
  const {fcmOptions,...wp}=msg.webpush;const message={fid:msg.fid,notification:msg.notification,data:msg.data,webpush:{...wp,fcm_options:fcmOptions}};
  const r=await noRedirect(FCM,{method:'POST',headers:{'Authorization':'Bearer '+await access(),'Content-Type':'application/json'},body:JSON.stringify({message})},sendError);
  if(!r.ok){let v;try{v=await r.json();}catch{}const status=v?.error?.details?.find(x=>x['@type']==='type.googleapis.com/google.firebase.fcm.v1.FcmError')?.errorCode;if(status==='UNREGISTERED')throw Object.assign(Error('Registration expired'),{code:'messaging/installation-id-not-registered'});throw code('unavailable','알림 발송을 완료하지 못했어요.');}
  const v=await jsonResponse(r,sendError);if(typeof v?.name!=='string')throw code('unavailable','알림 발송을 확인하지 못했어요.');return v.name;
 }
 return {verify,get,transaction,remove:async path=>{await request(path,'DELETE');},send};
}
async function limitedJson(req){
 const max=2048;if(Number(req.headers.get('Content-Length')||0)>max||!req.body)throw code('invalid-argument','요청 형식이 올바르지 않아요.');
 const reader=req.body.getReader(),chunks=[];let size=0;try{while(true){const r=await reader.read();if(r.done)break;size+=r.value.byteLength;if(size>max){await reader.cancel();throw code('invalid-argument','요청이 너무 커요.');}chunks.push(r.value);}}finally{reader.releaseLock();}
 const bytes=new Uint8Array(size);let i=0;for(const c of chunks){bytes.set(c,i);i+=c.length;}
 try{const v=JSON.parse(decoder.decode(bytes));if(!v||typeof v!=='object'||Array.isArray(v))throw Error();return v;}catch{throw code('invalid-argument','요청 형식이 올바르지 않아요.');}
}
function createWorker({serviceFactory=makeServices,clock=Date.now}={}){
 const cache={}; // Cache a completed short-lived OAuth string only, not cross-request pending I/O.
 return {async fetch(req,env){
  const origin=req.headers.get('Origin'),headers={'Cache-Control':'no-store','Vary':'Origin','X-Content-Type-Options':'nosniff','Content-Type':'application/json; charset=utf-8'};
  if(origin===ORIGIN)Object.assign(headers,{'Access-Control-Allow-Origin':ORIGIN,'Access-Control-Allow-Methods':'POST, GET, OPTIONS','Access-Control-Allow-Headers':'Content-Type, Authorization','Access-Control-Max-Age':'600'});
  const result=(status,data)=>new Response(data===null?null:JSON.stringify(data),{status,headers});
  if(origin&&origin!==ORIGIN)return result(403,{error:{code:'permission-denied',message:'허용되지 않은 사이트입니다.'}});
  const path=new URL(req.url).pathname;if(path!=='/'&&path!=='/api/push')return result(404,{error:{code:'not-found',message:'지원하지 않는 주소예요.'}});
  if(req.method==='OPTIONS')return result(origin===ORIGIN?204:403,null);
  if(req.method==='GET')return result(200,{service:'dugeungil-push',version:VERSION,configured:!!secret(env),provider:'cloudflare'});
  if(req.method!=='POST'||path!=='/api/push')return result(405,{error:{code:'invalid-argument',message:'지원하지 않는 요청입니다.'}});
  try{
   if(origin!==ORIGIN)throw code('permission-denied','두근길 앱에서 이용해 주세요.');
   if(!/^application\/json(?:\s*;|$)/i.test(req.headers.get('Content-Type')||''))throw code('invalid-argument','요청 형식이 올바르지 않아요.');
   const token=/^Bearer ([A-Za-z0-9_.-]{50,8192})$/.exec(req.headers.get('Authorization')||'')?.[1];if(!token)throw code('unauthenticated','먼저 내 기기를 연결해 주세요.');
   const data=await limitedJson(req),s=serviceFactory({env,clock,cache}),uid=await s.verify(token);if(!uidOK(uid))throw code('unauthenticated','기기 연결을 확인해 주세요.');
   const core=create({...s,now:clock});let out;
   if(data.action==='notify'){
    if(!midOK(data.messageId)||Object.keys(data).some(k=>!['action','messageId'].includes(k)))throw code('invalid-argument','메시지 확인 정보가 올바르지 않아요.');
    const room=await s.get('dg_v1/users/'+uid);if(!roomOK(room))throw code('failed-precondition','커플방 연결을 확인해 주세요.');
    const base='dg_v1/rooms/'+room+'/messages/'+data.messageId+'/';const [sender,kind,createdAt]=await Promise.all(['sender','kind','createdAt'].map(k=>s.get(base+k)));
    if(sender!==uid)throw code('permission-denied','직접 보낸 메시지만 알림을 요청할 수 있어요.');
    if(!Number.isFinite(createdAt)||createdAt>clock()+60000||clock()-createdAt>300000)throw code('failed-precondition','최근에 보낸 메시지만 알림을 요청할 수 있어요.');
    out=await core.message(room,data.messageId,{sender,kind,createdAt});
   }else{
    const keys={register:['action','deviceId','fid','replace'],status:['action','deviceId'],disable:['action','deviceId'],test:['action','deviceId']};if(!Object.hasOwn(keys,data.action)||Object.keys(data).some(k=>!keys[data.action].includes(k)))throw code('invalid-argument','알림 설정을 확인해 주세요.');
    out=await core.command(uid,data);
   }
   return result(200,{data:out});
  }catch(e){const status=statuses[e?.pushCode]||500;return result(status,{error:{code:status===500?'internal':e.pushCode,message:status===500?'알림 서버 연결을 확인해 주세요.':e.message}});}
 }};
}
export {createWorker,makeServices,claimsOf};
export default createWorker();
