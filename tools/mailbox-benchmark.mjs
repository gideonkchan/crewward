#!/usr/bin/env node
import {createAdminAgentSlots} from "../fixtures/admin-agent-slot-fixture.mjs";
// Offline measurement only. This file is not imported by the browser build.
import {strict as assert} from 'node:assert';
import {mock} from 'node:test';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {mountAdminEntry} from '../site/admin-route.mjs';
import {checkAdminCode} from '../site/midas-admin.mjs';
import {createAdminMailboxSession} from '../site/midas-mailbox.mjs';

const epoch=Date.parse('2026-12-22T12:00:00Z');
const endpoint='https://www.midasapp.ai/api/site-data/synthetic_benchmark';
const adminToken='synthetic.fixture.staff';
const event={preventDefault(){}};
const settle=()=>new Promise(resolve=>setImmediate(resolve));

function element(){
  return {listeners:{},hidden:false,value:'',textContent:'',focus(){},querySelector(){},
    addEventListener(type,fn){this.listeners[type]=fn;},
    set innerHTML(_){assert.fail('Synthetic mailbox must render safe text');}};
}
function view(){
  const controls=Object.fromEntries(
    ['status','exchange','question','answer','sent','replied','refresh','form','input','send','clear','confirm','cancel']
    .map(name=>[name,element()]));
  const admin=Object.fromEntries(['back','form','code','submit','end','status'].map(name=>[name,element()]));
  const area={hidden:true,querySelector:sel=>controls[sel.slice(14,-1)]};
  const slots=createAdminAgentSlots(area);
  const panel={querySelector:sel=>sel==='[data-mailbox]'?area:sel==='[data-private-desk]'?slots.desk:sel==='[data-admin-agent-home]'?slots.home:admin[sel.slice(12,-1)]};
  const doc={hidden:false,getElementById:()=>null,querySelector:()=>panel,
    addEventListener(type,fn){((this.listeners??={})[type]??=[]).push(fn);},
    dispatch(type){for(const fn of this.listeners?.[type]??[])fn();},
    querySelectorAll:()=>[{getAttribute:()=>endpoint}]};
  return {area,doc,controls,admin,slots};
}
function testMailbox({computeDelayMs=20_000,expiresMs=300_000,firstAsk='ok'}={}){
  const ui=view();
  const trace=[];
  let current, first=true;
  const accepted=new Set(), askAttempts=[];
  const epochMs=Date.now();
  const record=(type)=>trace.push({atMs:Date.now()-epochMs,type});
  const send=async(url,options)=>{
    assert.equal(url,endpoint+'/crewward-mailbox');
    assert.equal(options.credentials,'omit');
    assert.equal(options.redirect,'error');
    assert.equal(Object.hasOwn(options.headers,'X-CrewWard-Owner-Proof'),false);
    if(options.method==='GET'){
      record('mailboxRead');
      if(!current)return Response.json({enabled:true,state:'empty'});
      const {question,expectedReply,receipt,askedAt,computedAtMs}=current;
      const state={enabled:true,state:'waiting',receipt,question,askedAt};
      return Response.json(Date.now()>=computedAtMs?{
        ...state,state:'answered',answer:expectedReply,answeredAt:new Date(computedAtMs).toISOString(),
      }:state);
    }
    const body=JSON.parse(options.body);
    if(body.action==='clear'){
      record('mailboxClear');
      assert.equal(body.receipt,current?.receipt);
      current=undefined;
      return Response.json({enabled:true,state:'empty'});
    }
    assert.equal(body.action,'ask');
    record('mailboxPost');
    askAttempts.push(body); // fixture only, neither exported nor printed
    const isFirst=first;first=false;
    if(isFirst&&firstAsk==='lost-before-accept')return new Response(null,{status:503});
    if(!accepted.has(body.idempotencyKey)){
      accepted.add(body.idempotencyKey);
      current={receipt:'synthetic-benchmark-receipt-'+accepted.size,question:body.question,
        expectedReply:'Synthetic reply '+accepted.size,askedAt:new Date(Date.now()).toISOString(),
        computedAtMs:Date.now()+computeDelayMs};
    }
    if(isFirst&&firstAsk==='lost-after-accept')return new Response(null,{status:503});
    return Response.json({enabled:true,state:'waiting',receipt:current.receipt,
      askedAt:current.askedAt,question:current.question});
  };
  mountAdminEntry(ui.doc,new URL('https://crew.example/admin'),(meta,password,_send,receive)=>
    checkAdminCode(meta,password,async(url,opts)=>{
      assert.equal(url,endpoint+'/session');assert.equal(opts.method,'POST');
      record('adminSignIn');
      return Response.json({role:'admin',token:adminToken,expiresInSeconds:expiresMs/1000});
    },receive),{
      mountDesk:ui.slots.mountDesk,connectMailbox:(meta,bearer)=>createAdminMailboxSession(meta,bearer,send),
    });
  return {
    ...ui,trace,accepted,askAttempts,
    async open(){ui.admin.code.value='synthetic';await ui.admin.form.listeners.submit(event);ui.slots.select();},
    async ask(question){ui.controls.input.value=question;await ui.controls.form.listeners.submit(event);},
    async clear(){ui.controls.clear.listeners.click();await ui.controls.confirm.listeners.submit(event);},
    end(){ui.admin.end.listeners.click();},
  };
}
const count=(trace,key)=>trace.filter(x=>x.type===key).length;
function totals(trace){
  const types=['adminSignIn','ownerPairingFixture','mailboxRead','mailboxPost','mailboxClear'];
  return Object.fromEntries(types.map(k=>[k,count(trace,k)]));
}
export async function measureTransport(advance){
  const prompts=['Synthetic first question','Synthetic second question'];
  const pollTrace=[];
  const normal=testMailbox();
  try{
    await normal.open();
    for(let i=0;i<prompts.length;i++){
      const before=normal.trace.length;
      const at=Date.now();
      await normal.ask(prompts[i]);
      for(let n=0;n<50&&!normal.controls.answer.textContent;n++)await advance(1000);
      assert.equal(normal.controls.answer.textContent,'Synthetic reply '+(i+1));
      pollTrace.push({directFixtureReplyMs:20_000,crewVisibleReplyMs:Date.now()-at,
        addedVisibilityMs:Date.now()-at-20_000,mailboxReads:count(normal.trace.slice(before),'mailboxRead')});
      await normal.clear();
    }
  }finally{normal.end();}
  const idle=testMailbox(), answered=testMailbox({computeDelayMs:1000}), hidden=testMailbox();
  let emptyIdleMailReads,answeredIdleMailReads,hiddenPendingMailReads,resumeMailReads;
  try{
    await idle.open();let before=idle.trace.length;
    await advance(60_000);
    emptyIdleMailReads=count(idle.trace.slice(before),'mailboxRead');
  }finally{idle.end();}
  try{
    await answered.open();await answered.ask('Synthetic un-cleared reply');
    await advance(8000);
    assert.equal(answered.controls.answer.textContent,'Synthetic reply 1');
    const before=answered.trace.length;
    for(let i=0;i<4;i++)await advance(15_000);
    answeredIdleMailReads=count(answered.trace.slice(before),'mailboxRead');
  }finally{answered.end();}
  try{
    await hidden.open();await hidden.ask('Synthetic hidden tab');
    hidden.doc.hidden=true;hidden.doc.dispatch('visibilitychange');
    const before=hidden.trace.length;
    await advance(60_000);
    hiddenPendingMailReads=count(hidden.trace.slice(before),'mailboxRead');
    const prior=hidden.trace.length;hidden.doc.hidden=false;hidden.doc.dispatch('visibilitychange');
    await settle();
    resumeMailReads=count(hidden.trace.slice(prior),'mailboxRead');
    assert.equal(hidden.controls.answer.textContent,'Synthetic reply 1');
  }finally{hidden.end();}
  const retry=testMailbox({firstAsk:'lost-before-accept'});
  const ambiguous=testMailbox({firstAsk:'lost-after-accept'});
  const expiry=testMailbox({expiresMs:10_000,computeDelayMs:60_000});
  let deliberateRetry,lostAcknowledgement,localExpiry;
  try{
    await retry.open();await retry.ask('Synthetic retry');
    const before=retry.trace.length;
    await advance(20_000);
    const automaticPosts=count(retry.trace.slice(before),'mailboxPost');
    assert.equal(retry.askAttempts.length,1);
    await retry.ask('Synthetic retry');
    deliberateRetry={automaticPosts,totalPosts:retry.askAttempts.length,
      matchingIdempotencyTuple:JSON.stringify(retry.askAttempts[0])===JSON.stringify(retry.askAttempts[1]),
      fixtureAcceptedUniqueAsks:retry.accepted.size};
  }finally{retry.end();}
  try{
    await ambiguous.open();await ambiguous.ask('Synthetic accepted but response lost');
    const before=ambiguous.trace.length;
    await advance(30_000);
    await ambiguous.ask('Synthetic accepted but response lost');
    lostAcknowledgement={additionalPosts:count(ambiguous.trace.slice(before),'mailboxPost'),
      fixtureAcceptedUniqueAsks:ambiguous.accepted.size,questionHidden:ambiguous.controls.exchange.hidden};
  }finally{ambiguous.end();}
  try{
    await expiry.open();await expiry.ask('Synthetic slow reply');
    await advance(8000);await advance(2000);
    const before=expiry.trace.length;
    await advance(60_000);await expiry.ask('Synthetic post after expiry');
    localExpiry={additionalRequests:expiry.trace.length-before,signInShown:!expiry.admin.form.hidden,reconfirmShown:false,privateViewHidden:expiry.area.hidden};
  }finally{expiry.end();}

  const transport=totals(normal.trace);
  return {
    evidence:'offline fixture, not live quota, API timing or delivery proof',
    directBaseline:{identicalSyntheticPrompts:prompts.length,assumedOneModelInvocationPerPrompt:prompts.length,
      realProviderRequests:null,realUsage:null},
    crewWard:{transport,mailboxHttpRequests:transport.mailboxRead+transport.mailboxPost+transport.mailboxClear,
      fixtureAcceptedUniqueAsks:normal.accepted.size,
      assumedOneModelInvocationPerAcceptedAsk:normal.accepted.size,actualModelInvocations:0,actualQuotaDelta:null,
      visibilityPerTurn:pollTrace},
    idle:{emptyForegroundReadsIn60s:emptyIdleMailReads,answeredUnclearedForegroundReadsIn60s:answeredIdleMailReads,
      hiddenPendingReadsIn60s:hiddenPendingMailReads,visibleResumeReads:resumeMailReads},
    safety:{deliberateRetry,lostAcknowledgement,localExpiry},
  };
}

/** Quantization only; unknown competing usage and backend metering are not bounded by this helper. */
export function matchedUsage({directStart,directEnd,crewStart,crewEnd,meterStep}){
  const inputs=[directStart,directEnd,crewStart,crewEnd,meterStep];
  if(inputs.some(x=>typeof x!=='number'||!Number.isFinite(x)||x<0)||meterStep<=0||
    directStart>100||directEnd>100||crewStart>100||crewEnd>100)return {kind:'invalid'};
  const direct=directStart-directEnd,crew=crewStart-crewEnd;
  if(crew<0||direct<meterStep)return {kind:'insufficient',direct,crew};
  const pointPercent=100*(crew-direct)/direct;
  if(direct<=meterStep)return {kind:'insufficient',direct,crew,pointPercent};
  // Each pair of readings can be off by one display step in total.
  const lowerPercent=100*(Math.max(0,crew-meterStep)/(direct+meterStep)-1);
  const upperPercent=100*((crew+meterStep)/(direct-meterStep)-1);
  const verdict=upperPercent<=5?'compatible-with-target':lowerPercent>5?'above-target':'unresolved';
  return {kind:'screening-only',direct,crew,pointPercent,lowerPercent,upperPercent,verdict};
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  mock.timers.enable({apis:['Date','setTimeout'],now:epoch});
  try{
    const report=await measureTransport(async ms=>{mock.timers.tick(ms);await settle();});
    console.log(JSON.stringify(report,null,2));
  }finally{mock.timers.reset();}
}
