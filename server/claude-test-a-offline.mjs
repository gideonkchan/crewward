// CrewWard Test A private pilot v2. One owner, explicit questions only.
// Trusted dependencies injected; no network, real credentials or HTTP binding.
import {sameDigest,validAnswer} from "./claude-test-a-reply.mjs";
const ID=/^q2_([1-9][0-9]{12})_[A-Za-z0-9_-]{22,43}$(?![\s\S])/;
const SESSION=/^(?:cse_|session_)[A-Za-z0-9]{12,80}$(?![\s\S])/;
const HASH=/^[a-f0-9]{64}$(?![\s\S])/;
const BASE="https://claude.ai/code/";
const STATES=new Set(["pending","launched","unknown","rejected"]);
// Questions per rolling 24 hours, and of those, how many may start a new task.
// Without replies every question starts one.
const CAP=200,STARTS_CAP=32;
const ID_WINDOW=86_400_000, FUTURE_SKEW=300_000;
const LEDGER_KEY="crewward-test-a-questions-v3";
const ANSWER_KEY="crewward-test-a-answer-v1";
export const CODE_TTL_MS=1_800_000,ANSWER_KEEP_MS=86_400_000;
const LEGACY_KEYS=["crewward-test-a-questions-v2","crewward-test-a-v1","crewward-test-a-owner-v1"];
const validId=x=>typeof x==="string"&&ID.test(x);
const time=Number.isSafeInteger;
const idTime=id=>Number(ID.exec(id)?.[1]);
const fresh=(id,t)=>validId(id)&&idTime(id)>=t-ID_WINDOW&&idTime(id)<=t+FUTURE_SKEW;
const keep=(id,t)=>idTime(id)>=t-ID_WINDOW;
const digestOk=x=>typeof x==="string"&&HASH.test(x);
const answerStates=new Set(["none","waiting","answered","expired"]);
const exactKeys=(x,keys)=>x&&typeof x==="object"&&!Array.isArray(x)&&
  Reflect.ownKeys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const observationOk=x=>exactKeys(x,["receipt","answerState"])&&answerStates.has(x.answerState)&&
  (x.receipt===null?x.answerState==="none":validId(x.receipt));
const answerAckOk=(ack,observed)=>exactKeys(ack,["receipt","state"])&&observationOk(observed)&&
  validId(ack.receipt)&&["waiting","answered"].includes(ack.state)&&
  ack.receipt===observed.receipt&&ack.state===observed.answerState;
export const QUESTION_MAX=1000;
export function validQuestion(x){
  if(typeof x!=="string"||x.length<1||x.length>QUESTION_MAX||!x.trim()||
    /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]/.test(x))return false;
  for(let i=0;i<x.length;i++){
    const c=x.charCodeAt(i);
    if(c>=0xd800&&c<=0xdbff){
      if(++i>=x.length)return false;
      const d=x.charCodeAt(i);if(d<0xdc00||d>0xdfff)return false;
    }else if(c>=0xdc00&&c<=0xdfff)return false;
  }
  return true;
}
function validateRecord(r){
  if(!r||typeof r!=="object"||!validId(r.id)||!digestOk(r.digest)||!STATES.has(r.state)||
    !time(r.createdAt)||!time(r.pendingUntil)||!time(r.visibleUntil)||
    r.pendingUntil<=r.createdAt||r.visibleUntil<=r.pendingUntil)throw Error("invalid record");
  if(r.state==="launched"&&(typeof r.sessionId!=="string"||!SESSION.test(r.sessionId)||
    r.sessionUrl!==BASE+r.sessionId))throw Error("invalid session");
  return r;
}
function effective(r,t){
  validateRecord(r);
  if(!time(t)||t<r.createdAt)throw Error("invalid time");
  return r.state==="pending"&&t>=r.pendingUntil?"unknown":r.state;
}
// One answer slot, always for the current question. It holds the code's hash,
// never the code. Computed on read; reading never changes storage.
// The code's life ends at 30 minutes, or for good once the reply settings it was
// issued under are seen to have changed. config is null while replies are off.
const EXPIRED=Error("expired before commit");
const codeOpen=(slot,config,t)=>slot.ended!==true&&t<slot.expiresAt&&sameDigest(slot.config,config);
function answerView(slot,current,config,t){
  if(!slot||slot.requestId!==current?.id||t>=slot.deleteAt)return {state:"none"};
  if(slot.answer)return {state:"answered",text:slot.answer.text,answeredAt:slot.answer.at};
  return codeOpen(slot,config,t)?{state:"waiting",expiresAt:slot.expiresAt}:{state:"expired"};
}
// Needs no owner, config or valid ledger, so removal cannot be blocked by them.
// Returns the time to look again, or null when nothing is left.
export function purgeAnswer(storage,t){
  return storage.transactionSync(()=>{
    const slot=storage.kv.get(ANSWER_KEY);
    if(slot===undefined)return null;
    if(time(slot?.deleteAt)&&t<slot.deleteAt)return slot.deleteAt;
    storage.kv.delete(ANSWER_KEY);return null;
  });
}
// On every access: delete what is overdue, end a code whose settings changed,
// and restore a deletion alarm that is missing or late.
export async function reconcileAnswer(storage,t,config){
  const due=purgeAnswer(storage,t);
  if(due===null)return;
  storage.transactionSync(()=>{
    const slot=storage.kv.get(ANSWER_KEY);
    if(slot.answer===null&&slot.ended!==true&&!sameDigest(slot.config,config))
      storage.kv.put(ANSWER_KEY,{...slot,ended:true});
  });
  const alarm=await storage.getAlarm();
  if(alarm===null||alarm>due)await storage.setAlarm(due);
}
function projection(ledger,t,withAnswer=false){
  const p=receiptProjection(ledger,t);
  const answer=ledger.answer??{state:"none"};
  // With replies off the field appears only while an earlier answer slot remains.
  return withAnswer||answer.state!=="none"?{...p,answer}:p;
}
function receiptProjection(ledger,t){
  if(!time(ledger?.starts)||!time(ledger.count)||ledger.count<0||ledger.count>CAP||!time(t)||
    (ledger.current===null&&ledger.count!==0))throw Error("invalid ledger view");
  const limit=ledger.count>=CAP||(ledger.starts>=STARTS_CAP&&ledger.open!==true)?{canSubmit:false}:{};
  if(ledger.current===null)return {available:true,state:"ready",receipt:null,...limit};
  const r=ledger.current,state=effective(r,t);
  // Unknown is never converted to expired/ready. A terminal link may disappear
  // after visibility expiry without consuming any new ID or altering storage.
  if((state==="launched"||state==="rejected")&&t>=r.visibleUntil)
    return {available:true,state:"expired",receipt:r.id,...limit};
  return {available:true,state,receipt:r.id,...(state==="launched"?{sessionUrl:r.sessionUrl}:{}),...limit};
}
function providerResult(v){
  if(v?.kind==="definitelyRejected")return {state:"rejected"};
  const p=v?.payload;
  if(v?.kind==="confirmedStarted"&&p?.type==="routine_fire"&&
    typeof p.claude_code_session_id==="string"&&SESSION.test(p.claude_code_session_id)&&
    p.claude_code_session_url===BASE+p.claude_code_session_id)
    return {state:"launched",sessionId:p.claude_code_session_id,sessionUrl:p.claude_code_session_url};
  return {state:"unknown"};
}
// Single fixed SQLite-backed DO. No per-subject namespaces, reset, history API,
// or raw question in any method. Current receipt has a digest only; previous
// IDs are tombstones (no text, digest or historical URL retained).
export function createQuestionStore(storage,ownerKey,now=()=>Date.now()){
  if(typeof ownerKey!=="string"||!digestOk(ownerKey)||typeof storage?.kv?.get!=="function"||
    typeof storage?.kv?.put!=="function"||typeof storage?.transactionSync!=="function"||
    typeof storage?.sync!=="function")throw Error("invalid store");
  function authorized(k){if(k!==ownerKey)throw Error("owner mismatch");}
  function load(){
    const l=storage.kv.get(LEDGER_KEY);
    if(l===undefined){
      if(LEGACY_KEYS.some(k=>storage.kv.get(k)!==undefined))throw Error("legacy receipt requires review");
      return {owner:ownerKey,current:null,tombstones:[],starts:[],highWater:0};
    }
    if(!l||l.owner!==ownerKey||!time(l.highWater)||l.highWater<0||!Array.isArray(l.tombstones)||
      l.tombstones.some(x=>!validId(x))||new Set(l.tombstones).size!==l.tombstones.length||
      !l.current||l.tombstones.includes(l.current.id)||l.tombstones.length+1>CAP)
      throw Error("invalid ledger");
    validateRecord(l.current);
    // Before follow-ups existed, every question started a task.
    const starts=l.starts??[...l.tombstones,l.current.id].map(idTime);
    if(!Array.isArray(starts)||starts.some(x=>!time(x)))throw Error("invalid ledger");
    return {...l,starts};
  }
  function checkedTime(l,t){if(!time(t)||t<l.highWater)throw Error("clock moved backwards");}
  function compact(l,t){checkedTime(l,t);return {...l,tombstones:l.tombstones.filter(id=>keep(id,t)),starts:l.starts.filter(x=>x>=t-ID_WINDOW)};}
  const view=(l,t,config)=>{const n=compact(l,t),r=n.current,slot=storage.kv.get(ANSWER_KEY);return {...(slot===undefined?{}:{answer:answerView(slot,r,config,t)}),current:r,starts:n.starts.length,count:n.tombstones.length+(r&&(keep(r.id,t)||["pending","unknown"].includes(effective(r,t)))?1:0)};};
  function write(l,t,config){storage.kv.put(LEDGER_KEY,{...l,highWater:t});return view({...l,highWater:t},t,config);}
  const dropAnswer=()=>{if(storage.kv.get(ANSWER_KEY)!==undefined)storage.kv.delete(ANSWER_KEY);};
  return Object.freeze({
    // Truly read-only. No ready-ID issuance, owner binding, TTL mutation,
    // tombstone creation or writes on GET.
    async read(k,t,config=null){authorized(k);return view(load(),t,config);},
    // canContinue: an open session is there to take this question.
    async claim(k,{id,digest,ack,observed,answerAck=null,createdAt,pendingUntil,visibleUntil,codeHash,replyConfig=null,canContinue=false}){
      authorized(k);
      if(!validId(id)||!digestOk(digest)||(ack!==null&&(!validId(ack)||ack===id))||
        (observed!==undefined&&!observationOk(observed))||(answerAck!==null&&!answerAckOk(answerAck,observed))||
        !time(createdAt)||!time(pendingUntil)||!time(visibleUntil)||
        pendingUntil<=createdAt||visibleUntil<=pendingUntil||(codeHash!==undefined&&(!digestOk(codeHash)||!digestOk(replyConfig))))throw Error("invalid claim");
      const decide=()=>{
        const l=compact(load(),createdAt),r=l.current;
        const state=r?effective(r,createdAt):"ready";
        if(r?.id===id)return {kind:r.digest===digest?"existing":"conflict",ledger:view(l,createdAt,replyConfig)};
        if(l.tombstones.includes(id))return {kind:"conflict",ledger:view(l,createdAt,replyConfig)};
        // This new ID is not known and no claim/ACK has been written. A
        // future-device-clock error is definitive for this attempt only.
        if(idTime(id)>createdAt+FUTURE_SKEW)return {kind:"clock-ahead",ledger:view(l,createdAt,replyConfig)};
        if(!fresh(id,createdAt))return {kind:"conflict",ledger:view(l,createdAt,replyConfig)};
        // Compare the last observed receipt and answer projection within the
        // same transaction, only for a genuinely new claim. No stale tab can
        // end a different question's awaited answer or pre-ACK its replacement.
        const ledger=view(l,createdAt,replyConfig),actualReceipt=r?.id??null,
          actualAnswer=ledger.answer?.state??"none";
        if(observed===undefined)return {kind:"precondition-required",ledger};
        if(observed.receipt!==actualReceipt||observed.answerState!==actualAnswer)
          return {kind:"observation-stale",ledger};
        if(state==="pending")return {kind:"conflict",ledger};
        const requiresAnswerAck=actualAnswer==="waiting"||(state==="unknown"&&actualAnswer==="answered");
        if(requiresAnswerAck&&!answerAckOk(answerAck,observed))return {kind:"answer-ack-required",ledger};
        let absentAck=false;
        if(state==="unknown"){
          if(ack!==r.id)return {kind:"conflict",ledger:view(l,createdAt,replyConfig)};
        }else if(ack!==null){
          // Explicit duplicate-risk confirmation for a locally attempted ID
          // that never reached storage. Atomically tombstone it before the
          // distinct new claim. Never override any active pending/unknown.
          if(ack===r?.id||l.tombstones.includes(ack))return {kind:"conflict",ledger:view(l,createdAt,replyConfig)};
          if(idTime(ack)>createdAt+FUTURE_SKEW)return {kind:"conflict",ledger:view(l,createdAt,replyConfig)};
          absentAck=keep(ack,createdAt);
        }
        const count=l.tombstones.length+(r&&keep(r.id,createdAt)?1:0)+1+(absentAck?1:0);
        // A question with a code is counted as a start only when it isn't
        // handed over (route below); an unresolved earlier ID may have been one.
        const starts=l.starts.length+1+(absentAck?1:0);
        if(count>CAP||(!canContinue&&starts>STARTS_CAP))return {kind:"cap",ledger:view(l,createdAt,replyConfig)};
        const tombstones=[...l.tombstones,...(r&&keep(r.id,createdAt)?[r.id]:[]),...(absentAck?[ack]:[])];
        const next={owner:ownerKey,highWater:createdAt,tombstones,
          starts:[...l.starts,...(absentAck?[idTime(ack)]:[]),...(codeHash===undefined?[createdAt]:[])],current:{id,digest,state:"pending",
          createdAt,pendingUntil,visibleUntil}};
        // Same transaction as the claim: the previous question's code and
        // answer end here, and this question's code hash begins.
        dropAnswer();
        if(codeHash!==undefined)storage.kv.put(ANSWER_KEY,{requestId:id,codeHash,config:replyConfig,
          expiresAt:createdAt+CODE_TTL_MS,deleteAt:createdAt+ANSWER_KEEP_MS,answer:null});
        return {kind:"won",ledger:write(next,createdAt,replyConfig)};
      };
      // With a code, the claim and its deletion alarm commit together or not at
      // all: a failed alarm leaves the ID unclaimed and nothing sent.
      const out=codeHash===undefined?storage.transactionSync(decide):await storage.transaction(async txn=>{
        const r=decide();if(r.kind==="won")await txn.setAlarm(createdAt+ANSWER_KEEP_MS);return r;
      });
      // No external call until atomic durable claim acknowledged. Sync failure
      // remains ambiguous at caller, never a retry or reset.
      await storage.sync();return out;
    },
    // The one decision per won claim, made before anything leaves: turn =
    // {startedAt,turns} hands it to the open session, null starts a new task.
    // false = no task start left today.
    route(k,id,digest,turn){
      authorized(k);return storage.transactionSync(()=>{
        const l=load(),r=l.current;
        if(r?.id!==id||r.digest!==digest||r.state!=="pending"||r.routed===true)throw Error("stale receipt");
        if(turn===null&&l.starts.length>=STARTS_CAP)return false;
        storage.kv.put(LEDGER_KEY,{...l,...(turn===null?{starts:[...l.starts,r.createdAt]}:{}),
          current:{...r,routed:true,...(turn===null?{}:turn)}});
        return true;
      });
    },
    current:()=>load().current,
    // The current question's slot, whether it still waits for an answer or has one.
    slot(config){
      const slot=storage.kv.get(ANSWER_KEY),record=load().current;
      if(slot===undefined||slot.requestId!==record?.id||!sameDigest(slot.config,config))return null;
      return {codeHash:slot.codeHash,record,answeredAt:slot.answer?.at??null,
        waiting:slot.answer===null&&codeOpen(slot,config,Math.max(now(),load().highWater))};
    },
    async finish(k,id,digest,value,t,config=null){
      authorized(k);if(!validId(id)||!digestOk(digest)||!STATES.has(value?.state)||
        value.state==="pending")throw Error("invalid terminal");
      const clean=value.state==="launched"?
        {state:value.state,sessionId:value.sessionId,sessionUrl:value.sessionUrl}:{state:value.state};
      const out=storage.transactionSync(()=>{
        const l=compact(load(),t),r=l.current;
        if(r?.id!==id||r.digest!==digest||r.state!=="pending")throw Error("stale receipt");
        const current=validateRecord({...r,...clean});
        // Definitely never started, so nothing sent under its code can be
        // Claude's answer: drop code and answer. Unknown keeps waiting.
        if(clean.state==="rejected")dropAnswer();
        return write({...l,current},t,config);
      });
      await storage.sync();return out;
    },
    // First valid answer wins. Every refusal returns the same value.
    // Time is this object's own, read inside the transaction and again after the
    // alarm is set: neither the caller's clock nor a delay on the way counts.
    async submit(codeHash,text,authorizedUntil,config,onAccepted){
      if(!digestOk(codeHash)||!digestOk(config)||!validAnswer(text)||
        (authorizedUntil!==null&&!time(authorizedUntil)))return {accepted:false};
      // The answer and its deletion alarm commit together, or neither does.
      let record=null;
      const accepted=await storage.transaction(async txn=>{
        const slot=storage.kv.get(ANSWER_KEY);
        if(slot===undefined)return false;
        const l=load(),clock=()=>Math.max(now(),l.highWater),t=clock();
        const live=at=>codeOpen(slot,config,at)&&(authorizedUntil===null||at<authorizedUntil);
        if(!sameDigest(slot.codeHash,codeHash)||slot.answer!==null||slot.requestId!==l.current?.id||
          !live(t))return false;
        const until=t+ANSWER_KEEP_MS;
        storage.kv.put(ANSWER_KEY,{...slot,deleteAt:until,answer:{text,at:t}});
        await txn.setAlarm(until);
        if(!live(clock()))throw EXPIRED;
        record=l.current;return true;
      }).catch(e=>{if(e===EXPIRED)return false;throw e;});
      if(!accepted)return {accepted:false};
      onAccepted?.(record);
      await storage.sync();return {accepted:true};
    }
  });
}
const response=(status,body)=>({status,body:{version:2,feature:"claude-test-a",...body}});
const unavailable=()=>response(503,{available:false});
const denied=()=>response(403,{available:false});
export function createQuestionLauncher({origin,ownerKey,verifyOwner,configured,
  store,digestQuestion,dispatchQuestion,now,issueCode,pendingMs=30_000,visibleMs=86_400_000}){
  if(typeof origin!=="string"||!/^https:\/\/[a-z0-9.-]+$(?![\s\S])/.test(origin)||
    typeof ownerKey!=="string"||!ownerKey||[verifyOwner,configured,digestQuestion,
      dispatchQuestion,now,store?.read,store?.claim,store?.finish].some(x=>typeof x!=="function")||(issueCode!==undefined&&typeof issueCode!=="function")||
    !time(pendingMs)||pendingMs<=0||!time(visibleMs)||visibleMs<=pendingMs)
    throw Error("invalid launcher");
  async function access(req){
    try{const a=await verifyOwner(req),t=now();
      return time(t)&&a?.verified===true&&a?.human===true&&a.ownerKey===ownerKey&&
        time(a.expiresAt)&&a.expiresAt>t;}catch{return false;}
  }
  async function enabled(){try{return await configured()===true;}catch{return false;}}
  async function expose(req,l,code=200,extra={}){
    try{if(!await access(req)||!await enabled())return denied();
      return response(code,{...projection(l,now(),issueCode!==undefined),...extra});}
    catch{return unavailable();}
  }
  return async function handle(req){
    const status=req?.path==="/api/claude-test-a/status",launch=req?.path==="/api/claude-test-a/launch";
    if(!status&&!launch)return response(404,{available:false});
    if((status&&req.method!=="GET")||(launch&&req.method!=="POST"))return response(405,{available:false});
    if(!await access(req))return denied();
    if(!await enabled())return unavailable();
    if(req.fetchSite==="cross-site"||(req.origin!=null&&req.origin!==origin))return denied();
    // Only the plain status says whether a follow-up would reach the same Claude
    // session. Refusals keep their closed set of fields, which pages check.
    if(status){try{const l=await store.read(ownerKey,now());
      return expose(req,l,200,issueCode===undefined?{}:{conversation:{open:l?.open===true}});}catch{return unavailable();}}
    if(req.origin!==origin||req.contentType!=="application/json")return denied();
    const b=req.body,keys=b&&typeof b==="object"&&!Array.isArray(b)?Reflect.ownKeys(b):[];
    const allowedKeys=new Set(["version","requestId","text","acknowledgesUnknown","observed","acknowledgesAnswer","newConversation"]);
    if(keys.length<3||keys.some(k=>!allowedKeys.has(k))||!Object.hasOwn(b,"version")||b.version!==2||
      !Object.hasOwn(b,"requestId")||!validId(b.requestId)||!Object.hasOwn(b,"text")||typeof b.text!=="string"||
      (Object.hasOwn(b,"acknowledgesUnknown")&&(!validId(b.acknowledgesUnknown)||b.acknowledgesUnknown===b.requestId))||
      (Object.hasOwn(b,"newConversation")&&b.newConversation!==true)||
      (Object.hasOwn(b,"observed")&&!observationOk(b.observed))||
      (Object.hasOwn(b,"acknowledgesAnswer")&&!answerAckOk(b.acknowledgesAnswer,b.observed)))
      return response(400,{available:true,error:"invalid-request"});
    if(b.text.length>QUESTION_MAX)return response(400,{available:true,error:"question-too-long"});
    if(!validQuestion(b.text))return response(400,{available:true,error:"invalid-request"});
    const id=b.requestId,text=b.text,ack=b.acknowledgesUnknown??null,observed=b.observed,answerAck=b.acknowledgesAnswer??null,fresh=b.newConversation===true;
    let digest,claim,issued;
    try{
      digest=await digestQuestion(id,text);
      if(!digestOk(digest))return unavailable();
      if(!await access(req)||!await enabled())return denied();
      const t=now();
      if(!time(t)||!time(t+visibleMs))return unavailable();
      // Issued with the claim; only a winning claim stores the hash and sends
      // the code. Any other outcome simply forgets it.
      issued=await issueCode?.();
      claim=await store.claim(ownerKey,{id,digest,ack,observed,answerAck,createdAt:t,
        pendingUntil:t+pendingMs,visibleUntil:t+visibleMs,...(issued?{codeHash:issued.codeHash,replyConfig:issued.replyConfig,fresh}:{})});
      if(claim?.kind==="existing")return expose(req,claim.ledger);
      if(claim?.kind==="clock-ahead"){
        if(!await access(req)||!await enabled())return denied();
        return response(400,{available:true,error:"request-clock-ahead",requestId:id});
      }
      if(claim?.kind==="precondition-required"||claim?.kind==="observation-stale"||claim?.kind==="answer-ack-required")
        return expose(req,claim.ledger,409,{error:claim.kind==="precondition-required"?"launch-precondition-required":
          claim.kind==="observation-stale"?"launch-observation-stale":"answer-ack-required",requestId:id});
      if(claim?.kind==="conflict")return expose(req,claim.ledger,409,{error:"receipt-conflict"});
      if(claim?.kind==="cap")return expose(req,claim.ledger,409,{error:"pilot-cap-reached",canSubmit:false});
      if(claim?.kind!=="won"||claim.ledger?.current?.id!==id||
        claim.ledger.current.digest!==digest||effective(claim.ledger.current,now())!=="pending")
        return unavailable();
    }catch{return unavailable();}
    let result={state:"rejected"};
    if(await access(req)&&await enabled()&&now()<claim.ledger.current.pendingUntil){
      try{result=providerResult(await (issued?dispatchQuestion(text,issued.code,{id,digest,fresh,pendingUntil:claim.ledger.current.pendingUntil}):dispatchQuestion(text)));}catch{result={state:"unknown"};}
    }
    try{
      const l=await store.finish(ownerKey,id,digest,result,now());
      if(l?.current?.id!==id||l.current.state!==result.state)return unavailable();
      return expose(req,l);
    }catch{return unavailable();}
  };
}
