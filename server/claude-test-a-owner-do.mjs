// Private candidate fixed SQLite-backed v2 question ledger. No network,
// scheduler, reset or per-subject namespace. Actual migration is review gated.
import {DurableObject} from "cloudflare:workers";
import {createQuestionStore,purgeAnswer,reconcileAnswer,validQuestion} from "./claude-test-a-offline.mjs";
import {createConversation} from "./claude-test-a-conversation.mjs";
import {createFailureLimit,readReplyConfig,replyFingerprintText,sameDigest,validCode} from "./claude-test-a-reply.mjs";
import {ownerKeyFor} from "./claude-test-a-worker.mjs";
import {FIXED_DO_NAME,readTestAConfig,trimConfig} from "./claude-test-a-entry-core.mjs";
const unavailable=()=>Error("private Test A unavailable");
// Left of the claim's pending time for starting a task after a handover fails.
const START_RESERVE_MS=8_000;
const sha256=async text=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text))),
  b=>b.toString(16).padStart(2,"0")).join("");
// The platform may log what a call throws, so nothing but this fixed text leaves.
const guarded=async fn=>{try{return await fn();}catch{throw unavailable();}};
export class CrewWardTestAOwner extends DurableObject{
  #store;
  #env;
  #ctx;
  #reply;
  #codeFailures=createFailureLimit();
  #conversation;
  #now;
  // The platform passes only ctx and env. The rest is for tests; no setting or
  // request can reach it.
  constructor(ctx,env,now=()=>Date.now(),timings={}){
    super(ctx,env);this.#env=env;this.#ctx=ctx;this.#now=now;
    this.#conversation=createConversation({now,timings});
    // Refused per call, not here: an alarm may start this object without its
    // name or after settings were removed, and must still delete the answer.
    if(ctx?.id?.name!==FIXED_DO_NAME)return;
    const email=ownerKeyFor(trimConfig(env.CREWWARD_TEST_A_OWNER_EMAIL));
    if(!email)return;
    this.#store=sha256("crewward-test-a-owner\0"+email).then(key=>createQuestionStore(ctx.storage,key,now));
    this.#reply=this.#currentReply();
  }
  // This object's own deployed settings decide which codes are alive, not what
  // a request that started under other settings says. null = replies off.
  async #currentReply(){
    try{
      const main=readTestAConfig(this.#env,v=>new URL(v)),reply=readReplyConfig(this.#env,main);
      return reply?{mode:reply.mode,config:await sha256(replyFingerprintText(reply,main))}:null;
    }catch{return null;}
  }
  #allowed(){if(trimConfig(this.#env.CREWWARD_TEST_A_ENABLED)!=="true"||!this.#store)throw unavailable();}
  // Best effort: overdue text is hidden by its time even if this fails, and the
  // next access tries again.
  async #open(){
    this.#allowed();
    const reply=await this.#reply,config=reply?.config??null;
    try{await reconcileAnswer(this.#ctx.storage,Date.now(),config);}catch{}
    return {store:await this.#store,mode:reply?.mode,config};
  }
  async read(key,t){return guarded(async()=>{const {store,config}=await this.#open();return this.#view(await store.read(key,t,config));});}
  async claim(key,value){return guarded(async()=>{
    const {store,config}=await this.#open();
    if((value?.replyConfig??null)!==config)throw unavailable();
    const canContinue=config!==null&&value.fresh!==true&&this.#conversation.state().canContinue;
    const r=await store.claim(key,{...value,canContinue});
    return {...r,ledger:this.#view(r.ledger)};
  });}
  async finish(key,id,digest,value,t){return guarded(async()=>{const {store,config}=await this.#open();const l=await store.finish(key,id,digest,value,t,config);
    this.#conversation.launched(id,l.current);return this.#view(l);});}
  async submit(codeHash,text,authorizedUntil,config){return guarded(async()=>{
    const own=await this.#open();
    const ok=own.config!==null&&config===own.config&&(own.mode==="key"||Number.isSafeInteger(authorizedUntil));
    const r=ok?await own.store.submit(codeHash,text,authorizedUntil,own.config,
      // The stored launch may have settled, or a new question won, meanwhile.
      record=>{const l=own.store.current();if(l.id===record.id)this.#conversation.answered(codeHash,l);}):{accepted:false};
    return r.accepted?r:{accepted:false,limited:this.#codeFailures.exceeded(Date.now())};
  });}
  // The session that answered codeHash waits here for the owner's next question.
  async next(codeHash,authorizedUntil,config){return guarded(async()=>{
    const {store,mode,config:own}=await this.#open();
    const ok=own!==null&&config===own&&(authorizedUntil===null?mode==="key":Number.isSafeInteger(authorizedUntil)&&this.#now()<authorizedUntil);
    const r=ok?await this.#conversation.next(codeHash,{until:authorizedUntil,
      rebuild:hash=>{const s=store.slot(own);return s&&s.answeredAt!==null&&sameDigest(s.codeHash,hash)?s:null;},
      stillOpen:id=>{const s=store.slot(own);return s?.record.id===id&&s.waiting;}}):null;
    return r??{accepted:false,limited:this.#codeFailures.exceeded(Date.now())};
  });}
  // Called once, after this question won its claim: give it to the waiting
  // session, or say that a new task may start.
  async handover(key,{id,digest,text,code,fresh},config){return guarded(async()=>{
    const {store,config:own}=await this.#open();
    if(own===null||config!==own||!validQuestion(text)||!validCode(code))throw unavailable();
    const hash=await sha256(code),slot=store.slot(own);
    if(slot?.record.id!==id||!sameDigest(slot.codeHash,hash))throw unavailable();
    const r=await this.#conversation.handover({id,text,code,hash},{fresh:fresh===true,
      until:slot.record.pendingUntil-START_RESERVE_MS,commit:turn=>store.route(key,id,digest,turn)});
    return r.delivered?r:{delivered:false,mayStart:store.route(key,id,digest,null)};
  });}
  // A thrown storage error makes the runtime retry the alarm.
  async alarm(){return guarded(async()=>{
    const again=purgeAnswer(this.#ctx.storage,Date.now());
    if(again!==null)await this.#ctx.storage.setAlarm(again);
    await this.#ctx.storage.sync();
  });}
  #view(ledger){return {...ledger,...this.#conversation.state()};}
  async fetch(){return new Response(null,{status:404,headers:{"cache-control":"no-store"}});}
}
