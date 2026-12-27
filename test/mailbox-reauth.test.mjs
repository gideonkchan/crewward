import {createAdminAgentSlots} from '../fixtures/admin-agent-slot-fixture.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {mountAdminEntry} from '../site/admin-route.mjs';
import {createAdminMailboxSession, mailboxUrl} from '../site/midas-mailbox.mjs';

const META = 'https://www.midasapp.ai/api/site-data/synthetic_key';
const OWNER = 'configured-mailbox-fixture';
const NOW = new Date('2026-12-18T22:00:00Z');
const FIRST = {question:'Synthetic first question: <first>', answer:'Synthetic first delayed answer: <first>'};
const SECOND = {question:'Synthetic second question: <second>', answer:'Synthetic second matched answer: <second>'};
const click = {preventDefault(){}};
const flush = () => new Promise(resolve => setImmediate(resolve));
const empty = {enabled:true,state:'empty'};

function control() {
  return {
    handlers:{}, focus(){}, querySelector(){},
    addEventListener(kind, handle){ this.handlers[kind] = handle; },
    set innerHTML(_value){ assert.fail('Mailbox details must render as text'); },
  };
}

function fixture() {
  const admin = Object.fromEntries(['back','form','code','submit','end','status'].map(k => [k,control()]));
  const ui = Object.fromEntries(['status','exchange','question','answer','sent','replied','refresh','form','input','send','clear','confirm','cancel'].map(k => [k,control()]));
  const area = {hidden:true, querySelector:s => ui[s.slice(14,-1)]};
  const slots=createAdminAgentSlots(area);
  const panel = {querySelector:s => s==='[data-mailbox]'?area:s==='[data-private-desk]'?slots.desk:s==='[data-admin-agent-home]'?slots.home:admin[s.slice(12,-1)]};
  const listeners=new Map();
  const listen=(name,fn)=>listeners.set(name,[...(listeners.get(name)??[]),fn]);
  const doc={hidden:true,getElementById:()=>null,querySelector:()=>panel,querySelectorAll:()=>[{getAttribute:()=>META}],addEventListener:listen,defaultView:{addEventListener:listen}};
  const event=name=>{for(const fn of listeners.get(name)??[])fn();};
  return {doc,area,admin,ui,event,slots};
}

function service() {
  // Synthetic reviewed service contract; one configured mailbox and valid current admin sessions. No hosted evidence.
  const sessions = new Map(), active = new Map(), rows = new Map(), calls = [];
  const key = (owner, receipt) => owner + '/' + receipt;
  let issued = 0, receiptCount = 0;
  return {
    calls,
    issue(owner, ttl){
      const session = {id:++issued, owner, bearer:'synthetic.staff.'+issued, expiresAt:Date.now()+ttl};
      sessions.set('Bearer ' + session.bearer,session);
      return session;
    },
    revoke(session){sessions.delete('Bearer '+session.bearer);},
    async send(url, options) {
      assert.equal(url, mailboxUrl(META)); // This fake never makes any fetch.
      const {method,headers} = options;
      const body = options.body && JSON.parse(options.body);
      const session = sessions.get(headers.authorization);
      assert.equal(Object.hasOwn(headers,'X-CrewWard-Owner-Proof'),false);
      const current = session && session.expiresAt > Date.now();
      const call = {method,action:body?.action,session:current ? session.id : undefined,body};
      calls.push(call);
      if (!current) return new Response(null,{status:headers.authorization ? 403 : 401});
      const owner = session.owner;
      const receipt = active.get(owner);
      if (method === 'GET') {
        call.receipt = receipt;
        return Response.json(rows.get(key(owner,receipt)) ?? empty);
      }
      assert.equal(method,'POST');
      assert.equal(options.redirect,'error');
      assert.equal(options.credentials,'omit');
      assert.equal(options.cache,'no-store');
      if (body.action === 'ask') {
        // Do not hide a surprise repeat behind fake server idempotency.
        assert.equal(receipt,undefined,'a second ask must not overwrite an active receipt');
        assert.match(body.idempotencyKey,/^[0-9a-f-]{36}$/i);
        assert.ok(Number.isSafeInteger(body.requestedAt));
        const newReceipt = 'synthetic-receipt-' + String(++receiptCount).padStart(4,'0');
        const row = {enabled:true,state:'waiting',receipt:newReceipt,question:body.question,askedAt:new Date().toISOString()};
        active.set(owner,newReceipt);
        rows.set(key(owner,newReceipt),row);
        call.receipt = newReceipt;
        return Response.json(row);
      }
      assert.equal(body.action,'clear');
      assert.equal(body.receipt,receipt,'clear must use the active receipt, not a local draft id');
      assert.equal(rows.get(key(owner,receipt))?.state,'answered');
      active.delete(owner);
      return Response.json(empty);
    },
    complete(owner,receipt,question,answer) {
      assert.equal(active.get(owner),receipt,'only the named owner and exact active receipt may receive this answer');
      const row = rows.get(key(owner,receipt));
      assert.equal(row?.state,'waiting');
      assert.equal(row?.question,question);
      rows.set(key(owner,receipt),{...row,state:'answered',answer,answeredAt:new Date().toISOString()});
    },
  };
}

function mount(server) {
  const view = fixture();
  let issued, adminChecks=0;
  mountAdminEntry(view.doc,new URL('https://crew.example/admin'),async (endpoint,_password,_send,receive) => {
    assert.equal(endpoint,META);
    adminChecks++;
    receive(issued.bearer);
    return {kind:'accepted',expiresInSeconds:(issued.expiresAt-Date.now())/1000};
  },{
    mountDesk:view.slots.mountDesk,connectMailbox:(meta,bearer)=>createAdminMailboxSession(meta,bearer,server.send),
  });
  return {
    ...view,
    async signIn(ttl) {
      issued = server.issue(OWNER,ttl);
      view.admin.code.value = 'synthetic-admin-password';
      await view.admin.form.handlers.submit(click);view.slots.select();
      assert.equal(view.admin.code.value,'');
      assert.equal(view.area.hidden,false);
      return issued;
    },
    adminChecks:()=>adminChecks,
    async ask(question) {
      view.ui.input.value = question;
      await view.ui.form.handlers.submit(click);
      assert.equal(view.ui.question.textContent,question);
      assert.equal(view.ui.answer.textContent,'');
      assert.equal(view.ui.form.hidden,true);
    },
    assertHidden() {
      assert.equal(view.area.hidden,true);
      assert.equal(view.ui.exchange.hidden,true);
      assert.equal(view.ui.question.textContent,'');
      assert.equal(view.ui.answer.textContent,'');
    },
  };
}


test('first click and delayed reply survive five minutes within the same admin session; exactly two distinct asks', async t => {
  t.mock.timers.enable({apis:['Date','setTimeout'],now:NOW});
  const server = service(), page = mount(server);
  const firstSession = await page.signIn(900_000);
  await page.ask(FIRST.question);
  const first=server.calls.at(-1);
  t.mock.timers.tick(300_000);
  assert.equal(page.admin.form.hidden,true);
  assert.equal(page.area.hidden,false);
  assert.equal(page.adminChecks(),1);
  server.complete(OWNER,first.receipt,FIRST.question,FIRST.answer);
  page.ui.refresh.handlers.click();await flush();
  assert.equal(server.calls.at(-1).session,firstSession.id);
  assert.equal(page.ui.answer.textContent,FIRST.answer);
  await page.ui.form.handlers.submit(click);
  assert.equal(server.calls.filter(c=>c.action==='ask').length,1);
  page.ui.clear.handlers.click();await page.ui.confirm.handlers.submit(click);
  assert.deepEqual(server.calls.at(-1).body,{action:'clear',receipt:first.receipt});
  await page.ask(SECOND.question);
  const second=server.calls.at(-1);
  assert.notEqual(second.receipt,first.receipt);
  assert.notEqual(second.body.idempotencyKey,first.body.idempotencyKey);
  assert.throws(()=>server.complete(OWNER,first.receipt,FIRST.question,FIRST.answer),/exact active receipt/);
  server.complete(OWNER,second.receipt,SECOND.question,SECOND.answer);
  page.ui.refresh.handlers.click();await flush();
  assert.equal(page.ui.answer.textContent,SECOND.answer);
  assert.deepEqual(server.calls.filter(c=>c.method==='POST').map(c=>c.action),['ask','clear','ask']);
  page.admin.end.handlers.click();page.assertHidden();
});
test('sign-out scrubs private text, blocks stale controls, and new accepted session reads without resend',async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:NOW});
  const server=service(), page=mount(server);
  const old=await page.signIn(900_000);await page.ask(FIRST.question);
  const receipt=server.calls.at(-1).receipt;
  page.admin.end.handlers.click();page.assertHidden();
  const before=server.calls.length;
  page.ui.refresh.handlers.click();page.ui.input.value=SECOND.question;
  await page.ui.form.handlers.submit(click);t.mock.timers.tick(300_000);
  assert.equal(server.calls.length,before);page.assertHidden();
  server.complete(OWNER,receipt,FIRST.question,FIRST.answer);
  const fresh=await page.signIn(900_000);
  assert.notEqual(fresh.bearer,old.bearer);assert.equal(page.ui.answer.textContent,FIRST.answer);
  assert.equal(server.calls.filter(c=>c.action==='ask').length,1);
  const denied=await server.send(mailboxUrl(META),{method:'GET',headers:{}});
  assert.equal(denied.status,401);page.admin.end.handlers.click();
});
test('administrator expiry scrubs the inbox and blocks retained events',async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:NOW});
  const server=service(),view=mount(server);
  await view.signIn(1000);await view.ask(FIRST.question);
  t.mock.timers.tick(1000);view.assertHidden();
  assert.equal(view.admin.form.hidden,false);
  const calls=server.calls.length;
  view.ui.refresh.handlers.click();await view.ui.form.handlers.submit(click);
  assert.equal(server.calls.length,calls);
});
test('server revocation denies the next request and requires new password sign-in',async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:NOW});
  const server=service(),view=mount(server);
  const old=await view.signIn(900_000);await view.ask(FIRST.question);
  server.revoke(old);view.ui.refresh.handlers.click();await flush();
  view.assertHidden();assert.equal(view.admin.form.hidden,false);
  assert.match(view.admin.status.textContent,/Sign in again/);
  const calls=server.calls.length;view.ui.refresh.handlers.click();
  assert.equal(server.calls.length,calls);
});
test('late initial read after sign-out cannot revive private content',async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:NOW});
  const x=fixture();let resolveRead,ended=0;
  mountAdminEntry(x.doc,new URL('https://crew.example/admin'),async (_m,_p,_s,receive)=>{
    receive('fixture.bearer');return {kind:'accepted',expiresInSeconds:60};
  },{mountDesk:x.slots.mountDesk,connectMailbox(){return {read:()=>new Promise(resolve=>{resolveRead=resolve;}),end(){ended++;}};}});
  x.admin.code.value='fixture';
  const pending=x.admin.form.handlers.submit(click);await flush();
  x.admin.end.handlers.click();
  resolveRead({kind:'ready',data:{state:'answered',receipt:'synthetic-receipt',question:'old fixture question',answer:'old fixture answer',askedAt:NOW.toISOString(),answeredAt:NOW.toISOString()}});
  await pending;
  assert.equal(x.ui.question.textContent,'');assert.equal(x.ui.answer.textContent,'');assert.equal(x.area.hidden,true);
  assert.ok(ended>0);
});
test('expired session with suspended timer cannot render late answer',async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:NOW});
  const x=fixture();let resolveRead;
  mountAdminEntry(x.doc,new URL('https://crew.example/admin'),async (_m,_p,_s,receive)=>{
    receive('fixture.bearer');return {kind:'accepted',expiresInSeconds:1};
  },{mountDesk:x.slots.mountDesk,connectMailbox(){return {read:()=>new Promise(resolve=>{resolveRead=resolve;}),end(){}};}});
  x.admin.code.value='fixture';const pending=x.admin.form.handlers.submit(click);await flush();
  t.mock.timers.setTime(NOW.getTime()+2000);
  resolveRead({kind:'ready',data:{state:'answered',receipt:'synthetic-receipt',question:'fixture question',answer:'fixture answer',askedAt:NOW.toISOString(),answeredAt:NOW.toISOString()}});
  await pending;assert.equal(x.area.hidden,true);assert.equal(x.admin.form.hidden,false);
  assert.equal(x.ui.answer.textContent,'');
});
test('pagehide resets session; hidden-tab resume reads matched exchange without resending',async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:NOW});
  const server=service(),view=mount(server);
  await view.signIn(900_000);await view.ask(FIRST.question);
  const receipt=server.calls.at(-1).receipt;
  t.mock.timers.tick(300_000);
  server.complete(OWNER,receipt,FIRST.question,FIRST.answer);
  view.doc.hidden=false;view.event('visibilitychange');await flush();
  assert.equal(view.ui.answer.textContent,FIRST.answer);assert.equal(server.calls.filter(c=>c.action==='ask').length,1);
  view.event('pagehide');view.assertHidden();assert.equal(view.admin.form.hidden,false);
});
