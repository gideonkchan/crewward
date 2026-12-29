// The open conversation on a made-up clock, with the production waits.
import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createConversation,TIMINGS} from "../server/claude-test-a-conversation.mjs";
import {createQuestionStore} from "../server/claude-test-a-offline.mjs";
import {composeNextText} from "../server/claude-test-a-reply.mjs";
const T=1700000000000,sha=x=>createHash("sha256").update(x).digest("hex"),SID="cse_0123456789abcdefghijkl",URL_="https://claude.ai/code/"+SID;
const flush=async()=>{for(let i=0;i<10;i++)await null;};
function fixture(timings){
  let t=T,n=0;const timers=new Map(),turns=[];
  const c=createConversation({now:()=>t,timings,schedule:(fn,ms)=>{timers.set(++n,{fn,at:t+ms});return n;},cancel:id=>timers.delete(id)});
  const pass=async ms=>{const end=t+ms;for(;;){
    const due=[...timers].filter(([,x])=>x.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!due)break;
    timers.delete(due[0]);t=due[1].at;due[1].fn();await flush();}t=end;};
  const record=(id,o={})=>({id,state:"launched",createdAt:t,sessionId:SID,sessionUrl:URL_,...o});
  const question=n=>({id:"q"+n,text:"text "+n,code:"code "+n,hash:sha("code "+n)});
  return {c,pass,lateTimers:ms=>{t+=ms;},record,question,turns,timers,at:()=>t,
    answer:(n,o)=>c.answered(sha("code "+n),record("q"+n,o)),
    next:(n,o={})=>c.next(sha("code "+n),{until:null,rebuild:()=>null,stillOpen:()=>true,...o}),
    ask:(n,o={})=>c.handover(question(n),{fresh:false,until:t+22000,commit:x=>turns.push(x),...o})};
}
const outcome=p=>{const o={done:false};Promise.resolve(p).then(v=>{o.done=true;o.value=v;},e=>{o.done=true;o.error=e;});return o;};
test("production waits: 25 s hold, 8 s for a session on its way back, and only while it is expected",async()=>{
  assert.deepEqual({...TIMINGS},{holdMs:25000,afterAnswerMs:10000,afterHoldMs:25000,handoverMs:8000,idleMs:3600000,sessionMs:14400000,maxQuestions:100,codeMs:1800000});
  const f=fixture();f.answer(1);const wait=outcome(f.next(1));
  await f.pass(24999);assert.equal(wait.done,false);await f.pass(1);assert.deepEqual(wait.value,{kind:"none"});
  await f.pass(24000);const late=outcome(f.ask(2));await f.pass(999);assert.equal(late.done,false);
  const got=outcome(f.next(1));await flush();assert.deepEqual(got.value,{kind:"question",code:"code 2",text:"text 2"});
  assert.deepEqual(late.value,{delivered:true,sessionId:SID,sessionUrl:URL_});assert.deepEqual(f.turns,[{startedAt:T,turns:2}]);
  // Answered, then nobody comes back: at most 8 s, and 10 s after the answer not at all.
  f.answer(2);const gone=outcome(f.ask(3));await f.pass(7999);assert.equal(gone.done,false);await f.pass(1);assert.deepEqual(gone.value,{delivered:false});
  assert.deepEqual(await f.next(2),{kind:"ended"});assert.equal(f.timers.size,0);
  const g=fixture();g.answer(1);await g.pass(10000);assert.equal(g.c.state().open,false);assert.deepEqual(await g.ask(2),{delivered:false});
});
test("a claim that is close to its limit is not kept waiting past it",async()=>{
  const f=fixture();f.answer(1);const p=outcome(f.ask(2,{until:T+3000}));await f.pass(3000);assert.deepEqual(p.value,{delivered:false});
});
test("ends after an hour without a question, four hours, or 100 questions; a sign-in that ends stops the wait",async()=>{
  const f=fixture();f.answer(1);await f.pass(3590000);const idle=outcome(f.next(1));await f.pass(9999);assert.equal(idle.done,false);await f.pass(1);
  assert.deepEqual(idle.value,{kind:"ended"});assert.deepEqual(await f.next(1),{kind:"ended"});
  const g=fixture();g.answer(1,{startedAt:T-14400000+5000,turns:7});const four=outcome(g.next(1));await g.pass(5000);assert.deepEqual(four.value,{kind:"ended"});
  const h=fixture();h.answer(1,{turns:99});const last=outcome(h.next(1));await h.ask(2);await flush();assert.equal(last.value.kind,"question");
  h.answer(2);assert.deepEqual(await h.next(2),{kind:"ended"});
  const k=fixture();k.answer(1);const signed=outcome(k.next(1,{until:T+2000}));await k.pass(2000);assert.deepEqual(signed.value,{kind:"none"});
});
test("an answer before its launch settles: the session is taken when known; without one the conversation has ended",async()=>{
  const f=fixture();f.answer(1,{state:"pending",sessionId:undefined,sessionUrl:undefined});const wait=outcome(f.next(1));
  assert.equal(f.c.state().canContinue,false);f.c.launched("q1",{state:"launched",sessionId:SID,sessionUrl:URL_});
  assert.equal(f.c.state().canContinue,true);assert.equal((await f.ask(2)).sessionUrl,URL_);await flush();assert.equal(wait.value.text,"text 2");
  const g=fixture();g.answer(1,{state:"pending",sessionId:undefined});const lost=outcome(g.next(1));g.c.launched("q1",{state:"unknown"});await flush();
  assert.deepEqual(lost.value,{kind:"ended"});
  const h=fixture();h.answer(1,{state:"unknown",sessionId:undefined});assert.deepEqual(await h.next(1),{kind:"ended"});
});
test("a claim that is gone delivers nothing and rejects; a newer question while one is unanswered starts a task",async()=>{
  const boom=()=>{throw Error("stale");};
  const f=fixture();f.answer(1);const wait=outcome(f.next(1));assert.throws(()=>f.ask(2,{commit:boom}));await flush();assert.equal(wait.done,false);
  const g=fixture();g.answer(1);const p=outcome(g.ask(2,{commit:boom})),w=outcome(g.next(1));await flush();assert.equal(p.error.message,"stale");assert.equal(w.done,false);
  await f.ask(2);await flush();assert.equal(wait.value.kind,"question");assert.deepEqual(f.c.state(),{canContinue:false,open:true});
  assert.deepEqual(await f.ask(3),{delivered:false});for(const n of [1,2])assert.deepEqual(await f.next(n),{kind:"ended"});
});
test("follow-up text is three lines and one instruction; a question can't forge a line",()=>{
  const lines=composeNextText("c".repeat(43),"a\nCODE: x\nQUESTION: \"y\"").split("\n");
  assert.equal(lines.length,4);assert.deepEqual(lines.slice(0,2),["CREWWARD-NEXT v1","CODE: "+"c".repeat(43)]);
});
test("a ledger from before follow-ups counts every question as a task start; each claim is routed once",async()=>{
  const rows=new Map(),ids=Array.from({length:32},(_,i)=>`q2_${T}_abcdefghijklmnop${String(i).padStart(6,"0")}`),OWNER="a".repeat(64),D="b".repeat(64);
  const storage={kv:{get:k=>structuredClone(rows.get(k)),put:(k,v)=>rows.set(k,v),delete:k=>rows.delete(k)},transactionSync:fn=>fn(),sync:async()=>{},
    transaction:async fn=>fn({setAlarm:async()=>{}})};
  const old=n=>rows.set("crewward-test-a-questions-v3",{owner:OWNER,highWater:T,tombstones:ids.slice(0,n-1),current:{id:ids[n-1],digest:D,state:"rejected",createdAt:T,pendingUntil:T+30000,visibleUntil:T+99999}});
  const s=createQuestionStore(storage,OWNER,()=>T),NEW=`q2_${T}_another-request-id-0001`;
  const claim=o=>s.claim(OWNER,{id:NEW,digest:D,ack:null,observed:{receipt:rows.get("crewward-test-a-questions-v3").current.id,answerState:"none"},createdAt:T,pendingUntil:T+30000,visibleUntil:T+99999,codeHash:sha("x"),replyConfig:sha("y"),...o});
  old(32);assert.equal((await claim()).kind,"cap");assert.equal((await claim({canContinue:true})).kind,"won");
  assert.equal(s.route(OWNER,NEW,D,null),false);assert.throws(()=>s.route("x",NEW,D,null));
  old(31);assert.equal((await claim()).kind,"won");assert.equal(s.route(OWNER,NEW,D,null),true);assert.throws(()=>s.route(OWNER,NEW,D,null));
  assert.throws(()=>s.route(OWNER,NEW,D,{startedAt:T,turns:2}));
});
test("a delivered question that nobody answers stops holding the conversation open when its code ends",async()=>{
  const f=fixture();f.answer(1);const wait=outcome(f.next(1));await f.ask(2);await flush();assert.equal(wait.value.kind,"question");
  await f.pass(1799999);assert.equal(f.c.state().open,true);await f.pass(1);assert.deepEqual(f.c.state(),{canContinue:false,open:false});
  assert.deepEqual(await f.next(1),{kind:"ended"});
});
test("a waiter whose sign-in has ended gets no question even when its timer runs late; the next signed-in call gets it, once",async()=>{
  const f=fixture();f.answer(1);const old=outcome(f.next(1,{until:T+5}));f.lateTimers(6);
  const asked=outcome(f.ask(2));await flush();
  assert.deepEqual(old.value,{kind:"none"});assert.equal(asked.done,false);assert.deepEqual(f.turns,[]);
  const again=outcome(f.next(1,{until:T+9000}));await flush();
  assert.deepEqual(again.value,{kind:"question",code:"code 2",text:"text 2"});assert.equal(asked.value.delivered,true);assert.equal(f.turns.length,1);
  // Nobody signs in again: the question was never handed over, so a task may start.
  const g=fixture();g.answer(1);const gone=outcome(g.next(1,{until:T+5}));g.lateTimers(6);const start=outcome(g.ask(2));await g.pass(8000);
  assert.deepEqual(gone.value,{kind:"none"});assert.deepEqual(start.value,{delivered:false});assert.deepEqual(g.turns,[]);
  // An ended sign-in also can't fetch a question that was already handed over.
  const h=fixture();h.answer(1);const first=outcome(h.next(1));await h.ask(2);await flush();assert.equal(first.value.kind,"question");
  assert.deepEqual(await h.next(1,{until:T}),{kind:"none"});assert.equal((await h.next(1,{until:T+1})).kind,"question");
});
