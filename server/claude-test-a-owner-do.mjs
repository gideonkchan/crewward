// Private candidate fixed SQLite-backed v2 question ledger. No network,
// scheduler, reset or per-subject namespace. Actual migration is review gated.
import {DurableObject} from "cloudflare:workers";
import {createQuestionStore,purgeAnswer,reconcileAnswer} from "./claude-test-a-offline.mjs";
import {createFailureLimit,readReplyConfig,replyFingerprintText} from "./claude-test-a-reply.mjs";
import {ownerKeyFor} from "./claude-test-a-worker.mjs";
import {FIXED_DO_NAME,readTestAConfig,trimConfig} from "./claude-test-a-entry-core.mjs";
const unavailable=()=>Error("private Test A unavailable");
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
  constructor(ctx,env,now=()=>Date.now()){
    super(ctx,env);this.#env=env;this.#ctx=ctx;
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
  async read(key,t){return guarded(async()=>{const {store,config}=await this.#open();return store.read(key,t,config);});}
  async claim(key,value){return guarded(async()=>{
    const {store,config}=await this.#open();
    if((value?.replyConfig??null)!==config)throw unavailable();
    return store.claim(key,value);
  });}
  async finish(key,id,digest,value,t){return guarded(async()=>{const {store,config}=await this.#open();return store.finish(key,id,digest,value,t,config);});}
  async submit(codeHash,text,authorizedUntil,config){return guarded(async()=>{
    const own=await this.#open();
    const ok=own.config!==null&&config===own.config&&(own.mode==="key"||Number.isSafeInteger(authorizedUntil));
    const r=ok?await own.store.submit(codeHash,text,authorizedUntil,own.config):{accepted:false};
    return r.accepted?r:{accepted:false,limited:this.#codeFailures.exceeded(Date.now())};
  });}
  // A thrown storage error makes the runtime retry the alarm.
  async alarm(){return guarded(async()=>{
    const again=purgeAnswer(this.#ctx.storage,Date.now());
    if(again!==null)await this.#ctx.storage.setAlarm(again);
    await this.#ctx.storage.sync();
  });}
  async fetch(){return new Response(null,{status:404,headers:{"cache-control":"no-store"}});}
}
