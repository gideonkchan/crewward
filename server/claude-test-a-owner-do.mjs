// Private candidate fixed SQLite-backed v2 question ledger. No network,
// scheduler, reset or per-subject namespace. Actual migration is review gated.
import {DurableObject} from "cloudflare:workers";
import {createQuestionStore} from "./claude-test-a-offline.mjs";
import {ownerKeyFor} from "./claude-test-a-worker.mjs";
import {FIXED_DO_NAME,trimConfig} from "./claude-test-a-entry-core.mjs";
export class CrewWardTestAOwner extends DurableObject{
  #store;
  #env;
  constructor(ctx,env){
    super(ctx,env);this.#env=env;
    if(ctx?.id?.name!==FIXED_DO_NAME)throw Error("private Test A unavailable");
    const email=ownerKeyFor(trimConfig(env.CREWWARD_TEST_A_OWNER_EMAIL));
    if(!email)throw Error("private Test A unavailable");
    this.#store=crypto.subtle.digest("SHA-256",new TextEncoder().encode("crewward-test-a-owner\0"+email)).then(bytes=>createQuestionStore(ctx.storage,Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("")));
  }
  #allowed(){if(trimConfig(this.#env.CREWWARD_TEST_A_ENABLED)!=="true")throw Error("private Test A unavailable");}
  async read(key,t){this.#allowed();return (await this.#store).read(key,t);}
  async claim(key,value){this.#allowed();return (await this.#store).claim(key,value);}
  async finish(key,id,digest,value,t){this.#allowed();return (await this.#store).finish(key,id,digest,value,t);}
  async fetch(){return new Response(null,{status:404,headers:{"cache-control":"no-store"}});}
}
