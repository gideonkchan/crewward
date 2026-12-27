import {createAdminAgentSlots} from '../fixtures/admin-agent-slot-fixture.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {createMailboxSession,createAdminMailboxSession,mailboxState,mailboxUrl} from '../site/midas-mailbox.mjs';
import {mountAdminEntry} from '../site/admin-route.mjs';
import {mountMailboxView} from '../site/mailbox-view.mjs';

const META='https://www.midasapp.ai/api/site-data/synthetic_key';
const STAFF='synthetic.staff.bearer';
const OWNER='synthetic.owner.proof';
const RECEIPT='1234abcd-0000-4000-8000-123456789abc';
const ID='1234abcd-0000-4000-8000-123456789abd';
const Q='<img src=x> synthetic question';
const R='<script>synthetic reply</script>';
const TIME='2026-12-16T23:57:00Z';
const REQUESTED=Date.parse('2026-12-16T23:56:59.000Z');
const END='2026-12-16T23:58:00Z';
const empty={enabled:true,state:'empty'};
const waiting={enabled:true,state:'waiting',receipt:RECEIPT,question:Q,askedAt:TIME};
const answered={...waiting,state:'answered',answer:R,answeredAt:END};
const ok = data => Response.json(data);
const denied = status => new Response(null,{status});
const event={preventDefault(){}};

test('mailbox requires endpoint scope and both credentials; never probes with only the admin bearer', async () => {
  for (const [meta,staff,owner] of [[META,STAFF,null], [META,null,OWNER],
      [META,STAFF,'first line\r\nsecond line'],['https://attacker.test/api/site-data/synthetic_key',STAFF,OWNER]]) {
    let called = false;
    const s=createMailboxSession(meta,staff,owner,async () => {called=true;return ok(empty);});
    assert.equal((await s.read()).kind,'disabled');
    assert.equal(called,false);
  }
  assert.equal(mailboxUrl(META),META+'/crewward-mailbox');
  for(const m of [META+'?token=x',META+'#token=x',META+'/',META.replace('www.','elsewhere.'),'http://www.midasapp.ai/api/site-data/synthetic_key'])
    assert.equal(mailboxUrl(m),null);
});

test('only enabled, bounded, well-formed authorized states are recognized', async () => {
  assert.deepEqual(mailboxState(empty),{state:'empty'});
  assert.deepEqual(mailboxState(waiting),{state:'waiting',receipt:RECEIPT,question:Q,askedAt:TIME});
  assert.deepEqual(mailboxState(answered),{state:'answered',receipt:RECEIPT,question:Q,askedAt:TIME,answer:R,answeredAt:END});
  for(const v of [null,['answered'],{state:'empty'},{...answered,enabled:false},{...answered,receipt:'bad'},
      {...answered,askedAt:'tomorrow'},{...answered,answeredAt:'2026-12-15T23:58:00Z'},{...answered,answer:'x'.repeat(1801)}])
    assert.equal(mailboxState(v),null);
  const large=createMailboxSession(META,STAFF,OWNER,async()=>ok({...empty,padding:'x'.repeat(8192)}));
  assert.equal((await large.read()).kind,'unavailable');
});

test('credentials are request headers only; exact idempotency and clearing fields are sent', async () => {
  const calls=[];
  const s=createMailboxSession(META,STAFF,OWNER,async (url,opts)=>{
    const {method,headers,body,credentials,cache,redirect,referrerPolicy} = opts;
    assert.equal(url,META+'/crewward-mailbox');
    assert.deepEqual({credentials,cache,redirect,referrerPolicy},{
      credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'});
    assert.equal(headers.authorization,'Bearer '+STAFF);
    assert.equal(headers['X-CrewWard-Owner-Proof'],OWNER);
    assert.ok(!url.includes(STAFF)&&!url.includes(OWNER)&&!String(body).includes(STAFF)&&!String(body).includes(OWNER));
    calls.push([method,body&&JSON.parse(body)]);
    return ok(method==='GET'?answered:JSON.parse(body).action==='ask'?waiting:empty);
  });
  assert.equal((await s.read()).data.answer,R);
  await s.ask(Q,ID,REQUESTED);
  await s.clear(RECEIPT);
  assert.deepEqual(calls,[['GET',undefined],['POST',{action:'ask',question:Q,idempotencyKey:ID,requestedAt:REQUESTED}],
    ['POST',{action:'clear',receipt:RECEIPT}]]);
  assert.equal((await s.clear('bad')).kind,'invalid');
  assert.equal((await s.ask('',ID,REQUESTED)).kind,'invalid');
  assert.equal((await s.ask(Q,ID,TIME)).kind,'invalid');
  assert.equal((await s.ask(Q,ID,undefined)).kind,'invalid');
  assert.equal(calls.length,3);
});

test('a successful transport cannot fabricate an ask or clear receipt', async () => {
  const wrongQuestion = createMailboxSession(META,STAFF,OWNER,async()=>ok({...waiting,question:'different exchange'}));
  const stillCurrent = createMailboxSession(META,STAFF,OWNER,async()=>ok(answered));
  assert.equal((await wrongQuestion.ask(Q,ID,REQUESTED)).kind,'conflict');
  assert.equal((await stillCurrent.clear(RECEIPT)).kind,'conflict');
});

test('requests never overlap; sign-out cancels an in-flight receive even when fetch resolves late', async () => {
  let resolve, signal;
  const s=createMailboxSession(META,STAFF,OWNER,async (url,opts) => {
    signal=opts.signal;
    return await new Promise(r=>resolve=r);
  });
  const inflight=s.read();
  assert.equal((await s.read()).kind,'busy');
  assert.equal((await s.ask(Q,ID,REQUESTED)).kind,'busy');
  s.end();
  assert.equal(signal.aborted,true);
  resolve(ok(answered));
  assert.equal((await inflight).kind,'ended');
  assert.equal((await s.read()).kind,'disabled');
});

test('server denials and feature-off maps cannot leave a usable browser session', async () => {
  for(const [http,kind] of [[401,'denied'],[403,'denied'],[404,'disabled']]){
    const s=createMailboxSession(META,STAFF,OWNER,async()=>denied(http));
    assert.equal((await s.read()).kind,kind);
    assert.equal((await s.read()).kind,'disabled');
  }
});

function element() {
  let textValue='';
  return {handlers:{},focus(){},querySelector(){},addEventListener(k,fn){this.handlers[k]=fn;},
    set textContent(v){textValue=v;},get textContent(){return textValue;},
    set innerHTML(_){assert.fail('No mailbox text may be rendered via HTML');}};
}

function fixture() {
  const mailboxNames=['status','exchange','question','answer','sent','replied','reply-heading','refresh','form','input','send','clear','confirm','cancel'];
  const adminNames=['back','form','code','submit','end','status','pair'];
  const clearControl=Object.fromEntries(mailboxNames.map(k=>[k,element()]));
  const admin=Object.fromEntries(adminNames.map(k=>[k,element()]));
  const area={hidden:true,querySelector:s=>clearControl[s.slice(14,-1)]};
  const slots=createAdminAgentSlots(area);
  const panel={querySelector:s=>s==='[data-mailbox]'?area:s==='[data-private-desk]'?slots.desk:s==='[data-admin-agent-home]'?slots.home:admin[s.slice(12,-1)]};
  const doc={hidden:true,getElementById:()=>null,querySelector:()=>panel,querySelectorAll:()=>[{getAttribute:()=>META}]};
  return {doc,panel,area,ui:clearControl,admin,slots};
}

test('admin password without configured adapter never opens or checks a mailbox', async () => {
  const {doc,area,admin,slots}=fixture();
  let attempts=0;
  const check=async (_meta,_code,_fetch,receive)=>{
    attempts++;
    assert.equal(receive,undefined);
    return {kind:'accepted',expiresInSeconds:30};
  };
  mountAdminEntry(doc,new URL('https://crew.example/admin'),check,{mountDesk:slots.mountDesk});
  admin.code.value='synthetic-password';
  await admin.form.handlers.submit(event);
  assert.equal(attempts,1);
  assert.equal(area.hidden,true);
  assert.match(admin.status.textContent,/Live agent connections are not set up yet/);
  admin.end.handlers.click();
});

test('accepted password automatically checks enabled mailbox; 404 disables it', async () => {
 const {doc,area,ui,admin,slots}=fixture();let reads=0;
 mountAdminEntry(doc,new URL('https://crew.example/admin'),async (_m,_p,_f,receive)=>{receive(STAFF);return {kind:'accepted',expiresInSeconds:30};},{
   mountDesk:slots.mountDesk,connectMailbox:(m,t)=>createAdminMailboxSession(m,t,async (_url,opts)=>{reads++;assert.equal(Object.hasOwn(opts.headers,'X-CrewWard-Owner-Proof'),false);return denied(404);}),
 });
 admin.code.value='synthetic-password';await admin.form.handlers.submit(event);
 assert.equal(reads,1);assert.match(ui.status.textContent,/inbox is not available for this site/);assert.equal(ui.form.hidden,true);assert.equal(ui.exchange.hidden,true);
 ui.refresh.handlers.click();await new Promise(r=>setImmediate(r));assert.equal(reads,1);
 admin.end.handlers.click();assert.equal(area.hidden,true);
});
 
test('authorized view renders exact reply as data, clears only after explicit confirmation, erases content on revocation', async () => {
  const {doc,panel,area,ui}=fixture();
  const responses=[ok(empty),ok(waiting),ok(answered),ok(empty),ok(answered),denied(403)];
  const calls=[],states=[];
  const inbox=mountMailboxView(panel,doc,(m,t,o)=>createMailboxSession(m,t,o,async (url,opts)=>{
    calls.push(opts.body && JSON.parse(opts.body)); return responses.shift();
  }),{onState:v=>states.push(v)});
  await inbox.start(META,STAFF,OWNER);
  assert.equal(area.hidden,false);
  assert.equal(ui.form.hidden,false);
  ui.input.value=Q;
  await ui.form.handlers.submit(event);
  assert.match(ui.status.textContent,/Waiting/);
  assert.equal(ui['reply-heading'].hidden,true);
  assert.equal(ui.question.textContent,Q);
  await ui.refresh.handlers.click();
  // Click callback is non-blocking, so allow the bounded JSON reader to finish.
  await new Promise(r=>setImmediate(r));
  assert.equal(ui.answer.textContent,R);
  assert.equal(ui['reply-heading'].hidden,false);
  assert.equal(ui.replied.dateTime,END);
  const before=calls.length;
  ui.clear.handlers.click();
  assert.equal(calls.length,before);
  ui.cancel.handlers.click();
  assert.equal(calls.length,before);
  ui.clear.handlers.click();
  await ui.confirm.handlers.submit(event);
  assert.deepEqual(calls.at(-1),{action:'clear',receipt:RECEIPT});
  assert.equal(ui.question.textContent,'');
  assert.equal(ui['reply-heading'].hidden,true);
  ui.refresh.handlers.click();
  await new Promise(r=>setImmediate(r));
  assert.equal(ui.answer.textContent,R);
  ui.refresh.handlers.click();
  await new Promise(r=>setImmediate(r));
  assert.equal(ui.answer.textContent,'');
  assert.equal(ui.question.textContent,'');
  assert.equal(ui.exchange.hidden,true);
  assert.match(ui.status.textContent,/not verified/);
  assert.deepEqual(states,['checking','empty','checking','waiting','answered','checking','empty','answered','unavailable']);
  inbox.end();
  assert.equal(area.hidden,true);
});

test('uncertain ask performs a readback; deliberate same-session retry preserves the entire request', async () => {
  const {doc,panel,ui}=fixture();
  const steps=[ok(empty),denied(503),ok(empty),ok(waiting)];
  const calls=[];
  const inbox=mountMailboxView(panel,doc,(m,t,o)=>createMailboxSession(m,t,o,async (_url,opts)=>{
    calls.push({method:opts.method,body:opts.body && JSON.parse(opts.body)});
    return steps.shift();
  }));
  await inbox.start(META,STAFF,OWNER);
  ui.input.value=Q;
  await ui.form.handlers.submit(event);
  assert.deepEqual(calls.map(c=>c.method),['GET','POST','GET']);
  assert.match(ui.status.textContent,/Could not confirm the send. Retry the same question/);assert.doesNotMatch(ui.status.textContent,/HTTP status/);
  assert.equal(ui.input.disabled,true);
  assert.equal(ui.send.textContent,'Retry same question');
  await ui.form.handlers.submit(event);
  assert.deepEqual(calls[3],calls[1]);
  assert.equal(Number.isSafeInteger(calls[1].body.requestedAt),true);
  assert.match(ui.status.textContent,/Waiting/);
  assert.doesNotMatch(ui.status.textContent,/HTTP status/);
  inbox.end();
});

test('unconfirmed ask readback cannot display an exchange even if it has the same question', async () => {
  const {doc,panel,ui}=fixture();
  const steps=[ok(empty),denied(503),ok(waiting)];
  const calls=[];
  const inbox=mountMailboxView(panel,doc,(m,t,o)=>createMailboxSession(m,t,o,async (_url,opts)=>{
    calls.push(opts.method);
    return steps.shift();
  }));
  await inbox.start(META,STAFF,OWNER);
  ui.input.value=Q;
  await ui.form.handlers.submit(event);
  assert.deepEqual(calls,['GET','POST','GET']);
  assert.match(ui.status.textContent,/cannot confirm it belongs/);
  assert.equal(ui.question.textContent,'');
  assert.equal(ui.answer.textContent,'');
  assert.equal(ui.form.hidden,true);
  assert.equal(ui.exchange.hidden,true);
  inbox.end();
});


test('one acknowledged question survives repeated unavailable, empty and mismatched reads without resend', async () => {
  const {doc,panel,ui}=fixture();
  const steps=[ok(empty),ok(waiting),denied(503),denied(503),ok(empty),
    ok({...answered,receipt:ID,answer:'Unrelated reply'}),
    ok({...answered,question:'Different question'}),ok(answered)];
  const calls=[];
  const inbox=mountMailboxView(panel,doc,(m,t,o)=>createMailboxSession(m,t,o,async (_url,opts)=>{
    calls.push(opts.method);
    return steps.shift();
  }));
  await inbox.start(META,STAFF,OWNER);
  ui.input.value=Q;
  await ui.form.handlers.submit(event);
  assert.match(ui.status.textContent,/waiting/i);
  for (const expected of [/unavailable/,/unavailable/,/could not match/i,/could not match/i,/could not match/i]) {
    ui.refresh.handlers.click();
    await new Promise(r=>setImmediate(r));
    assert.match(ui.status.textContent,expected);
    assert.equal(ui.exchange.hidden,true);
    assert.equal(ui.form.hidden,true);
    assert.equal(ui.question.textContent,'');
    assert.equal(ui.answer.textContent,'');
    await ui.form.handlers.submit(event);
  }
  ui.refresh.handlers.click();
  await new Promise(r=>setImmediate(r));
  assert.equal(ui.question.textContent,Q);
  assert.equal(ui.answer.textContent,R);
  assert.deepEqual(calls,['GET','POST','GET','GET','GET','GET','GET','GET']);
  inbox.end();
});


test('an explicitly confirmed clear with a lost response can be reconciled by read-back', async () => {
  const {doc,panel,ui}=fixture();
  const steps=[ok(answered),denied(503),ok(empty)];
  const calls=[];
  const inbox=mountMailboxView(panel,doc,(m,t,o)=>createMailboxSession(m,t,o,async (_url,opts)=>{
    calls.push([opts.method,opts.body && JSON.parse(opts.body)]);
    return steps.shift();
  }));
  await inbox.start(META,STAFF,OWNER);
  ui.clear.handlers.click();
  await ui.confirm.handlers.submit(event);
  assert.equal(ui.form.hidden,true);
  ui.refresh.handlers.click();
  await new Promise(r=>setImmediate(r));
  assert.equal(ui.form.hidden,false);
  assert.deepEqual(calls,[['GET',undefined],['POST',{action:'clear',receipt:RECEIPT}],['GET',undefined]]);
  inbox.end();
});

test('automatic reads back off during an outage until the matching reply arrives', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const {doc,panel,ui}=fixture();
  doc.hidden=false;
  const steps=[ok(waiting),denied(503),denied(429),ok(answered)];
  const methods=[];
  const inbox=mountMailboxView(panel,doc,(m,staff,o)=>createMailboxSession(m,staff,o,async (_url,opts)=>{
    methods.push(opts.method);
    return steps.shift();
  }));
  await inbox.start(META,STAFF,OWNER);
  for (const delay of [8000,15000,30000]) {
    const count = methods.length;
    t.mock.timers.tick(delay - 1);
    assert.equal(methods.length,count);
    t.mock.timers.tick(1);
    await new Promise(r=>setImmediate(r));
  }
  assert.equal(ui.answer.textContent,R);
  assert.deepEqual(methods,['GET','GET','GET','GET']);
  inbox.end();
});

test('outage reads cap at one minute; manual refresh remains available and recovery resets backoff',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const {doc,panel,ui}=fixture();
  doc.hidden=false;
  const steps=[ok(waiting),denied(503),denied(429),denied(503),denied(503),ok(waiting),denied(503),ok(answered)];
  const calls=[];
  const inbox=mountMailboxView(panel,doc,(m,staff,o)=>createMailboxSession(m,staff,o,async (_url,opts)=>{
    calls.push(opts.method);
    return steps.shift();
  }));
  await inbox.start(META,STAFF,OWNER);
  for(const delay of [8000,15000,30000,60000]){
    const before=calls.length;
    t.mock.timers.tick(delay-1);
    assert.equal(calls.length,before);
    t.mock.timers.tick(1);
    await new Promise(r=>setImmediate(r));
    assert.equal(calls.length,before+1);
    assert.equal(ui.question.textContent,'');
  }
  t.mock.timers.tick(59999);
  assert.equal(calls.length,5);
  ui.refresh.handlers.click();
  await new Promise(r=>setImmediate(r));
  assert.equal(calls.length,6);
  assert.equal(ui.question.textContent,Q);
  for(const delay of [8000,15000]){
    const before=calls.length;
    t.mock.timers.tick(delay-1);
    assert.equal(calls.length,before);
    t.mock.timers.tick(1);
    await new Promise(r=>setImmediate(r));
    assert.equal(calls.length,before+1);
  }
  assert.equal(calls.every(m=>m==='GET'),true);
  assert.equal(ui.answer.textContent,R);
  inbox.end();
});

test('hiding cancels the pending timer; returning immediately rechecks access without a write',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const {doc,panel,ui}=fixture();
  doc.hidden=false;
  let onVisibility;
  doc.addEventListener=(type,callback)=>{if(type==='visibilitychange') onVisibility=callback;};
  const steps=[ok(waiting),ok(answered),denied(403)];
  const calls=[];
  const inbox=mountMailboxView(panel,doc,(m,staff,o)=>createMailboxSession(m,staff,o,async (_url,opts)=>{
    calls.push(opts.method);
    return steps.shift();
  }));
  await inbox.start(META,STAFF,OWNER);
  for(const count of [1,2]){
    doc.hidden=true;
    onVisibility();
    t.mock.timers.tick(60000);
    assert.equal(calls.length,count);
    doc.hidden=false;
    onVisibility();
    assert.equal(ui.answer.textContent,'');
    await new Promise(r=>setImmediate(r));
    assert.equal(calls.length,count+1);
    assert.equal(ui.answer.textContent,count===1?R:'');
  }
  assert.deepEqual(calls,['GET','GET','GET']);
  assert.match(ui.status.textContent,/not verified/);
  inbox.end();
});

test('late admin receipt after sign-out cannot connect or expose inbox', async () => {
 const {doc,area,admin,slots}=fixture();let finish,connections=0;
 mountAdminEntry(doc,new URL('https://crew.example/admin'),(_m,_p,_f,receive)=>new Promise(resolve=>{finish=()=>{receive(STAFF);resolve({kind:'accepted',expiresInSeconds:30});};}),{
   mountDesk:slots.mountDesk,connectMailbox:()=>{connections++;assert.fail('Must not connect after sign-out');},
 });
 admin.code.value='synthetic-password';const pending=admin.form.handlers.submit(event);
 admin.end.handlers.click();finish();await pending;
 assert.equal(connections,0);assert.equal(area.hidden,true);
});
 
test('the signed-in page serves two separate synthetic exchanges and clears them on sign-out', async () => {
  const {doc,area,ui,admin,slots}=fixture();
  const secondQuestion='Second fixture question';
  const secondReply='Only reply to the second fixture';
  const secondReceipt='0123456789abcdef0123456789abcdef';
  const responses=[ok(empty),ok(waiting),ok(answered),ok(empty),
    ok({...waiting,receipt:secondReceipt,question:secondQuestion}),
    ok({...answered,receipt:secondReceipt,question:secondQuestion,answer:secondReply})];
  const sends=[];
  mountAdminEntry(doc,new URL('https://crew.example/sign-in'),async (_meta,_code,_fetch,receive)=>{
    receive(STAFF);
    return {kind:'accepted',expiresInSeconds:30};
  },{
    mountDesk:slots.mountDesk,connectMailbox:(m,t)=>createAdminMailboxSession(m,t,async (_url,opts)=>{
      if(opts.body) sends.push(JSON.parse(opts.body));
      return responses.shift();
    }),
  });
  admin.code.value='synthetic-password';
  await admin.form.handlers.submit(event);
  slots.select();
  assert.equal(area.hidden,false);
  ui.input.value=Q;
  await ui.form.handlers.submit(event);
  assert.match(ui.status.textContent,/Waiting/);
  ui.refresh.handlers.click();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(ui.answer.textContent,R);
  ui.clear.handlers.click();
  await ui.confirm.handlers.submit(event);
  assert.equal(sends[1].receipt,RECEIPT);
  ui.input.value=secondQuestion;
  await ui.form.handlers.submit(event);
  assert.equal(ui.question.textContent,secondQuestion);
  assert.equal(ui.answer.textContent,'');
  ui.refresh.handlers.click();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(ui.answer.textContent,secondReply);
  assert.notEqual(sends[0].idempotencyKey,sends[2].idempotencyKey);
  assert.equal(responses.length,0);
  admin.end.handlers.click();
  assert.equal(area.hidden,true);
  assert.equal(ui.answer.textContent,'');
  assert.equal(ui.question.textContent,'');
});

test('the answered view remains after two minutes and disappears at admin expiry',async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now: new Date('2026-12-18T22:00:00Z')});
  const {doc,area,ui,admin,slots}=fixture();
  let reads=0;
  mountAdminEntry(doc,new URL('https://crew.example/admin'),async (_meta,_code,_fetch,receive)=>{
    receive(STAFF);
    return {kind:'accepted',expiresInSeconds:300};
  },{
    mountDesk:slots.mountDesk,connectMailbox:(m,t)=>createAdminMailboxSession(m,t,async()=>{reads++; return ok(answered);}),
  });
  admin.code.value='synthetic-password';
  await admin.form.handlers.submit(event);
  assert.equal(ui.answer.textContent,R);
  t.mock.timers.tick(120_000);
  assert.equal(reads,1);
  assert.equal(area.hidden,false);
  t.mock.timers.tick(180_000);
  assert.equal(area.hidden,true);
  assert.equal(ui.answer.textContent,'');
  assert.equal(ui.question.textContent,'');
  assert.equal(admin.form.hidden,false);
});

test('an answered view is revalidated and clears if its owner proof is revoked',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const {doc,panel,ui}=fixture();
  doc.hidden=false;
  const replies=[ok(answered),denied(403)];
  const inbox=mountMailboxView(panel,doc,(m,t,o)=>createMailboxSession(m,t,o,async()=>replies.shift()));
  await inbox.start(META,STAFF,OWNER);
  assert.equal(ui.answer.textContent,R);
  t.mock.timers.tick(15000);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(ui.answer.textContent,'');
  assert.equal(ui.question.textContent,'');
  assert.match(ui.status.textContent,/not verified/);
  inbox.end();
});

test('new first-click ask tolerates up to five seconds of fast browser clock, then matches its reply',async t=>{
  const serverNow=Date.parse(TIME);
  t.mock.timers.enable({apis:['Date','setTimeout'],now:serverNow+4000});
  const {doc,panel,ui}=fixture();let posts=0;const methods=[];
  const inbox=mountMailboxView(panel,doc,(m,staff,o)=>createMailboxSession(m,staff,o,async (_url,opts)=>{
    methods.push(opts.method);
    if(opts.method==='POST'){
      const ask=JSON.parse(opts.body);posts++;
      assert.equal(ask.requestedAt,serverNow-1000);
      if(ask.requestedAt>serverNow||serverNow-ask.requestedAt>=600000)return denied(400);
      return ok(waiting);
    }
    return ok(posts?answered:empty);
  }));
  await inbox.start(META,STAFF,OWNER);ui.input.value=Q;await ui.form.handlers.submit(event);
  assert.match(ui.status.textContent,/Waiting/);assert.equal(ui.question.textContent,Q);
  ui.refresh.handlers.click();await new Promise(r=>setImmediate(r));
  assert.equal(ui.answer.textContent,R);assert.deepEqual(methods,['GET','POST','GET']);
  inbox.end();
});
test('past-only margin never extends either deadline; expired and clock-backwards attempts do not send',async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:Date.parse(TIME)});
  for(const elapsed of [595000,-1]){
    t.mock.timers.setTime(Date.parse(TIME));
    const {doc,panel,ui}=fixture(),calls=[];
    const steps=[ok(empty),denied(400),ok(empty)];
    const inbox=mountMailboxView(panel,doc,(m,staff,o)=>createMailboxSession(m,staff,o,async (_url,opts)=>{
      calls.push(opts.method);return steps.shift();
    }));
    await inbox.start(META,STAFF,OWNER);ui.input.value=Q;await ui.form.handlers.submit(event);
    assert.equal(ui.status.textContent,'Not sent. Try again.');
    t.mock.timers.setTime(Date.parse(TIME)+elapsed);
    await ui.form.handlers.submit(event);
    assert.match(ui.status.textContent,/too old to retry or the device clock changed/);
    assert.deepEqual(calls,['GET','POST','GET']);inbox.end();
    assert.doesNotMatch(ui.status.textContent,/HTTP status/);
  }
});
test('failed ask status uses truthful plain words, not private response body, request fields or HTTP code',async()=>{
  for(const code of [400,401,403,404,409,429,503]){
    let reads=0;
    const {doc,panel,ui}=fixture();
    const inbox=mountMailboxView(panel,doc,(m,staff,o)=>createMailboxSession(m,staff,o,async (_url,opts)=>{
      if(opts.method==='GET'){reads++;return ok(empty);}
      return new Response('PRIVATE RESPONSE '+STAFF+' '+OWNER+' '+ID+' '+Q,{status:code});
    }));
    await inbox.start(META,STAFF,OWNER);ui.input.value=Q;await ui.form.handlers.submit(event);
    const expected=code===400||code===429?'Not sent. Try again.':code===401||code===403?'Mailbox access was not verified. Sign in again to retry.':code===404?'The Codex Manager inbox is not available for this site.':'Could not confirm the send. Retry the same question or end this session.';assert.equal(ui.status.textContent,expected);assert.doesNotMatch(ui.status.textContent,/HTTP status/);
    for(const value of ['PRIVATE RESPONSE',STAFF,OWNER,ID,Q])assert.equal(ui.status.textContent.includes(value),false);
    assert.equal(reads,[401,403,404].includes(code)?1:2);
    inbox.end();
  }
});
test('malformed ask timestamp is rejected locally without a transport call',async()=>{
  let called=0;
  const session=createMailboxSession(META,STAFF,OWNER,async()=>{called++;return ok(waiting);});
  for(const timestamp of [undefined,NaN,Infinity,0,-1,1.5,Number.MAX_SAFE_INTEGER+1])
    assert.equal((await session.ask(Q,ID,timestamp)).kind,'invalid');
  assert.equal(called,0);session.end();
});

test('failed reads and clears retain the existing result contract without send HTTP status',async()=>{
  for(const [code,kind] of [[400,'unavailable'],[401,'denied'],[403,'denied'],[404,'disabled'],[409,'conflict'],[429,'limited'],[503,'unavailable']]){
    for(const action of ['read','clear']){
      const session=createMailboxSession(META,STAFF,OWNER,async()=>new Response('SYNTHETIC PRIVATE BODY',{status:code}));
      assert.deepEqual(await (action==='read'?session.read():session.clear(ID)),{kind});
      session.end();
    }
  }
});

test('successful ask restores focus only when the selected mailbox remains in place',async()=>{
  for(const moved of ['none','hidden-pane','focus','pointer','hidden-tab']){
    const {doc,panel,area,ui}=fixture();
    const events=new Map();doc.hidden=false;doc.body={};doc.addEventListener=(name,fn,opts)=>{events.set(name,fn);opts?.signal?.addEventListener('abort',()=>{if(events.get(name)===fn)events.delete(name);});};
    let hiddenPane=false;area.closest=()=>hiddenPane?{}:null;let focused=0,finish;
    ui.status.focus=()=>{focused++;doc.activeElement=ui.status;};
    const view=mountMailboxView(panel,doc,()=>({read:async()=>({kind:'ready',data:{state:'empty'}}),
      ask:()=>new Promise(resolve=>{finish=resolve;}),end(){}}));
    await view.start(META,STAFF,OWNER);ui.input.value=Q;doc.activeElement=ui.send;
    const pending=ui.form.handlers.submit(event);doc.activeElement=doc.body;
    if(moved==='hidden-pane')hiddenPane=true;
    if(moved==='focus'){doc.activeElement={outside:true};events.get('focusin')?.({target:doc.activeElement});}
    if(moved==='pointer')events.get('pointerdown')?.({});
    if(moved==='hidden-tab')doc.hidden=true;
    finish({kind:'ready',data:waiting});await pending;
    assert.equal(focused,moved==='none'?1:0,moved);
    view.end();
  }
});
test('failed current read invalidates answer projection without retaining private text',async()=>{
 const {doc,panel,ui}=fixture();const states=[],calls=[];
 const replies=[{kind:'ready',data:answered},{kind:'unavailable'},{kind:'ready',data:answered}];
 const view=mountMailboxView(panel,doc,()=>({read:async()=>{calls.push('GET');return replies.shift();},end(){}}),{onState:v=>states.push(v)});
 await view.start(META,STAFF,OWNER);assert.equal(states.at(-1),'answered');assert.equal(ui.answer.textContent,R);
 ui.refresh.handlers.click();await new Promise(setImmediate);assert.equal(states.at(-1),'unknown');assert.equal(ui.answer.textContent,'');
 ui.refresh.handlers.click();await new Promise(setImmediate);assert.equal(states.at(-1),'answered');assert.equal(ui.answer.textContent,R);
 assert.deepEqual(calls,['GET','GET','GET']);view.end();assert.equal(states.at(-1),'unavailable');
});

test('later explicit rejection cannot resolve an earlier ambiguous same-ID attempt',async()=>{
  const {doc,panel,ui}=fixture(),calls=[];
  const steps=[ok(empty),denied(503),ok(empty),denied(400),ok(empty)];
  const view=mountMailboxView(panel,doc,(m,t,o)=>createMailboxSession(m,t,o,async(_url,opts)=>{calls.push({method:opts.method,body:opts.body});return steps.shift();}));
  await view.start(META,STAFF,OWNER);ui.input.value=Q;await ui.form.handlers.submit(event);
  assert.match(ui.status.textContent,/Could not confirm the send/);
  await ui.form.handlers.submit(event);assert.equal(calls[1].body,calls[3].body);
  assert.match(ui.status.textContent,/Could not confirm the send/);assert.doesNotMatch(ui.status.textContent,/Not sent|HTTP status/);
  assert.deepEqual(calls.map(c=>c.method),['GET','POST','GET','POST','GET']);view.end();
});
test('initial read failure is visible without implying empty or enabling the composer',async()=>{
  for(const code of [400,409,429,503]){
    const {doc,panel,area,ui}=fixture(),states=[],calls=[];
    const steps=[denied(code),ok(empty)];
    const view=mountMailboxView(panel,doc,(m,t,o)=>createMailboxSession(m,t,o,async(_url,opts)=>{calls.push(opts.method);return steps.shift();}),{onState:v=>states.push(v)});
    await view.start(META,STAFF,OWNER);assert.equal(area.hidden,false);assert.equal(ui.status.textContent,'Inbox check failed. Check again to retry.');
    assert.equal(ui.form.hidden,true);assert.equal(ui['reply-heading'].hidden,true);assert.equal(states.at(-1),'unknown');assert.deepEqual(calls,['GET']);
    ui.refresh.handlers.click();await new Promise(setImmediate);
    assert.equal(ui.status.textContent,'No current question.');assert.equal(ui.form.hidden,false);assert.equal(states.at(-1),'empty');
    assert.deepEqual(calls,['GET','GET']);view.end();assert.equal(ui['reply-heading'].hidden,true);
  }
});

test('protected pre-forward 400 permits deliberate revised question; unchanged keeps original request',async()=>{
  const {doc,panel,ui}=fixture(),calls=[];
  const edited=Q+' revised';
  const steps=[ok(empty),denied(400),ok(empty),denied(400),ok(empty),ok(empty),ok({...waiting,question:edited})];
  const inbox=mountMailboxView(panel,doc,(m,t,o)=>createMailboxSession(m,t,o,async(_url,opts)=>{
    calls.push({method:opts.method,body:opts.body&&JSON.parse(opts.body)});return steps.shift();
  }),{allowRejectedEdit:true});
  await inbox.start(META,STAFF,OWNER);ui.input.value=Q;await ui.form.handlers.submit(event);
  assert.equal(ui.input.disabled,false);assert.equal(ui.send.textContent,'Retry same question');
  assert.equal(ui.status.textContent,'Not sent. You can change your question or try again.');
  await ui.form.handlers.submit(event);assert.deepEqual(calls[3],calls[1]);
  for(const invalid of ['', 'x'.repeat(601), 'x\x01']){
    ui.input.value=invalid;ui.input.handlers.input();const before=calls.length;
    await ui.form.handlers.submit(event);assert.equal(calls.length,before);assert.match(ui.status.textContent,/Enter a question/);
  }
  ui.input.value=edited;ui.input.handlers.input();assert.equal(ui.send.textContent,'Send revised question');
  ui.refresh.handlers.click();await new Promise(setImmediate);
  assert.equal(ui.input.value,edited);assert.equal(calls.at(-1).method,'GET');
  await ui.form.handlers.submit(event);const revised=calls.at(-1).body;
  assert.equal(revised.question,edited);assert.notEqual(revised.idempotencyKey,calls[1].body.idempotencyKey);
  assert.equal(calls.filter(c=>c.method==='POST').length,3);assert.equal(ui.question.textContent,edited);
  inbox.end();
});
test('429, 409, 503 and network failure never allow revised text or a fresh ID; legacy view stays locked',async()=>{
  for(const [code,opt] of [[429,true],[409,true],[503,true],[undefined,true],[400,false]]){
    const {doc,panel,ui}=fixture(),calls=[];
    const view=mountMailboxView(panel,doc,(m,t,o)=>createMailboxSession(m,t,o,async(_url,opts)=>{
      calls.push(opts.method);if(opts.method==='GET')return ok(empty);
      if(code===undefined)throw Error('synthetic network failure');return denied(code);
    }),{allowRejectedEdit:opt});
    await view.start(META,STAFF,OWNER);ui.input.value=Q;await ui.form.handlers.submit(event);
    assert.equal(ui.input.disabled,true);ui.input.value=Q+' changed';ui.input.handlers.input();
    await ui.form.handlers.submit(event);assert.equal(ui.input.value,Q);
    assert.deepEqual(calls,['GET','POST','GET']);view.end();
  }
});
test('a later 400 never unlocks an earlier ambiguous same-receipt submission',async()=>{
  const {doc,panel,ui}=fixture(),calls=[];
  const steps=[ok(empty),denied(503),ok(empty),denied(400),ok(empty)];
  const view=mountMailboxView(panel,doc,(m,t,o)=>createMailboxSession(m,t,o,async(_url,opts)=>{calls.push({method:opts.method,body:opts.body});return steps.shift();}),{allowRejectedEdit:true});
  await view.start(META,STAFF,OWNER);ui.input.value=Q;await ui.form.handlers.submit(event);
  await ui.form.handlers.submit(event);assert.equal(calls[1].body,calls[3].body);assert.equal(ui.input.disabled,true);
  ui.input.value=Q+' changed';await ui.form.handlers.submit(event);assert.equal(calls.length,5);
  assert.equal(ui.input.value,Q);assert.match(ui.status.textContent,/Could not confirm the send/);view.end();
});
test('definitive rejection edit eligibility expires with the authorized session',async()=>{
  const {doc,panel,area,ui}=fixture(),calls=[];let current=true,expired=0;
  const steps=[ok(empty),denied(400),ok(empty)];
  const view=mountMailboxView(panel,doc,(m,t,o)=>createMailboxSession(m,t,o,async(_url,opts)=>{calls.push(opts.method);return steps.shift();}),{allowRejectedEdit:true,onExpiry:()=>expired++});
  await view.start(META,STAFF,OWNER,()=>current);ui.input.value=Q;await ui.form.handlers.submit(event);
  assert.equal(ui.input.disabled,false);current=false;ui.input.value=Q+' changed';await ui.form.handlers.submit(event);
  assert.equal(expired,1);assert.equal(area.hidden,true);assert.equal(ui.input.value,'');assert.deepEqual(calls,['GET','POST','GET']);
});

test('revised question UUID collision cannot send or discard the edit',async t=>{
  t.mock.method(crypto,'randomUUID',()=>ID);
  const {doc,panel,ui}=fixture(),calls=[];
  const steps=[ok(empty),denied(400),ok(empty)];
  const view=mountMailboxView(panel,doc,(m,t,o)=>createMailboxSession(m,t,o,async(_url,opts)=>{calls.push(opts.method);return steps.shift();}),{allowRejectedEdit:true});
  await view.start(META,STAFF,OWNER);ui.input.value=Q;await ui.form.handlers.submit(event);
  ui.input.value=Q+' changed';await ui.form.handlers.submit(event);
  assert.deepEqual(calls,['GET','POST','GET']);assert.equal(ui.input.value,Q+' changed');
  assert.match(ui.status.textContent,/Could not prepare a new question/);view.end();
});

test('ten-minute window blocks same-ID retry but permits a deliberate, eligible revision',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse(TIME)});
  const {doc,panel,ui}=fixture(),calls=[],edited=Q+' after ten minutes';
  const steps=[ok(empty),denied(400),ok(empty),ok({...waiting,question:edited})];
  const view=mountMailboxView(panel,doc,(m,t,o)=>createMailboxSession(m,t,o,async(_url,opts)=>{
    calls.push({method:opts.method,body:opts.body&&JSON.parse(opts.body)});return steps.shift();
  }),{allowRejectedEdit:true});
  await view.start(META,STAFF,OWNER);ui.input.value=Q;await ui.form.handlers.submit(event);
  assert.equal(ui.status.textContent,'Not sent. You can change your question or try again.');
  t.mock.timers.setTime(Date.parse(TIME)+600_001);
  await ui.form.handlers.submit(event);assert.equal(calls.length,3);
  assert.equal(ui.status.textContent,'This retry is too old. Change your question to send a new submission.');
  ui.input.value=edited;ui.input.handlers.input();assert.equal(calls.length,3);
  await ui.form.handlers.submit(event);
  assert.deepEqual(calls.map(c=>c.method),['GET','POST','GET','POST']);
  assert.equal(calls[3].body.question,edited);assert.notEqual(calls[3].body.idempotencyKey,calls[1].body.idempotencyKey);
  assert.equal(calls[3].body.requestedAt,Date.parse(TIME)+600_001-5000);
  assert.equal(ui.question.textContent,edited);view.end();
});
test('backward clock still blocks an eligible edited question',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse(TIME)});
  const {doc,panel,ui}=fixture(),calls=[];
  const steps=[ok(empty),denied(400),ok(empty)];
  const view=mountMailboxView(panel,doc,(m,t,o)=>createMailboxSession(m,t,o,async(_url,opts)=>{calls.push(opts.method);return steps.shift();}),{allowRejectedEdit:true});
  await view.start(META,STAFF,OWNER);ui.input.value=Q;await ui.form.handlers.submit(event);
  t.mock.timers.setTime(Date.parse(TIME)-1);ui.input.value=Q+' changed';await ui.form.handlers.submit(event);
  assert.deepEqual(calls,['GET','POST','GET']);assert.match(ui.status.textContent,/device clock changed/);view.end();
});
test('aged ambiguous or unauthorized revision remains locked despite later 400',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse(TIME)});
  for(const [responses,allowRejectedEdit] of [
    [[ok(empty),denied(503),ok(empty),denied(400),ok(empty)],true],
    [[ok(empty),denied(400),ok(empty)],false],
    [[ok(empty),denied(429),ok(empty)],true],
  ]){
    t.mock.timers.setTime(Date.parse(TIME));
    const {doc,panel,ui}=fixture(),calls=[];
    const view=mountMailboxView(panel,doc,(m,t,o)=>createMailboxSession(m,t,o,async(_url,opts)=>{calls.push(opts.method);return responses.shift();}),{allowRejectedEdit});
    await view.start(META,STAFF,OWNER);ui.input.value=Q;await ui.form.handlers.submit(event);
    if(responses.length)await ui.form.handlers.submit(event);
    assert.equal(ui.input.disabled,true);assert.doesNotMatch(ui.status.textContent,/can change your question/);
    const before=calls.length;t.mock.timers.setTime(Date.parse(TIME)+600_001);
    ui.input.value=Q+' changed';await ui.form.handlers.submit(event);
    assert.equal(calls.length,before);assert.match(ui.status.textContent,/too old to retry or the device clock changed/);view.end();
  }
});
test('aged eligible revision preserves collision and session expiry guards',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse(TIME)});t.mock.method(crypto,'randomUUID',()=>ID);
  for(const expired of [false,true]){
    t.mock.timers.setTime(Date.parse(TIME));
    const {doc,panel,area,ui}=fixture(),calls=[];let current=true;
    const steps=[ok(empty),denied(400),ok(empty)];
    const view=mountMailboxView(panel,doc,(m,t,o)=>createMailboxSession(m,t,o,async(_url,opts)=>{calls.push(opts.method);return steps.shift();}),{allowRejectedEdit:true});
    await view.start(META,STAFF,OWNER,()=>current);ui.input.value=Q;await ui.form.handlers.submit(event);
    t.mock.timers.setTime(Date.parse(TIME)+600_001);current=!expired;ui.input.value=Q+' changed';
    await ui.form.handlers.submit(event);assert.deepEqual(calls,['GET','POST','GET']);
    if(expired){assert.equal(area.hidden,true);assert.equal(ui.input.value,'');}
    else {assert.match(ui.status.textContent,/Could not prepare a new question/);assert.equal(ui.input.value,Q+' changed');}
    view.end();
  }
});
