import assert from 'node:assert/strict';
import test from 'node:test';
import {mountAdminEntry} from '../site/admin-route.mjs';
import {createMailboxSession, mailboxUrl} from '../site/midas-mailbox.mjs';

const META = 'https://www.midasapp.ai/api/site-data/synthetic_key';
const OWNER = 'named-owner-fixture';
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
  const admin = Object.fromEntries(['back','form','code','submit','end','status','pair'].map(k => [k,control()]));
  const ui = Object.fromEntries(['status','exchange','question','answer','sent','replied','refresh','form','input','send','clear','confirm','cancel'].map(k => [k,control()]));
  const area = {hidden:true, querySelector:s => ui[s.slice(14,-1)]};
  const panel = {querySelector:s => s === '[data-mailbox]' ? area : admin[s.slice(12,-1)]};
  const doc = {hidden:true,getElementById:()=>null,querySelector:()=>panel,querySelectorAll:()=>[{getAttribute:()=>META}]};
  return {doc,area,admin,ui};
}

function service() {
  // This is the server contract assumed by the pilot test. An exact credential
  // pair authenticates a stable named owner, not a mailbox per session or per
  // project password. The fake process persists rows across client lifetimes;
  // it says nothing about the hosted backend, restart durability or replay.
  const sessions = new Map(), active = new Map(), rows = new Map(), calls = [];
  const key = (owner, receipt) => owner + '/' + receipt;
  let issued = 0, receiptCount = 0;
  return {
    calls,
    issue(owner, ttl){
      const session = {id:++issued, owner, bearer:'synthetic.staff.'+issued, proof:'synthetic.owner.'+issued, expiresAt:Date.now()+ttl};
      sessions.set('Bearer ' + session.bearer,session);
      return session;
    },
    async send(url, options) {
      assert.equal(url, mailboxUrl(META)); // This fake never makes any fetch.
      const {method,headers} = options;
      const body = options.body && JSON.parse(options.body);
      const session = sessions.get(headers.authorization);
      const current = session && session.proof === headers['X-CrewWard-Owner-Proof'] && session.expiresAt > Date.now();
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
  let pendingStaff, issued;
  mountAdminEntry(view.doc,new URL('https://crew.example/admin'),async (endpoint,_password,_send,receive) => {
    assert.equal(endpoint,META);
    pendingStaff = issued;
    receive(issued.bearer);
    return {kind:'accepted',expiresInSeconds:60};
  },{
    pairOwner: async ({endpoint,bearer}) => {
      assert.equal(endpoint,META);
      assert.equal(bearer,pendingStaff.bearer);
      return {proof:pendingStaff.proof,expiresAt:pendingStaff.expiresAt};
    },
    connectMailbox:(meta,bearer,proof) => createMailboxSession(meta,bearer,proof,server.send),
  });
  return {
    ...view,
    async signIn(ttl) {
      issued = server.issue(OWNER,ttl);
      view.admin.code.value = 'synthetic-admin-password';
      await view.admin.form.handlers.submit(click);
      assert.equal(view.area.hidden,true,'shared admin sign-in alone is not owner access');
      assert.equal(view.admin.code.value,'');
      await view.admin.pair.handlers.click();
      assert.equal(view.area.hidden,false);
      return issued;
    },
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

test('an acknowledged delayed answer follows the named owner across proof expiry and reauthentication, without resend', async t => {
  t.mock.timers.enable({apis:['Date','setTimeout'],now:NOW});
  const server = service();
  const page = mount(server);
  const firstSession = await page.signIn(1_000);
  await page.ask(FIRST.question);
  const first = server.calls.at(-1);
  assert.equal(first.action,'ask');

  t.mock.timers.tick(1_000); // The owner proof expired, well before the 60s admin lifetime.
  page.assertHidden();
  assert.equal(page.admin.form.hidden,false);
  assert.match(page.admin.status.textContent,/expired/);
  page.ui.refresh.handlers.click();
  await page.ui.form.handlers.submit(click);
  assert.deepEqual(server.calls.map(c => c.method),['GET','POST']);

  const denial = await server.send(mailboxUrl(META),{
    method:'GET',headers:{authorization:'Bearer '+firstSession.bearer,'X-CrewWard-Owner-Proof':firstSession.proof},
  });
  assert.equal(denial.status,403);
  assert.equal(await denial.text(),'');
  page.assertHidden();

  server.complete(OWNER,first.receipt,FIRST.question,FIRST.answer);
  page.assertHidden();
  const secondSession = await page.signIn(10_000);
  assert.notEqual(secondSession.bearer,firstSession.bearer);
  assert.notEqual(secondSession.proof,firstSession.proof);
  assert.deepEqual(server.calls.at(-1),{method:'GET',action:undefined,session:secondSession.id,body:undefined,receipt:first.receipt});
  assert.equal(page.ui.question.textContent,FIRST.question);
  assert.equal(page.ui.answer.textContent,FIRST.answer);
  await page.ui.form.handlers.submit(click); // no resubmit from the recovered view
  assert.equal(server.calls.filter(c=>c.action==='ask').length,1);

  page.ui.clear.handlers.click();
  await page.ui.confirm.handlers.submit(click);
  assert.deepEqual(server.calls.at(-1).body,{action:'clear',receipt:first.receipt});
  await page.ask(SECOND.question);
  const second = server.calls.at(-1);
  assert.notEqual(second.receipt,first.receipt);
  assert.notEqual(second.body.idempotencyKey,first.body.idempotencyKey);
  // An old delayed response cannot overwrite the second fixture exchange.
  assert.throws(()=>server.complete(OWNER,first.receipt,FIRST.question,FIRST.answer),/exact active receipt/);
  t.mock.timers.tick(100);
  server.complete(OWNER,second.receipt,SECOND.question,SECOND.answer);
  page.ui.refresh.handlers.click();
  await flush();
  assert.equal(server.calls.at(-1).receipt,second.receipt);
  assert.equal(server.calls.at(-1).method,'GET');
  assert.equal(page.ui.question.textContent,SECOND.question);
  assert.equal(page.ui.answer.textContent,SECOND.answer);
  assert.deepEqual(server.calls.filter(c=>c.method==='POST').map(c=>c.action),['ask','clear','ask']);
  assert.deepEqual(server.calls.filter(c=>c.action==='ask').map(c=>c.body.question),[FIRST.question,SECOND.question]);
  page.admin.end.handlers.click();
  page.assertHidden();
});

test('a signed-out page cannot read the answered fixture or place an ask', async t => {
  t.mock.timers.enable({apis:['Date','setTimeout'],now:NOW});
  const server = service();
  const page = mount(server);
  await page.signIn(1_000);
  await page.ask(FIRST.question);
  server.complete(OWNER,server.calls.at(-1).receipt,FIRST.question,FIRST.answer);
  page.ui.refresh.handlers.click();
  await flush();
  assert.equal(page.ui.answer.textContent,FIRST.answer);
  page.admin.end.handlers.click();
  page.assertHidden();
  const before = server.calls.length;
  page.ui.refresh.handlers.click();
  page.ui.input.value = SECOND.question;
  await page.ui.form.handlers.submit(click);
  t.mock.timers.tick(20_000);
  assert.equal(server.calls.length,before);
  page.assertHidden();
  const denied = await server.send(mailboxUrl(META),{method:'GET',headers:{}});
  assert.equal(denied.status,401);
  assert.equal(await denied.text(),'');
});
