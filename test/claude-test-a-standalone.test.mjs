import test from 'node:test';
import assert from 'node:assert/strict';
import {mountStandaloneEntry} from '../standalone/entry.mjs';
import {claudeFreshSessionUrl,normalizeStatus,createTestAClient,validQuestionText,questionLimit,createTabMarker} from '../standalone/claude-test-a.mjs';
import {createQuestionStore,createQuestionLauncher} from '../server/claude-test-a-offline.mjs';

class Node {
 constructor(tag){this.tag=tag;this.children=[];this.events={};this.style={};this.value='';this.hidden=false;}
 append(...c){for(const child of c){if(child.parent)child.parent.children=child.parent.children.filter(n=>n!==child);child.parent=this;this.children.push(child);}}
 prepend(child){child.parent=this;this.children.unshift(child);}
 replaceChildren(...c){this.children=[];this.append(...c);}
 remove(){this.parent.children=this.parent.children.filter(n=>n!==this);}
 setAttribute(k,v){this[k]=v;if(k==='enterkeyhint')this.enterKeyHint=v;}
 addEventListener(k,f){this.events[k]=f;}
 removeEventListener(k){delete this.events[k];}
 focus(options){this.focused=true;this.focusOptions=options;}
 scrollIntoView(options){this.scrollOptions=options;}
 reset(){walk(this).forEach(n=>{if(n.tag==='input'||n.tag==='textarea')n.value='';});}
 set innerHTML(_){throw new Error('Only text and nodes are allowed');}
 dispatch(k,event={}){return this.events[k]?.({preventDefault(){},...event});}
}
const walk=n=>[n,...n.children.flatMap(walk)];
const find=(r,key,value)=>walk(r).find(n=>n[key]===value);

const origin='https://owner-test.invalid';
const timestamp=1700000000000;
const id1='q2_'+timestamp+'_fixture_request_000001',id2='q2_'+timestamp+'_fixture_request_000002',id3='q2_'+timestamp+'_fixture_request_000003',other='q2_'+timestamp+'_another_request_000001';
const session1='https://claude.ai/code/cse_Synthetic123',session2='https://claude.ai/code/cse_Synthetic456';
const statusPath='/api/claude-test-a/status',launchPath='/api/claude-test-a/launch';
const state=(kind,receipt=kind==='ready'?null:id1,extra={})=>({version:2,feature:'claude-test-a',available:true,state:kind,receipt,...extra});
const typed='  What is 31 + 27?\nExplain briefly.  ';
function respond(url,body,{code=200,headers={'content-type':'application/json','cache-control':'no-store'},redirected=false}={}){
  const response=new Response(JSON.stringify(body),{status:code,headers});
  Object.defineProperties(response,{url:{value:url},redirected:{value:redirected}});
  return response;
}
function fakeStorage({failRead=false,failWrite=false,failClear=false}={}){
  const data=new Map(),writes=[],removals=[];
  return {data,writes,removals,getItem(key){if(failRead)throw Error('storage read blocked');return data.has(key)?data.get(key):null;},
    setItem(key,value){if(failWrite)throw Error('storage write blocked');writes.push({key,value});data.set(key,value);},
    removeItem(key){if(failClear)throw Error('storage clear blocked');removals.push(key);data.delete(key);}};
}
function fixture(handler,{path='/admin',scheme='https',ids=[id1,id2,id3],narrow=false,coarse=false,fine=!narrow,storage=fakeStorage(),buildId}={}){
  const doc=new Node('document'),host=new Node('main');
  doc.createElement=t=>{const el=new Node(t);el.nodeType=1;return el;};
  doc.defaultView=new Node('window');doc.defaultView.performance={now:()=>Date.now()};
  const mediaListeners=new Set();let small=narrow,touch=coarse,precise=fine;
 doc.defaultView.matchMedia=query=>({get matches(){return query.includes('any-pointer: fine')?precise:query.includes('any-pointer: coarse')?touch:small;},addEventListener(kind,fn){if(kind==='change')mediaListeners.add(fn);},removeEventListener(kind,fn){if(kind==='change')mediaListeners.delete(fn);}});
  const nodes={status:new Node('p'),desk:new Node('section'),check:new Node('button'),close:new Node('button')};
  nodes.desk.hidden=nodes.check.hidden=nodes.close.hidden=true;host.append(...Object.values(nodes));
  host.querySelector=sel=>nodes[sel.match(/data-standalone-(\w+)/)?.[1]];
  doc.querySelector=sel=>sel==='[data-standalone-workspace]'?host:null;
  const calls=[];let generated=0;
  const fetcher=(url,options)=>{calls.push({url,options});return handler(url,options,calls.length);};
  const entry=mountStandaloneEntry(doc,new URL(scheme+'://owner-test.invalid'+path),{fetcher,storage,buildId,newRequestId:ids===null?undefined:()=>ids[generated++]});
  const btn=text=>walk(nodes.desk).find(n=>n.tag==='button'&&n.textContent===text);
  const pane=()=>find(nodes.desk,'id','cw-desk-pane-agent-claude-test-a');
  const input=()=>find(pane(),'id','cw-test-a-question'),form=()=>find(pane(),'tag','form');
  return {entry,calls,doc,nodes,btn,pane,input,form,storage,get generated(){return generated;},
    setMedia({narrow=small,coarse=touch,fine=precise}){small=narrow;touch=coarse;precise=fine;for(const fn of mediaListeners)fn();},
    open(){btn('Claude (Test A)').dispatch('click');return pane();},
    type(text){input().value=text;input().dispatch('input');},
    launch:()=>form().dispatch('submit'),refresh:()=>find(pane(),'className','cw-chat-refresh').dispatch('click'),
    risk:()=>btn('I understand. Prepare a new question'),sent:()=>find(pane(),'data-test-a-question-text',''),
    status:()=>find(pane(),'role','status')};
}
const body=call=>JSON.parse(call.options.body);
const fixtureReady=url=>respond(url,state('ready'));

test('standalone /admin reads capability only, creates no receipt until explicit Send, and guides collapsed mobile menu',async()=>{
  const wrong=fixture(()=>{throw Error('not expected');},{path:'/'});
  assert.equal(wrong.entry,null);assert.equal(wrong.calls.length,0);
  const insecure=fixture(()=>{throw Error('not expected');},{scheme:'http'});
  await insecure.entry.ready;assert.equal(insecure.calls.length,0);assert.match(insecure.nodes.status.textContent,/HTTPS host/);
  let resolve;
  const f=fixture(url=>new Promise(r=>{resolve=()=>r(fixtureReady(url));}),{narrow:true});
  assert.equal(f.btn('Claude (Test A)'),undefined);assert.equal(f.nodes.desk.hidden,true);
  resolve();await f.entry.ready;
  assert.equal(f.calls.length,1);assert.equal(f.calls[0].options.method,'GET');assert.equal(f.generated,0);
  assert.equal(f.nodes.desk.hidden,false);assert.match(f.nodes.status.textContent,/Open Workspace menu, then Talk to an agent/);
  assert.equal(find(f.nodes.desk,'className','cw-desk-menu').open,false);
  assert.equal(f.pane().hidden,true);f.open();assert.equal(f.pane().hidden,false);
  assert.equal(f.input().maxLength,undefined);assert.equal(f.storage.writes.length,0);assert.equal(f.btn('Send').disabled,true);
  f.type('Question draft');assert.equal(f.generated,0);assert.equal(f.calls.length,1);
  f.btn('Connections').dispatch('click');
  assert.ok(find(f.nodes.desk,'textContent','Claude Test A is configured for this owner session. Open it under Talk to an agent.'));
  f.entry.end();
});
test('denied or malformed capability never lists Claude, admits a question or leaks a credential',async()=>{
  for(const kind of ['denied','unavailable','unknown','redirect','wrong-origin','no-store']){
    const f=fixture(url=>{
      switch(kind){
        case 'denied':return respond(url,{}, {code:403});
        case 'unavailable':return respond(url,{version:2,feature:'claude-test-a',available:false});
        case 'unknown':return respond(url,{available:true});
        case 'redirect':return respond(url,state('ready'),{redirected:true});
        case 'wrong-origin':return respond('https://another.invalid'+statusPath,state('ready'));
        case 'no-store':return respond(url,state('ready'),{headers:{'content-type':'application/json'}});
      }
    });
    await f.entry.ready;
    assert.equal(f.btn('Claude (Test A)'),undefined);assert.equal(f.btn('Send'),undefined);assert.equal(f.calls.length,1);assert.equal(f.generated,0);
    if(kind==='denied')assert.match(f.nodes.status.textContent,/owner email and the one-time code/);
    f.entry.end();
  }
});
test('exact typed question is sent once via POST v2 and shown verbatim; success permits an explicit distinct new question',async()=>{
  let settle;
  const f=fixture((url,opts,n)=>n===1?fixtureReady(url):n===2?new Promise(r=>{settle=()=>r(respond(url,state('launched',id1,{sessionUrl:session1})));}):
    respond(url,state('launched',id2,{sessionUrl:session2})));
  await f.entry.ready;f.open();f.type(typed);
  const send=f.btn('Send'),first=f.launch();await f.launch();
  assert.equal(f.calls.length,2);assert.equal(f.generated,1);assert.equal(send.disabled,true);assert.equal(f.input().focused,true);assert.equal(f.status().focused,undefined);assert.equal(f.form().hidden,false);
  const sent=f.calls[1];assert.equal(sent.url,origin+launchPath);assert.equal(sent.options.method,'POST');
  assert.deepEqual(body(sent),{version:2,requestId:id1,text:typed,observed:{receipt:null,answerState:'none'}});
  assert.equal(sent.options.credentials,'same-origin');assert.equal(sent.options.mode,'same-origin');
  assert.equal(sent.options.redirect,'manual');assert.equal(sent.options.cache,'no-store');
  assert.deepEqual(sent.options.headers,{accept:'application/json','content-type':'application/json'});
  assert.equal(f.sent().textContent,typed);
  settle();await first;
  assert.match(f.status().textContent,/Claude has started. The answer is in Claude./);
  const oldLink=find(f.pane(),'textContent','Open in Claude');
  assert.equal(oldLink.href,session1);assert.equal(oldLink.target,'_blank');assert.equal(oldLink.rel,'noopener noreferrer');assert.equal(oldLink.referrerPolicy,'no-referrer');
  const shell=f.pane().children[0],order=walk(shell);
  assert.ok(order.indexOf(f.status())<order.indexOf(oldLink));assert.ok(order.indexOf(oldLink)<order.indexOf(f.form()));
  assert.equal(oldLink.parent.parent.parent.tag,'header');
  assert.equal(oldLink['data-test-a-session-link'],'');
  assert.equal(f.input().value,'');assert.equal(f.sent().textContent,typed);assert.equal(f.form().hidden,false);
  f.btn('Overview').dispatch('click');f.open();assert.equal(f.calls.length,2);assert.equal(f.generated,1);
  f.type('A second harmless question');await f.launch();
  assert.deepEqual(body(f.calls[2]),{version:2,requestId:id2,text:'A second harmless question',observed:{receipt:id1,answerState:'none'}});
  assert.equal(f.sent().textContent,'A second harmless question');assert.equal(oldLink.href,'');
  const link=find(f.pane(),'textContent','Open in Claude');assert.equal(link.href,session2);assert.equal(f.generated,2);
  f.entry.end();assert.equal(link.href,'');assert.equal(link.textContent,'');
});
test('definite provider refusal and expired terminal allow a new explicit question, never auto retry',async()=>{
  const f=fixture((url,opts,n)=>n===1?fixtureReady(url):respond(url,state(n===2?'rejected':'expired',n===2?id1:id2)));
  await f.entry.ready;f.open();f.type(typed);await f.launch();
  assert.match(f.status().textContent,/did not accept/);assert.equal(f.form().hidden,false);
  assert.equal(f.input().value,'');assert.equal(f.input().focused,true);assert.equal(f.sent().textContent,typed);
  f.type('Another question');await f.launch();
  assert.equal(f.generated,2);assert.deepEqual(body(f.calls[2]),{version:2,requestId:id2,text:'Another question',observed:{receipt:id1,answerState:'none'}});
  assert.match(f.status().textContent,/receipt expired/);assert.equal(f.sent().textContent,'');assert.equal(f.form().hidden,false);
  await f.launch();assert.equal(f.calls.length,3);f.entry.end();
});
test('pending receipt blocks new question until matching read-only status settles',async()=>{
  const f=fixture((url,opts,n)=>respond(url,n===1?state('ready'):
    n===2?state('pending',id1):n===3?state('pending',id1):state('launched',id1,{sessionUrl:session1})));
  await f.entry.ready;f.open();f.type(typed);await f.launch();
  assert.equal(f.form().hidden,true);assert.equal(f.risk().disabled,true);await f.launch();
  await f.refresh();assert.equal(f.risk().disabled,true);assert.equal(f.form().hidden,true);
  await f.refresh();assert.equal(f.form().hidden,false);assert.equal(find(f.pane(),'tag','a').href,session1);
  assert.deepEqual(f.calls.map(c=>c.options.method),['GET','POST','GET','GET']);f.entry.end();
});
test('transport ambiguity requires manual exact status, separate duplicate-risk acknowledgement, and new question with prior receipt',async()=>{
  const f=fixture((url,opts,n)=>{
    if(n===1)return fixtureReady(url);if(n===2)throw Error('uncertain transport');
    if(n===3)return respond(url,state('unknown',id1));
    return respond(url,state('launched',id2,{sessionUrl:session2}));
  });
  await f.entry.ready;f.open();f.type(typed);await f.launch();
  assert.match(f.status().textContent,/could not be confirmed/);assert.equal(f.sent().textContent,typed);
  assert.equal(f.risk().disabled,true);assert.equal(f.form().hidden,true);
  await f.launch();assert.equal(f.calls.length,2);assert.equal(f.generated,1);
  await f.refresh();assert.equal(f.risk().disabled,false);assert.equal(f.form().hidden,true);
  f.risk().dispatch('click');assert.equal(f.calls.length,3);assert.equal(f.generated,1);assert.equal(f.input().value,'');
  assert.match(f.status().textContent,/acknowledged the earlier question may have arrived/);assert.equal(f.form().hidden,false);
  f.type('A deliberately new question');await f.launch();
  assert.deepEqual(body(f.calls[3]),{version:2,requestId:id2,text:'A deliberately new question',observed:{receipt:id1,answerState:'none'},acknowledgesUnknown:id1});
  assert.equal(find(f.pane(),'tag','a').href,session2);
  assert.deepEqual(f.calls.map(c=>c.options.method),['GET','POST','GET','POST']);f.entry.end();
});
test('absent or unrelated terminal receipt after local ambiguity still requires explicit prior ACK; unrelated active status blocks',async()=>{
  for(const status of [state('ready'),state('launched',other,{sessionUrl:session1}),state('rejected',other),state('expired',other)]){
    const f=fixture((url,opts,n)=>n===1?fixtureReady(url):n===2?respond(url,{}, {code:503}):n===3?respond(url,status):respond(url,state('pending',id2)));
    await f.entry.ready;f.open();f.type(typed);await f.launch();await f.refresh();
    assert.equal(f.risk().disabled,false);assert.equal(f.form().hidden,true);assert.equal(find(f.pane(),'tag','a'),undefined);
    f.risk().dispatch('click');f.type('Different deliberate question');await f.launch();
    assert.deepEqual(body(f.calls[3]),{version:2,requestId:id2,text:'Different deliberate question',observed:{receipt:status.receipt,answerState:'none'},acknowledgesUnknown:id1});f.entry.end();
  }
  for(const status of [state('pending',other),state('unknown',other)]){
    const f=fixture((url,opts,n)=>n===1?fixtureReady(url):n===2?respond(url,{}, {code:503}):respond(url,status));
    await f.entry.ready;f.open();f.type(typed);await f.launch();await f.refresh();
    assert.equal(f.risk().disabled,true);assert.equal(f.form().hidden,true);await f.launch();
    assert.equal(f.calls.length,3);assert.equal(f.generated,1);f.entry.end();
  }
});
test('a fresh status check revokes stale ambiguity acknowledgement and blocks another tab pending',async()=>{
  const f=fixture((url,opts,n)=>n===1?fixtureReady(url):n===2?respond(url,state('unknown',id1)):n===3?respond(url,state('unknown',id1)):respond(url,state('pending',other)));
  await f.entry.ready;f.open();f.type(typed);await f.launch();await f.refresh();f.risk().dispatch('click');f.type('New draft');
  await f.refresh();assert.equal(f.input().value,'New draft','a status check keeps what he typed');assert.equal(f.input().readOnly,true);assert.equal(f.risk().disabled,true);
  await f.launch();assert.equal(f.calls.length,4);assert.equal(f.generated,1);f.entry.end();
});
test('initial prior receipt does not mint or resend, expired is terminal, cap keeps known session link visible',async()=>{
  for(const kind of ['pending','unknown','rejected','expired','launched']){
    const f=fixture(url=>respond(url,state(kind,other,kind==='launched'?{sessionUrl:session1}:{})));
    await f.entry.ready;f.open();assert.equal(f.generated,0);assert.equal(f.calls.length,1);
    assert.equal(f.form().hidden,['pending','unknown'].includes(kind));
    if(kind==='unknown')assert.equal(f.risk().disabled,true);
    f.entry.end();
  }
  const f=fixture(url=>respond(url,state('launched',other,{sessionUrl:session1,canSubmit:false})));
  await f.entry.ready;f.open();assert.equal(f.form().hidden,true);assert.equal(find(f.pane(),'tag','a').href,session1);
  assert.equal(find(f.pane(),'textContent','Test limit reached for now. Check launch status again after older settled requests expire (within 24 hours).').hidden,false);
  await f.launch();assert.equal(f.calls.length,1);assert.equal(f.generated,0);f.entry.end();
});
test('exact 1000 UTF-16 limit without truncation; LF allowed, no trim, no other controls or lone surrogate',async()=>{
  assert.equal(questionLimit,1000);assert.equal(validQuestionText('😀'),true);assert.equal(validQuestionText('  31+27  '),true);
  assert.equal(validQuestionText('😀'.repeat(500)),true);assert.equal(validQuestionText('😀'.repeat(501)),false);
  assert.equal(validQuestionText('x\ny'),true);
  const f=fixture(url=>fixtureReady(url));
  await f.entry.ready;f.open();
  for(const bad of ['', '  ', 'a'.repeat(1001),'x\r','x\u0000','x\u0080','x\u2028','x\u2029','x\uD800','x\uDC00']){
    f.type(bad);assert.equal(f.btn('Send').disabled,true);await f.launch();
  }
  assert.equal(f.generated,0);assert.equal(f.calls.length,1);
  f.type('a'.repeat(1001));assert.equal(f.input().value.length,1001);assert.equal(f.btn('Send').disabled,true);
  assert.match(find(f.pane(),'id','cw-test-a-input-error').textContent,/too long/);
  assert.equal(find(f.pane(),'id','cw-test-a-count').textContent,'1001 of 1000 characters used');await f.launch();assert.equal(f.calls.length,1);
  f.type('😀'.repeat(500));assert.equal(f.btn('Send').disabled,false);
  assert.equal(find(f.pane(),'id','cw-test-a-count').textContent,'1000 of 1000 characters used');
  f.entry.end();
});
test('duplicate local generated ID never sends, stale server conflict leaves new question locked until manual status',async()=>{
  const a=fixture((url,opts,n)=>n===1?fixtureReady(url):respond(url,state('launched',id1,{sessionUrl:session1})),{ids:[id1,id1]});
  await a.entry.ready;a.open();a.type(typed);await a.launch();a.type('New text');await a.launch();
  assert.equal(a.calls.length,2);assert.match(find(a.pane(),'id','cw-test-a-input-error').textContent,/unique request/);a.entry.end();
  const b=fixture((url,opts,n)=>n===1?fixtureReady(url):respond(url,state('pending',other),{code:409}));
  await b.entry.ready;b.open();b.type(typed);await b.launch();
  assert.equal(b.form().hidden,true);assert.equal(b.risk().disabled,true);await b.refresh();
  assert.equal(b.risk().disabled,true);assert.equal(b.generated,1);b.entry.end();
});
test('auth denial after send and pagehide clear all local text, link and stale controls',async()=>{
  const f=fixture((url,opts,n)=>n===1?fixtureReady(url):respond(url,{}, {code:401}));
  await f.entry.ready;f.open();f.type(typed);const input=f.input(),sent=f.sent(),form=f.form();await f.launch();
  assert.equal(f.nodes.desk.hidden,true);assert.equal(f.nodes.desk.children.length,0);
  assert.match(f.nodes.status.textContent,/owner email and the one-time code/);
  assert.equal(input.value,'');assert.equal(sent.textContent,'');await form.dispatch('submit');assert.equal(f.calls.length,2);
  let resolve;
  const g=fixture((url,opts,n)=>n===1?fixtureReady(url):new Promise(r=>{resolve=()=>r(respond(url,state('launched',id1,{sessionUrl:session1})));}));
  await g.entry.ready;g.open();g.type(typed);const old=g.sent(),pending=g.launch(),signal=g.calls[1].options.signal;
  g.doc.defaultView.dispatch('pagehide');await pending;assert.equal(signal.aborted,true);assert.equal(g.nodes.desk.children.length,0);assert.equal(old.textContent,'');
  resolve();await Promise.resolve();await Promise.resolve();assert.equal(g.calls.length,2);
});
test('unsent text and sent questions have no time limit; both go when the page ends',async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:1000000});
  const f=fixture((url,opts,n)=>n===1?fixtureReady(url):respond(url,state('launched',id1,{sessionUrl:session1,answer:{state:'answered',text:'58',answeredAt:1}})));
  await f.entry.ready;f.open();f.type(typed);const going=f.launch();f.type('Follow-up');await going;
  t.mock.timers.tick(7200000);assert.equal(f.input().value,'Follow-up');assert.equal(f.sent().textContent,typed);assert.equal(f.calls.length,2);
  assert.ok(!walk(f.pane()).some(n=>/five minutes/.test(n.textContent??'')));
  const kept=[f.input(),f.sent()];f.entry.end();assert.equal(kept[0].value,'');assert.equal(kept[1].textContent,'');
});
test('strict status v2 and exact receipt/session suffix validation',()=>{
  assert.equal(claudeFreshSessionUrl(session1),session1);
  assert.equal(normalizeStatus(state('ready')).receipt,null);assert.equal(normalizeStatus(state('ready',id1)),null);
  assert.equal(normalizeStatus(state('pending',null)),null);assert.equal(normalizeStatus(state('ready',null,{canSubmit:'yes'})),null);
  for(const bad of ['https://claude.ai.evil.invalid/code/cse_Synthetic123','https://user@claude.ai/code/cse_Synthetic123','https://claude.ai:443/code/cse_Synthetic123',
    'https://claude.ai/code/cse_Synthetic123?next=x','https://claude.ai/code/cse_Synthetic123#x','https://claude.ai/chat/cse_Synthetic123','javascript:alert(1)']){
    assert.equal(claudeFreshSessionUrl(bad),null);assert.equal(normalizeStatus(state('launched',id1,{sessionUrl:bad})),null);
  }
  for(const suffix of ['\n','\r','\r\n','\u2028','\u2029']){
    assert.equal(normalizeStatus(state('pending',id1+suffix)),null);
    assert.equal(claudeFreshSessionUrl(session1+suffix),null);
    assert.equal(normalizeStatus(state('launched',id1,{sessionUrl:session1+suffix})),null);
  }
  assert.equal(claudeFreshSessionUrl('https://claude.ai/code/cse_A'),null);
  assert.equal(claudeFreshSessionUrl('https://claude.ai/code/cse_'+ 'a'.repeat(81)),null);
  assert.equal(normalizeStatus(state('pending','a'.repeat(65))),null);
  assert.equal(normalizeStatus(state('pending',id1,{sessionUrl:session1})),null);
  assert.equal(normalizeStatus(state('answered',id1)),null);
  assert.equal(normalizeStatus({...state('ready'),version:1}),null);
});
test('invalid client payload and oversized status response fail closed without arbitrary call',async()=>{
  let calls=0;
  const client=createTestAClient(origin,async url=>{calls++;return respond(url,calls===1?{...state('ready'),junk:'x'.repeat(5000)}:state('ready'));});
  for(const payload of [null,{}, {requestId:'bad',text:typed},{requestId:id1,text:'\r'},{requestId:id1,text:typed,acknowledgesUnknown:id1}]){
    assert.equal((await client.launch(payload)).kind,'unknown');
  }
  assert.equal(calls,0);assert.equal((await client.check()).kind,'unknown');assert.equal(calls,1);
  assert.equal((await client.check()).kind,'status');assert.equal(calls,2);
  client.end();assert.equal((await client.check()).kind,'unknown');assert.equal(calls,2);
});
test('15-second timeout remains ambiguous; late response ignored, manual absent-ID ACK only distinct new POST',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  let resolve;
  const f=fixture((url,opts,n)=>n===1?fixtureReady(url):n===2?new Promise(r=>{resolve=()=>r(respond(url,state('launched',id1,{sessionUrl:session1})));}):
    n===3?fixtureReady(url):respond(url,state('launched',id2,{sessionUrl:session2})));
  await f.entry.ready;f.open();f.type(typed);const pending=f.launch(),signal=f.calls[1].options.signal;
  t.mock.timers.tick(14999);assert.equal(signal.aborted,false);t.mock.timers.tick(1);await pending;assert.equal(signal.aborted,true);
  assert.equal(f.calls[0].options.signal.aborted,false);assert.match(f.status().textContent,/could not be confirmed/);
  resolve();await Promise.resolve();await Promise.resolve();assert.equal(find(f.pane(),'tag','a'),undefined);
  await f.launch();assert.equal(f.calls.length,2);await f.refresh();assert.equal(f.risk().disabled,false);
  f.risk().dispatch('click');f.type('Another question after acknowledgement');await f.launch();
  assert.deepEqual(body(f.calls[3]),{version:2,requestId:id2,text:'Another question after acknowledgement',observed:{receipt:null,answerState:'none'},acknowledgesUnknown:id1});
  assert.equal(find(f.pane(),'tag','a').href,session2);f.entry.end();
});
test('pagehide aborts pending initial GET and local close aborts pending launch without stale rendering',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  let resolveCheck;
  const f=fixture(url=>new Promise(r=>{resolveCheck=()=>r(fixtureReady(url));}));
  const check=f.calls[0].options.signal;
  f.doc.defaultView.dispatch('pagehide');await f.entry.ready;assert.equal(check.aborted,true);assert.equal(f.nodes.desk.hidden,true);
  resolveCheck();await Promise.resolve();await Promise.resolve();assert.equal(f.btn('Claude (Test A)'),undefined);assert.equal(f.calls.length,1);
  let resolveSend;const g=fixture((url,opts,n)=>n===1?fixtureReady(url):new Promise(r=>{resolveSend=()=>r(respond(url,state('launched',id1,{sessionUrl:session1})));}));
  await g.entry.ready;g.open();g.type(typed);const sent=g.sent(),form=g.form(),pending=g.launch();
  const launch=g.calls[1].options.signal;g.nodes.close.dispatch('click');await pending;
  assert.equal(launch.aborted,true);assert.equal(g.nodes.desk.children.length,0);assert.equal(sent.textContent,'');
  resolveSend();await Promise.resolve();await Promise.resolve();t.mock.timers.tick(15000);await form.dispatch('submit');
  assert.equal(g.calls.length,2);
});

test('cap conflict clearly exhausts the pilot; manual GET may show an explicitly different earlier session but no new send',async()=>{
  const exhausted=state('launched',other,{sessionUrl:session1,canSubmit:false});
  const f=fixture((url,opts,n)=>n===1?fixtureReady(url):n===2?respond(url,exhausted,{code:409}):respond(url,exhausted));
  await f.entry.ready;f.open();f.type(typed);await f.launch();
  assert.match(f.status().textContent,/Test limit reached/);
  assert.equal(f.form().hidden,true);assert.equal(f.risk().disabled,true);
  assert.equal(find(f.pane(),'textContent','Test limit reached for now. Check launch status again after older settled requests expire (within 24 hours).').hidden,false);
  await f.refresh();
  assert.match(f.status().textContent,/original question remains unconfirmed/);
  const prior=find(f.pane(),'textContent','Open the earlier Claude session (not this question)');assert.equal(prior.href,session1);
  await f.launch();assert.deepEqual(f.calls.map(c=>c.options.method),['GET','POST','GET']);assert.equal(f.generated,1);f.entry.end();
});

test('rolling capacity can recover only after manual GET projects availability; no automatic send',async()=>{
  const exhausted=state('launched',other,{sessionUrl:session1,canSubmit:false});
  const available=state('expired',other,{canSubmit:true});
  const f=fixture((url,opts,n)=>n===1?respond(url,exhausted):n===2?respond(url,available):respond(url,state('launched',id1,{sessionUrl:session2})));
  await f.entry.ready;f.open();assert.equal(f.form().hidden,true);
  assert.match(find(f.pane(),'textContent','Test limit reached for now. Check launch status again after older settled requests expire (within 24 hours).').textContent,/within 24 hours/);
  await f.refresh();assert.equal(f.form().hidden,false);assert.equal(f.generated,0);assert.equal(f.calls.length,2);
  f.type('New question after capacity recovered');await f.launch();
  assert.deepEqual(body(f.calls[2]),{version:2,requestId:id1,text:'New question after capacity recovered',observed:{receipt:other,answerState:'none'}});f.entry.end();
});
test('same-tab reload retains opaque unresolved marker; absent receipt requires manual status and deliberate ACK before new send',async()=>{
  const storage=fakeStorage();let late;
  const first=fixture((url,opts,n)=>n===1?fixtureReady(url):new Promise(r=>{late=()=>r(respond(url,state('launched',id1,{sessionUrl:session1})));}),{storage});
  await first.entry.ready;first.open();first.type(typed);assert.equal(storage.writes.length,0);
  const pending=first.launch();assert.equal(storage.writes.length,1);
  assert.deepEqual(JSON.parse([...storage.data.values()][0]),{requestId:id1,timestamp});
  assert.doesNotMatch([...storage.data.values()][0],/31|Explain briefly/);
  const sent=first.sent();first.doc.defaultView.dispatch('pagehide');await pending;
  assert.equal(sent.textContent,'');assert.equal(storage.data.size,1);
  const second=fixture((url,opts,n)=>n<=2?fixtureReady(url):respond(url,state('launched',id2,{sessionUrl:session2})),{storage,ids:[id2,id3]});
  await second.entry.ready;second.open();assert.equal(second.form().hidden,true);assert.equal(second.risk().disabled,true);
  assert.match(second.status().textContent,/earlier question from this tab remains unconfirmed/);
  assert.equal(second.generated,0);assert.equal(second.calls.length,1);assert.equal(storage.writes.length,1);
  late();await Promise.resolve();await Promise.resolve();assert.equal(find(second.pane(),'tag','a'),undefined);
  await second.launch();assert.equal(second.calls.length,1);await second.refresh();
  assert.equal(second.risk().disabled,false);second.risk().dispatch('click');
  assert.equal(second.calls.length,2);second.type('New question after reload\nPlease answer.');
  await second.launch();
  assert.deepEqual(body(second.calls[2]),{version:2,requestId:id2,text:'New question after reload\nPlease answer.',observed:{receipt:null,answerState:'none'},acknowledgesUnknown:id1});
  assert.deepEqual(JSON.parse(storage.writes[1].value),{requestId:id2,timestamp});
  assert.equal(storage.data.size,0);assert.equal(find(second.pane(),'tag','a').href,session2);second.entry.end();
});
test('matching terminal result after reload clears only its own marker and permits an explicit new question',async()=>{
  const storage=fakeStorage(),marker=createTabMarker(storage);assert.equal(marker.set(id1,null),true);
  const f=fixture((url,opts,n)=>n===1?respond(url,state('launched',id1,{sessionUrl:session1})):respond(url,state('rejected',id2)),{storage,ids:[id2]});
  await f.entry.ready;f.open();assert.equal(storage.data.size,0);assert.equal(f.input().value,'');
  assert.equal(f.sent().textContent,undefined);assert.equal(f.form().hidden,false);assert.equal(f.generated,0);
  f.type('A fresh question');await f.launch();assert.deepEqual(body(f.calls[1]),{version:2,requestId:id2,text:'A fresh question',observed:{receipt:id1,answerState:'none'}});
  assert.equal(storage.data.size,0);f.entry.end();
});
test('unavailable, malformed, changed or failed-write tab marker blocks Send without deleting uncertainty',async()=>{
  const blocked=fixture(url=>fixtureReady(url),{storage:fakeStorage({failRead:true})});
  await blocked.entry.ready;blocked.open();assert.equal(blocked.form().hidden,true);await blocked.launch();
  assert.equal(blocked.calls.length,1);assert.equal(blocked.generated,0);blocked.entry.end();
  const corrupt=fakeStorage();assert.equal(createTabMarker(corrupt).set(id1,null),true);
  const key=[...corrupt.data.keys()][0];corrupt.data.set(key,JSON.stringify({requestId:id1,timestamp,text:'not permitted'}));
  const c=fixture(url=>fixtureReady(url),{storage:corrupt});await c.entry.ready;c.open();
  assert.equal(c.form().hidden,true);assert.equal(corrupt.removals.length,0);assert.equal(c.generated,0);c.entry.end();
  const deniedWrite=fakeStorage({failWrite:true}),d=fixture(url=>fixtureReady(url),{storage:deniedWrite});
  await d.entry.ready;d.open();d.type(typed);await d.launch();
  assert.equal(d.calls.length,1);assert.match(d.status().textContent,/No question was sent/);assert.equal(d.input().readOnly,true);assert.equal(d.btn('Send').disabled,true);d.entry.end();
  const changed=fakeStorage(),e=fixture(url=>fixtureReady(url),{storage:changed});await e.entry.ready;e.open();e.type(typed);
  assert.equal(createTabMarker(changed).set(other,null),true);await e.launch();
  assert.equal(e.calls.length,1);assert.equal(createTabMarker(changed).read().requestId,other);assert.equal(e.input().readOnly,true);e.entry.end();
});
test('failed marker clear leaves exact unresolved marker and blocks a second send despite terminal link',async()=>{
  const storage=fakeStorage({failClear:true});
  const f=fixture((url,opts,n)=>n===1?fixtureReady(url):respond(url,state('launched',id1,{sessionUrl:session1})),{storage});
  await f.entry.ready;f.open();f.type(typed);await f.launch();
  assert.equal(find(f.pane(),'tag','a').href,session1);assert.equal(f.form().hidden,true);
  assert.equal(createTabMarker(storage).read().requestId,id1);await f.launch();assert.equal(f.calls.length,2);f.entry.end();
});
test('default ID includes stable explicit-send timestamp and random suffix; no ID created/stored on page opening',async t=>{
  const now=1770000000123;t.mock.timers.enable({apis:['Date','setTimeout'],now});
  const storage=fakeStorage();let settle;
  const f=fixture((url,opts,n)=>n===1?fixtureReady(url):new Promise(r=>{settle=()=>r(respond(url,state('launched',JSON.parse(opts.body).requestId,{sessionUrl:session1})));}),{storage,ids:null});
  await f.entry.ready;f.open();assert.equal(storage.writes.length,0);assert.equal(f.calls.length,1);
  f.type(typed);assert.equal(storage.writes.length,0);const pending=f.launch(),sent=body(f.calls[1]);
  assert.match(sent.requestId,/^q2_1770000000123_[A-Za-z0-9_-]{22,43}(?![\s\S])/u);
  assert.deepEqual(JSON.parse(storage.writes[0].value),{requestId:sent.requestId,timestamp:now});
  await f.launch();assert.equal(f.calls.length,2);assert.equal(storage.writes.length,1);
  settle();await pending;assert.equal(storage.data.size,0);f.entry.end();
});

const documentedSession='https://claude.ai/code/session_01HJKLMNOPQRSTUVWXYZ';
const futureId='q2_1770000600000_fixture_request_000001';
const clockAhead=requestId=>({version:2,feature:'claude-test-a',available:true,error:'request-clock-ahead',requestId});
function accessRedirect(url){
  // A browser manual redirect exposes no destination or body. Never follow it.
  return {type:'opaqueredirect',status:0,url:'',redirected:false};
}
test('both observed cse_ and documented session_ links pass exact host/path/ID checks and are displayed',async()=>{
  assert.equal(claudeFreshSessionUrl(session1),session1);
  assert.equal(claudeFreshSessionUrl(documentedSession),documentedSession);
  for(const url of [session1,documentedSession]){
    const f=fixture((path,opts,n)=>n===1?fixtureReady(path):respond(path,state('launched',id1,{sessionUrl:url})));
    await f.entry.ready;f.open();f.type(typed);await f.launch();
    assert.match(f.status().textContent,/Claude has started/);
    assert.equal(find(f.pane(),'textContent','Open in Claude').href,url);
    assert.equal(f.calls.length,2);f.entry.end();
  }
  for(const bad of [
    'http://claude.ai/code/session_01HJKLMNOPQRSTUVWXYZ','https://claude.ai.evil.invalid/code/session_01HJKLMNOPQRSTUVWXYZ',
    'https://name@claude.ai/code/session_01HJKLMNOPQRSTUVWXYZ','https://claude.ai:443/code/session_01HJKLMNOPQRSTUVWXYZ',
    'https://claude.ai/chat/session_01HJKLMNOPQRSTUVWXYZ',documentedSession+'/',documentedSession+'?x=1',documentedSession+'#x',
    'https://claude.ai/code/%73ession_01HJKLMNOPQRSTUVWXYZ','https://claude.ai/code/SESSION_01HJKLMNOPQRSTUVWXYZ',
    'https://claude.ai/code/session_01HJKLMNO-PQRSTUVWXYZ','https://claude.ai/code/session_01HJKLMNO_PQRSTUVWXYZ',
    'https://claude.ai/code/session_'+'a'.repeat(11),'https://claude.ai/code/session_'+'a'.repeat(81),
    ...['\n','\r','\r\n','\u2028','\u2029',' '].map(suffix=>documentedSession+suffix)
  ]){
    assert.equal(claudeFreshSessionUrl(bad),null);assert.equal(normalizeStatus(state('launched',id1,{sessionUrl:bad})),null);
  }
});
test('matching authenticated clock rejection is definitely not sent; clear only new marker and require manual check/new explicit question',async()=>{
  const storage=fakeStorage(),f=fixture((url,opts,n)=>n===1?fixtureReady(url):
    n===2?respond(url,clockAhead(futureId),{code:400}):n===3?fixtureReady(url):respond(url,state('launched',id2,{sessionUrl:documentedSession})),
    {storage,ids:[futureId,id2]});
  await f.entry.ready;f.open();f.type(typed);await f.launch();
  assert.match(f.status().textContent,/No question was sent. Check your phone’s date and time/);
  assert.equal(storage.data.size,0);assert.equal(f.sent().textContent,'');assert.equal(f.form().hidden,false);assert.equal(f.input().readOnly,true);assert.equal(f.input().value,typed);assert.equal(f.calls.length,2);
  await f.launch();assert.equal(f.calls.length,2);await f.refresh();assert.equal(f.form().hidden,false);assert.equal(f.input().value,typed);
  f.type('A new question after changing phone time');await f.launch();
  assert.deepEqual(body(f.calls[3]),{version:2,requestId:id2,text:'A new question after changing phone time',observed:{receipt:null,answerState:'none'}});
  assert.equal(find(f.pane(),'tag','a').href,documentedSession);assert.equal(storage.data.size,0);f.entry.end();
});
test('clock rejection of an ACK did not settle the earlier unknown; restore exact old marker and require a new risk confirmation',async()=>{
  const storage=fakeStorage();
  const f=fixture((url,opts,n)=>{
    if(n===1)return fixtureReady(url);if(n===2)throw Error('uncertain first send');
    if(n===3||n===5)return respond(url,state('unknown',id1));
    if(n===4)return respond(url,clockAhead(futureId),{code:400});
    return respond(url,state('launched',id3,{sessionUrl:documentedSession}));
  },{storage,ids:[id1,futureId,id3]});
  await f.entry.ready;f.open();f.type(typed);await f.launch();await f.refresh();
  f.risk().dispatch('click');f.type('Clock is fast');await f.launch();
  assert.match(f.status().textContent,/This new question was not sent/);assert.match(f.status().textContent,/earlier question may have arrived/);
  assert.equal(createTabMarker(storage).read().requestId,id1);assert.equal(f.form().hidden,false);assert.equal(f.input().readOnly,true);assert.equal(f.input().value,'Clock is fast');assert.equal(f.risk().disabled,true);
  await f.launch();assert.equal(f.calls.length,4);await f.refresh();assert.equal(f.risk().disabled,false);
  f.risk().dispatch('click');f.type('Corrected clock, deliberate new question');await f.launch();
  assert.deepEqual(body(f.calls[5]),{version:2,requestId:id3,text:'Corrected clock, deliberate new question',observed:{receipt:id1,answerState:'none'},acknowledgesUnknown:id1});
  assert.equal(find(f.pane(),'tag','a').href,documentedSession);assert.equal(storage.data.size,0);f.entry.end();
});
test('clock-like or malformed uncorrelated errors never claim not sent or clear the unresolved marker',async()=>{
  for(const reply of [
    (url)=>respond(url,clockAhead(id2),{code:400}),
    (url)=>respond(url,{...clockAhead(futureId),requestId:undefined},{code:400}),
    (url)=>respond(url,{...clockAhead(futureId),version:1},{code:400}),
    (url)=>respond(url,{...clockAhead(futureId),error:'generic-error'},{code:400}),
    (url)=>respond(url,{...clockAhead(futureId),extra:'unexpected'},{code:400}),
    (url)=>respond('https://wrong.invalid'+launchPath,clockAhead(futureId),{code:400}),
    (url)=>respond(url,clockAhead(futureId),{code:400,headers:{'content-type':'application/json'}}),
    (url)=>respond(url,clockAhead(futureId),{code:400,redirected:true})
  ]){
    const storage=fakeStorage(),f=fixture((url,opts,n)=>n===1?fixtureReady(url):reply(url),{storage,ids:[futureId]});
    await f.entry.ready;f.open();f.type(typed);await f.launch();
    assert.equal(createTabMarker(storage).read().requestId,futureId);
    if(f.nodes.desk.hidden){assert.match(f.nodes.status.textContent,/sign in again/i);assert.doesNotMatch(f.nodes.status.textContent,/not sent/i);}
    else {assert.match(f.status().textContent,/could not be confirmed/);assert.doesNotMatch(f.status().textContent,/not sent/i);}
    assert.equal(f.calls.length,2);f.entry.end();
  }
});
test('manual opaque Access redirect asks to sign in again; POST ambiguity remains stored and never auto resends',async()=>{
  const storage=fakeStorage();
  const initial=fixture(url=>accessRedirect(url),{storage});
  await initial.entry.ready;assert.match(initial.nodes.status.textContent,/Sign in again/);
  assert.equal(initial.nodes.desk.hidden,true);assert.equal(initial.calls.length,1);
  assert.equal(initial.calls[0].options.redirect,'manual');assert.equal(storage.writes.length,0);
  const send=fixture((url,opts,n)=>n===1?fixtureReady(url):accessRedirect(url),{storage});
  await send.entry.ready;send.open();send.type(typed);const oldForm=send.form(),sent=send.sent();await send.launch();
  assert.match(send.nodes.status.textContent,/Sign in again/);assert.match(send.nodes.status.textContent,/earlier question may have arrived/);
  assert.doesNotMatch(send.nodes.status.textContent,/not sent/i);assert.equal(sent.textContent,'');
  assert.equal(createTabMarker(storage).read().requestId,id1);await oldForm.dispatch('submit');assert.equal(send.calls.length,2);
  const reopen=fixture(url=>fixtureReady(url),{storage,ids:[id2]});
  await reopen.entry.ready;reopen.open();assert.equal(reopen.form().hidden,true);assert.equal(reopen.risk().disabled,true);
  assert.match(reopen.status().textContent,/earlier question from this tab remains unconfirmed/);
  await reopen.launch();assert.equal(reopen.calls.length,1);await reopen.refresh();assert.equal(reopen.risk().disabled,false);
  assert.equal(reopen.calls.length,2);reopen.entry.end();assert.equal(createTabMarker(storage).read().requestId,id1);
});
test('manual read redirect after uncertain send preserves old marker and asks to sign in again',async()=>{
  const storage=fakeStorage(),f=fixture((url,opts,n)=>n===1?fixtureReady(url):n===2?respond(url,state('unknown',id1)):accessRedirect(url),{storage});
  await f.entry.ready;f.open();f.type(typed);await f.launch();await f.refresh();
  assert.match(f.nodes.status.textContent,/Sign in again/);assert.match(f.nodes.status.textContent,/earlier question may have arrived/);
  assert.equal(createTabMarker(storage).read().requestId,id1);assert.equal(f.calls.length,3);
});

test('reload after ambiguous ACK with a different unresolved current receipt gives safe read-only guidance without permitting another ACK or send',async()=>{
 const storage=fakeStorage();
 const first=fixture((url,opts,n)=>n===1?fixtureReady(url):n===2?respond(url,state('unknown',id1)):n===3?respond(url,state('unknown',id1)):(()=>{throw Error('second request did not arrive');})(),{storage});
 await first.entry.ready;first.open();first.type(typed);await first.launch();await first.refresh();first.risk().dispatch('click');first.type('A second deliberate question');await first.launch();
 assert.equal(createTabMarker(storage).read().requestId,id2);first.entry.end();
 const reload=fixture(url=>respond(url,state('unknown',id1)),{storage,ids:[id3]});
 await reload.entry.ready;reload.open();await reload.refresh();
 assert.match(reload.status().textContent,/open this page in a new tab to view the reported status/);
 assert.match(reload.status().textContent,/Do not send another question until both attempts are reconciled/);
 assert.equal(reload.risk().disabled,true);assert.equal(reload.form().hidden,true);
 reload.risk().dispatch('click');await reload.launch();assert.equal(reload.calls.length,2);
 assert.equal(createTabMarker(storage).read().requestId,id2);reload.entry.end();
});
test('expired access provides same-tab sign-in link and retains unresolved receipt, no automatic navigation or send',async()=>{
 const storage=fakeStorage(),f=fixture((url,opts,n)=>n===1?fixtureReady(url):accessRedirect(url),{storage});
 await f.entry.ready;f.open();f.type(typed);await f.launch();
 const link=find(f.nodes.status,'tag','a');assert.equal(link.href,'/admin');assert.equal(link.textContent,'Sign in again');assert.equal(link.target,undefined);
 assert.match(f.nodes.status.textContent,/After signing in again in this tab/);assert.doesNotMatch(f.nodes.status.textContent,/Reopen this tab|not sent/i);
 assert.equal(createTabMarker(storage).read().requestId,id1);assert.equal(f.calls.length,2);
});

const waiting={state:'waiting',expiresAt:1766901800000};
const answered={state:'answered',text:'58\n<img src=x onerror=alert(1)>',answeredAt:1766900042000};
const ansStatus=f=>find(f.pane(),'data-test-a-answer-status','');
const ansText=f=>find(f.pane(),'data-test-a-answer-text','');
test('optional answer states distinguish off, missing, waiting, answered and expired; exact answer is plain text',async()=>{
 for (const [answer,label] of [[undefined,'Answers stay in Claude.'],[{state:'none'},'No answer is available'],[waiting,''],[answered,''],[{state:'expired'},'No answer can arrive here any more']]){
  const f=fixture(url=>respond(url,state('launched',id1,{sessionUrl:session1,...(answer?{answer}:{})})));
  await f.entry.ready;f.open();assert.ok(ansStatus(f).textContent.includes(label));
  assert.equal(panel(f).hidden,answer?.state==='waiting');
  if(answer?.state==='waiting'){assert.equal(ansStatus(f).textContent,'');assert.equal(spoken(f).textContent,'');}
  assert.equal(ansText(f).textContent,answer?.state==='answered'?answer.text:'');assert.equal(ansText(f).children.length,0);
  f.entry.end();
 }
});
test('a new question needs acknowledgement while the answer is waited for, and none once it has arrived; no automatic new launch',async()=>{
 const f=fixture((url,opts,n)=>n===1?respond(url,state('launched',id1,{sessionUrl:session1,answer:waiting})):
 n===2?respond(url,state('launched',id1,{sessionUrl:session1,answer:answered})):respond(url,state('launched',id2,{sessionUrl:session2,answer:waiting})),{ids:[id2]});
 await f.entry.ready;f.open();f.type('new question');
 const confirm=()=>f.btn('Send another question');
 await f.launch();assert.equal(f.calls.length,1);assert.equal(f.btn('Send').disabled,true);
 confirm().dispatch('click');assert.equal(f.calls.length,1);assert.equal(f.btn('Send').disabled,false);
 await f.refresh();assert.equal(f.btn('Send').disabled,false);assert.match(ansText(f).textContent,/58/);
 assert.equal(confirm().disabled,true);await f.launch();assert.equal(f.calls.length,3);
 assert.equal(body(f.calls[2]).text,'new question');assert.equal(ansText(f).textContent,'');f.entry.end();
});
test('answer can arrive independently of pending or unknown launch; does not imply launch confirmation or authorize resend',async()=>{
 for(const kind of ['pending','unknown']){
  const f=fixture((url,opts,n)=>n===1?fixtureReady(url):respond(url,state(kind,id1,{answer:answered})));
  await f.entry.ready;f.open();f.type(typed);await f.launch();
  assert.equal(ansText(f).textContent,answered.text);assert.equal(f.form().hidden,true);
  await f.launch();assert.equal(f.calls.length,2);const retained=ansText(f);f.entry.end();assert.equal(retained.textContent,'');
 }
});
test('waiting answer polls only read-only status; answering stops further polls and never acknowledges launch uncertainty',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const f=fixture((url,opts,n)=>respond(url,state('unknown',id1,{answer:n===1?waiting:answered})));
 await f.entry.ready;f.open();assert.equal(f.risk().disabled,true);
 t.mock.timers.tick(15000);
 // Fake async response streams finish on microtasks.
 for(let i=0;i<50;i++)await Promise.resolve();
 assert.equal(f.calls.length,2);assert.equal(f.calls[1].options.method,'GET');assert.equal(ansText(f).textContent,answered.text);assert.equal(f.risk().disabled,true);
 t.mock.timers.tick(60000);assert.equal(f.calls.length,2);f.entry.end();assert.equal(f.calls.length,2);
});
test('an answer the server accepts is shown: the limit counts characters, not UTF-16 units',()=>{
  const read=text=>normalizeStatus(state('launched',id1,{sessionUrl:session1,answer:{state:'answered',text,answeredAt:1766900042000}}));
  for(const text of ['a'.repeat(7999)+'\u{1F600}','\u{1F600}'.repeat(8000)])
    assert.equal(read(text)?.answer.text,text);
  assert.equal(read('\u{1F600}'.repeat(8001)),null);
  assert.equal(read('a'.repeat(8000)+'\u{1F600}'),null);
});

test('valid 8000-unit answer fits bounded JSON; malformed/oversized answers and non-receipt responses remain unverified',async()=>{
 const escaped=String.fromCharCode(1).repeat(8000);
 const replies=[state('launched',id1,{sessionUrl:session1,answer:{state:'answered',text:escaped,answeredAt:1766900042000}}),
 state('launched',id1,{sessionUrl:session1,answer:{state:'answered',text:'x'.repeat(8001),answeredAt:1766900042000}}),
 state('ready',null,{answer:answered}),state('pending',id1,{answer:{state:'waiting',expiresAt:-1}}),state('pending',id1,{answer:{state:'none',text:'unexpected'}})];
 let i=0;const client=createTestAClient(origin,url=>respond(url,replies[i++]));
 assert.equal((await client.check()).state.answer.text,escaped);
 for(let j=1;j<replies.length;j++)assert.equal((await client.check()).kind,'unknown');client.end();
});

test('revised answer contract rejects answers on definite launch refusal and permits earlier expired or answered reports even with replies off',async()=>{
 for(const answer of [waiting,answered,{state:'expired'}])assert.equal(normalizeStatus(state('rejected',id1,{answer})),null);
 assert.equal(normalizeStatus(state('rejected',id1,{answer:{state:'none'}})).answer.state,'none');
 for(const answer of [answered,{state:'expired'}]){
  const f=fixture(url=>respond(url,state('launched',id1,{sessionUrl:session1,answer})));
  await f.entry.ready;f.open();assert.equal(ansText(f).textContent,answer.state==='answered'?answer.text:'');
  if(answer.state==='expired')assert.match(ansStatus(f).textContent,/longer than 30 minutes, or CrewWard was updated/);
  f.entry.end();
 }
});
// Counts every DOM write below a node, including writes of an equal value.
function watchWrites(root){
 const writes=[];
 for(const node of walk(root)){
  for(const key of ['textContent','hidden','disabled','value','href','tabIndex']){
   let held=node[key];Object.defineProperty(node,key,{configurable:true,get:()=>held,set(next){writes.push(key);held=next;}});
  }
  for(const key of ['append','prepend','replaceChildren','remove','setAttribute','focus']){
   const real=node[key];node[key]=function(...args){writes.push(key);return real.apply(this,args);};
  }
 }
 return writes;
}
const spoken=f=>find(f.pane(),'data-test-a-answer-spoken','');
const panel=f=>find(f.pane(),'aria-label','Claude answer');
const link=f=>find(f.pane(),'data-test-a-session-link','');
const nextPoll=async t=>{t.mock.timers.tick(15000);for(let i=0;i<50;i++)await Promise.resolve();};
test('an unchanged poll writes nothing to the page; a failed poll keeps the form, link and draft and tries again',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});let fail=false;
 const f=fixture(url=>{if(fail)throw Error('offline');return respond(url,state('launched',id1,{sessionUrl:session1,answer:waiting}));});
 await f.entry.ready;f.open();f.btn('Send another question').dispatch('click');f.type('Next question');
 t.mock.timers.tick(10000);const anchor=link(f),writes=watchWrites(f.pane());
 t.mock.timers.tick(5000);for(let i=0;i<50;i++)await Promise.resolve();
 for(let n=3;n<6;n++){assert.equal(f.calls.length,n-1);assert.deepEqual(writes,[]);await nextPoll(t);}
 fail=true;await nextPoll(t);assert.deepEqual(writes,['textContent','hidden']);assert.match(ansStatus(f).textContent,/Trying again/);assert.equal(panel(f).hidden,false);
 assert.equal(f.form().hidden,false);assert.equal(f.input().value,'Next question');assert.equal(f.btn('Send').disabled,false);
 fail=false;await nextPoll(t);assert.deepEqual(writes,['textContent','hidden','textContent','hidden']);assert.equal(ansStatus(f).textContent,'');assert.equal(panel(f).hidden,true);
 assert.equal(link(f),anchor);f.entry.end();
});
test('an answer arriving mid-draft keeps the form, draft and link, moves no focus, and leaves Send ready',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const f=fixture((url,opts,n)=>respond(url,state('launched',id1,{sessionUrl:session1,answer:n<3?waiting:answered})));
 await f.entry.ready;f.open();f.btn('Send another question').dispatch('click');f.type('Next question');
 const anchor=link(f),input=f.input(),form=f.form();await nextPoll(t);
 const writes=watchWrites(f.pane());await nextPoll(t);
 assert.equal(ansText(f).textContent,answered.text);assert.equal(link(f),anchor);assert.equal(f.input(),input);assert.equal(f.form(),form);
 assert.equal(form.hidden,false);assert.equal(input.disabled,false);assert.equal(input.value,'Next question');
 for(const key of ['focus','replaceChildren','append','remove','value','href'])assert.ok(!writes.includes(key),key);
 assert.equal(f.btn('Send').disabled,false);assert.equal(f.btn('Send another question').disabled,true);f.entry.end();
});
test('a question sent while a poll is still in flight goes once, and the late poll result is ignored',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});let late;
 const f=fixture((url,opts,n)=>n===2?new Promise(done=>{late=()=>done(respond(url,state('launched',id1,{sessionUrl:session1,answer:answered})));}):
  respond(url,opts.method==='POST'?state('launched',id2,{sessionUrl:session2,answer:waiting}):state('launched',id1,{sessionUrl:session1,answer:waiting})),{ids:[id2]});
 await f.entry.ready;f.open();f.btn('Send another question').dispatch('click');f.type('Second');await nextPoll(t);
 assert.equal(f.form().hidden,false);await f.launch();assert.equal(f.calls.length,3);assert.equal(link(f).href,session2);
 late();for(let i=0;i<50;i++)await Promise.resolve();
 assert.equal(link(f).href,session2);assert.equal(ansText(f).textContent,'');assert.equal(ansStatus(f).textContent,'');assert.equal(panel(f).hidden,true);f.entry.end();
});
test('the answer is announced once and politely; a long one by its beginning; the answer region is labelled and focusable',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 for(const [text,said] of [['58','Claude answered: 58'],['🌞'.repeat(201),'Claude answered. It begins: '+'🌞'.repeat(200)+'… The full answer is in the Claude answer region.']]){
  const f=fixture((url,opts,n)=>respond(url,state('launched',id1,{sessionUrl:session1,answer:n===1?waiting:{...answered,text}})));
  await f.entry.ready;f.open();assert.equal(spoken(f)['aria-live'],'polite');assert.equal(ansStatus(f)['aria-live'],undefined);assert.equal(panel(f).tabIndex,-1);
  await nextPoll(t);assert.equal(spoken(f).textContent,said);assert.equal(ansText(f).textContent,text);
  assert.equal(panel(f).tabIndex,0);assert.equal(panel(f)['aria-label'],'Claude answer');assert.ok(!f.status().textContent.includes(text));
  t.mock.timers.tick(10000);assert.equal(spoken(f).textContent,'');
  await f.refresh();assert.equal(spoken(f).textContent,'');assert.equal(ansText(f).textContent,text);f.entry.end();
 }
});
test('after an unclear launch, the acknowledgement stays through polls and an arriving answer until used or the launch state changes',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 for(const end of ['use','change']){
  const f=fixture((url,opts,n)=>respond(url,n<5?state('unknown',id1,{answer:waiting}):n===5&&end==='use'?state('unknown',id1,{answer:answered}):
   state('launched',id1,{sessionUrl:session1,answer:waiting})));
  await f.entry.ready;f.open();assert.equal(f.risk().disabled,true);
  await f.refresh();const said=f.status().textContent;assert.equal(f.risk().disabled,false);
  for(let i=0;i<2;i++){await nextPoll(t);assert.equal(f.risk().disabled,false);assert.equal(f.risk().parent.hidden,false);assert.equal(f.status().textContent,said);}
  await nextPoll(t);assert.equal(f.calls.length,5);
  if(end==='change'){assert.equal(f.risk().disabled,true);assert.equal(link(f).href,session1);f.entry.end();continue;}
  assert.equal(ansText(f).textContent,answered.text);assert.equal(f.risk().disabled,false);
  f.risk().dispatch('click');assert.equal(f.form().hidden,false);assert.equal(f.input().focused,true);assert.equal(f.risk().disabled,true);f.entry.end();
 }
});
test('an answer without its question in this tab says which question it belongs to and that the question is not kept',async()=>{
 const f=fixture((url,opts,n)=>respond(url,state('launched',n===1?id1:id2,{sessionUrl:session1,answer:answered})),{ids:[id2]});
 await f.entry.ready;f.open();const note=find(f.pane(),'data-test-a-answer-source','');
 assert.equal(note.hidden,false);assert.match(note.textContent,/question asked earlier or in another tab/);
 f.type('New');await f.launch();
 assert.equal(ansText(f).textContent,answered.text);assert.equal(note.hidden,true);f.entry.end();
});
test('every explicit answer clear empties the spoken copy at once and leaves no timer that touches it',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const answeredState=state('launched',id1,{sessionUrl:session1,answer:{...answered,text:'private 58'}});
 const paths={
  'new send':async f=>{f.type('Next');f.launch();},
  'unknown state':async f=>{await f.refresh();},
  'clock rejection':async f=>{f.type('Next');await f.launch();},
  'page close':async f=>{f.doc.defaultView.dispatch('pagehide');},
  'local close':async f=>{f.entry.end();}
 };
 for(const [name,clear] of Object.entries(paths)){
  const f=fixture((url,opts,n)=>{
   if(n===1)return respond(url,answeredState);
   if(name==='new send')return new Promise(()=>{});
   if(name==='clock rejection')return respond(url,{version:2,feature:'claude-test-a',available:true,error:'request-clock-ahead',requestId:id2},{code:400});
   throw Error('offline');
  },{ids:[id2]});
  await f.entry.ready;f.open();const node=spoken(f),text=ansText(f);
  assert.equal(node.textContent,'Claude answered: private 58',name);
  await clear(f);assert.equal(node.textContent,'',name);assert.equal(text.textContent,name==='unknown state'?'private 58':'',name);
  // A leftover timer would empty whatever is announced next.
  node.textContent='later announcement';t.mock.timers.tick(10000);assert.equal(node.textContent,'later announcement',name);f.entry.end();
 }
});
test('unchanged and failed polls leave a current announcement alone',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});let release;
 const f=fixture((url,opts,n)=>n===3?new Promise((_,no)=>{release=()=>no(Error('offline'));}):n===4?new Promise(ok=>{release=()=>ok(respond(url,state('launched',id1,{sessionUrl:session1,answer:waiting})));}):
  respond(url,state('launched',id1,{sessionUrl:session1,answer:waiting})));
 await f.entry.ready;f.open();await nextPoll(t);assert.equal(f.calls.length,2);const node=spoken(f);
 node.textContent='current announcement';
 for(let i=0;i<2;i++){await nextPoll(t);release();for(let j=0;j<50;j++)await Promise.resolve();assert.equal(node.textContent,'current announcement');}
 assert.equal(f.calls.length,4);f.entry.end();
});

test('fresh /admin chat has an explicit fresh-session composer, accessible current transcript, and compact header',async()=>{
 const f=fixture(url=>fixtureReady(url),{narrow:true});await f.entry.ready;f.open();
 const shell=find(f.pane(),'data-chat-ui-version','1'),log=find(f.pane(),'aria-label','Current conversation');
 assert.ok(shell.className.includes('cw-chat'));assert.equal(log.tabIndex,0);
 assert.equal(find(shell,'tag','header').children[0].children[0].textContent,'Claude');
 assert.match(find(shell,'id','cw-chat-mode').textContent,/Follow-ups go to the same Claude conversation while it is open.*after about an hour.*Never include passwords or keys/);assert.equal(f.input().enterkeyhint,'enter');
 assert.equal(f.btn('Send').disabled,true);assert.equal(f.btn('Send follow-up'),undefined);
 assert.equal(find(log,'textContent','Ask Claude anything.').hidden,false);
 assert.equal(panel(f).hidden,true);assert.equal(f.calls.length,1);assert.equal(f.generated,0);f.entry.end();
});
test('Talk to an agent opens the single configured chat directly; navigation keeps the draft and session controls',async()=>{
 const f=fixture(url=>fixtureReady(url),{narrow:true,fine:true,coarse:true});await f.entry.ready;
 const shell=find(f.nodes.desk,'className','cw-desk-shell'),menu=find(f.nodes.desk,'className','cw-desk-menu');
 const talk=find(f.nodes.desk,'textContent','Talk to an agent');
 assert.equal(shell['data-agent-chat'],'false');menu.open=true;let prevented=0;
 talk.dispatch('click',{preventDefault(){prevented++;}});assert.equal(prevented,1);assert.equal(menu.open,false);
 assert.equal(shell['data-agent-chat'],'true');assert.equal(f.pane().hidden,false);assert.equal(f.input().enterkeyhint,'send');
 f.type('Draft remains local');f.btn('Overview').dispatch('click');
 assert.equal(shell['data-agent-chat'],'false');assert.equal(f.pane().hidden,true);
 talk.dispatch('click');assert.equal(shell['data-agent-chat'],'true');assert.equal(f.input().value,'Draft remains local');
 assert.equal(f.calls.length,1);assert.equal(f.generated,0);
 f.btn('End this session').dispatch('click');assert.equal(f.nodes.desk.hidden,true);assert.equal(f.nodes.desk.children.length,0);
});
test('plain Enter invokes the explicitly labelled new-conversation action once; Shift+Enter and composing/modifier keys do not send',async()=>{
 let settle;
 const f=fixture((url,opts,n)=>n===1?fixtureReady(url):new Promise(done=>{settle=()=>done(respond(url,state('launched',id1,{sessionUrl:session1,answer:answered})));}));
 await f.entry.ready;f.open();let prevented=0;
 const key=extra=>f.input().dispatch('keydown',{key:'Enter',preventDefault(){prevented++;},...extra});
 await key({});assert.equal(f.calls.length,1);assert.equal(prevented,1,'an empty box gets no stray line');prevented=0;
 f.type('Hello\nClaude');
 for(const extra of [{shiftKey:true},{isComposing:true},{keyCode:229},{ctrlKey:true},{altKey:true},{metaKey:true}]){
  await key(extra);assert.equal(f.calls.length,1);assert.equal(prevented,0);
 }
 await key({repeat:true});assert.equal(f.calls.length,1,'a held key never sends');assert.equal(prevented,1);prevented=0;
 const sending=key({});assert.equal(prevented,1);assert.equal(f.calls.length,2);
 await key({});assert.equal(f.calls.length,2);assert.equal(body(f.calls[1]).text,'Hello\nClaude');
 settle();await sending;assert.equal(f.sent().textContent,'Hello\nClaude');assert.equal(ansText(f).textContent,answered.text);
 assert.match(f.btn('Send').textContent,/^Send$/);
 f.type('Another question');const second=key({});assert.equal(f.calls.length,3,'an answered question needs no confirmation');
 assert.equal(body(f.calls[2]).text,'Another question');settle();await second;f.entry.end();
});
test('pending launch and awaited reply show only the question; a later answer and its live announcement appear without reload',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});let finish;
 const f=fixture((url,opts,n)=>n===1?fixtureReady(url):n===2?new Promise(done=>{finish=()=>done(respond(url,state('launched',id1,{sessionUrl:session1,answer:waiting})));}):
  respond(url,state('launched',id1,{sessionUrl:session1,answer:answered})),{coarse:true});
 await f.entry.ready;f.open();f.type('Ask once');const sending=f.input().dispatch('keydown',{key:'Enter'});
 assert.equal(f.calls.length,2);assert.equal(f.sent().textContent,'Ask once');assert.equal(panel(f).hidden,true);assert.equal(ansStatus(f).textContent,'');
 finish();await sending;assert.equal(panel(f).hidden,true);assert.equal(ansStatus(f).textContent,'');assert.equal(spoken(f).textContent,'');
 assert.equal(spoken(f).parent, panel(f).parent,'live region remains outside hidden bubble');
 f.type('Another');assert.equal(f.btn('Send').disabled,true,'awaited answer acknowledgement guard is unchanged');f.type('');
 await nextPoll(t);assert.equal(panel(f).hidden,false);assert.equal(ansText(f).textContent,answered.text);assert.match(spoken(f).textContent,/Claude answered/);
 assert.equal(f.calls.filter(c=>c.options.method==='POST').length,1);f.entry.end();
});
test('chat transcript follows a newly arriving answer only if the owner was at its end; no focus or draft lost',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 for(const atEnd of [true,false]){
  const f=fixture((url,opts,n)=>respond(url,state('launched',id1,{sessionUrl:session1,answer:n===1?waiting:answered})));
  await f.entry.ready;f.open();f.type('Draft');const input=f.input(),log=find(f.pane(),'aria-label','Current conversation');
  log.scrollHeight=600;log.clientHeight=120;log.scrollTop=atEnd?480:100;
  const text=ansText(f);let held=text.textContent;Object.defineProperty(text,'textContent',{get:()=>held,set(next){held=next;if(next===answered.text)log.scrollHeight=900;}});
  await nextPoll(t);assert.equal(text.textContent,answered.text);
  assert.equal(log.scrollTop,atEnd?900:100);assert.equal(input.value,'Draft');assert.equal(f.input(),input);assert.equal(input.disabled,false);
  f.entry.end();
 }
});
test('fresh reload renders an earlier answer not kept in this tab, update guidance and explicit reload never discard draft or send',async()=>{
 const storage=fakeStorage();let reloads=0;
 const old=fixture(url=>respond(url,state('launched',id1,{sessionUrl:session1})),{storage});
 await old.entry.ready;old.open();assert.match(ansStatus(old).textContent,/Answers stay in Claude/);old.entry.end();
 const fresh=fixture(url=>respond(url,state('launched',id1,{sessionUrl:session1,answer:answered})),{storage});
 fresh.doc.defaultView.location={reload(){reloads++;}};
 await fresh.entry.ready;fresh.open();assert.equal(ansText(fresh).textContent,answered.text);
 assert.equal(find(fresh.pane(),'data-test-a-answer-source','').hidden,false);
 assert.match(find(fresh.pane(),'textContent','About this chat').textContent,/About this chat/);
 const reload=find(fresh.pane(),'data-chat-reload','');
 fresh.type('Do not discard');reload.dispatch('click');assert.equal(reloads,0);assert.equal(reload.disabled,true);
 fresh.type('');reload.dispatch('click');assert.equal(reloads,1);assert.equal(fresh.calls.length,1);assert.equal(fresh.generated,0);
 fresh.entry.end();
});
test('old or uncertain receipt on reloaded chat keeps the launch locked; reload never starts or acknowledges anything',async()=>{
 const storage=fakeStorage();assert.equal(createTabMarker(storage).set(id1,null),true);
 const f=fixture(url=>fixtureReady(url),{storage});let reloads=0;f.doc.defaultView.location={reload(){reloads++;}};
 await f.entry.ready;f.open();assert.equal(f.form().hidden,true);assert.equal(f.risk().disabled,true);
 find(f.pane(),'data-chat-reload','').dispatch('click');assert.equal(reloads,1);
 assert.equal(createTabMarker(storage).read().requestId,id1);assert.equal(f.calls.length,1);assert.equal(f.generated,0);f.entry.end();
});

const drain=async()=>{for(let i=0;i<50;i++)await Promise.resolve();};
test('a waiting answer is read every 3 seconds in the first minute, every 15 after, and stops after 30 minutes',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const f=fixture(url=>respond(url,state('launched',id1,{sessionUrl:session1,answer:waiting})));
 await f.entry.ready;f.open();
 const step=async ms=>{const before=f.calls.length;t.mock.timers.tick(ms-1);await drain();assert.equal(f.calls.length,before);
  t.mock.timers.tick(1);await drain();assert.equal(f.calls.length,before+1);};
 for(let i=0;i<20;i++)await step(3000);
 for(let i=0;i<116;i++)await step(15000);
 const last=f.calls.length;t.mock.timers.tick(60000);await drain();assert.equal(f.calls.length,last);
 assert.match(ansStatus(f).textContent,/Check launch status/);assert.equal(f.btn('Check launch status').parent.className,'cw-chat-title-row');f.entry.end();
});
test('coming back to the tab reads a waiting answer at once',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const f=fixture((url,opts,n)=>respond(url,state('launched',id1,{sessionUrl:session1,answer:n===1?waiting:answered})));
 // The mock document keeps one listener per event; the desk adds its own.
 const seen=[];f.doc.addEventListener=(kind,listener)=>{if(kind==='visibilitychange')seen.push(listener);};
 await f.entry.ready;f.open();const visibility=()=>seen.forEach(listener=>listener());
 f.doc.hidden=true;visibility();t.mock.timers.tick(60000);await drain();assert.equal(f.calls.length,1);
 f.doc.hidden=false;visibility();t.mock.timers.tick(1);await drain();
 assert.equal(f.calls.length,2);assert.equal(ansText(f).textContent,answered.text);f.entry.end();
});
test('after a lost launch reply a read naming the same question shows its answer, without sending again',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:1766900000000});
 let posts=0;
 const f=fixture((url,opts)=>{if(opts.method==='POST'){posts++;throw Error('connection lost');}
  return respond(url,posts?state('launched',id1,{sessionUrl:session1,answer:answered}):state('ready'));},{ids:[id1]});
 await f.entry.ready;f.open();f.type('Question');await f.launch();await drain();assert.equal(ansText(f).textContent,'');
 t.mock.timers.tick(3000);await drain();
 assert.equal(ansText(f).textContent,answered.text);assert.equal(posts,1);f.entry.end();
});
test('after a lost launch reply, reads that do not name the question stop after five and change nothing',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:1766900000000});
 let posts=0;
 const f=fixture((url,opts)=>{if(opts.method==='POST'){posts++;throw Error('connection lost');}return respond(url,state('ready'));},{ids:[id1]});
 await f.entry.ready;f.open();f.type('Question');await f.launch();await drain();const said=f.status().textContent,before=f.calls.length;
 for(let i=0;i<9;i++){t.mock.timers.tick(3000);await drain();}
 assert.equal(f.calls.length,before+5);assert.equal(f.status().textContent,said);assert.equal(f.form().hidden,true);assert.equal(posts,1);f.entry.end();
});
test('a new answer is shown from its start, with a short question above it; a reader who scrolled up stays put',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 for(const [atEnd,expected] of [[true,392],[false,100]]){
  const f=fixture((url,opts,n)=>respond(url,state('launched',id1,{sessionUrl:session1,answer:n===1?waiting:answered})));
  await f.entry.ready;f.open();const log=find(f.pane(),'aria-label','Current conversation');
  log.scrollHeight=600;log.clientHeight=200;log.scrollTop=atEnd?400:100;
  log.getBoundingClientRect=()=>({top:50});panel(f).getBoundingClientRect=()=>({top:50});
  await nextPoll(t);assert.equal(log.scrollTop,expected);f.entry.end();
 }
});

test('Return adds a line on touch alone, whatever the width; touchscreen laptops send with Enter even when a coarse pointer is reported',async()=>{
 const f=fixture((url,opts,n)=>n===1?fixtureReady(url):respond(url,state('launched',n===2?id1:id2,{sessionUrl:n===2?session1:session2})),{narrow:true,coarse:true});
 await f.entry.ready;f.open();let prevented=0;
 const key=()=>f.input().dispatch('keydown',{key:'Enter',preventDefault(){prevented++;}});
 f.type('First line');await key();assert.equal(f.calls.length,1);assert.equal(prevented,0);assert.equal(f.input().enterkeyhint,'enter');
 f.setMedia({coarse:false});await key();assert.equal(f.calls.length,1,'hardware keyboard does not turn phone Return into send');
 f.type('First line\nSecond line');await f.launch();assert.equal(f.calls.length,2);assert.equal(body(f.calls[1]).text,'First line\nSecond line');
 f.setMedia({narrow:true,coarse:true,fine:true});assert.equal(f.input().enterkeyhint,'send','fine pointer in a narrow desktop split view');
 f.type('Desktop touch laptop');await key();assert.equal(f.calls.length,3);assert.equal(body(f.calls[2]).text,'Desktop touch laptop');assert.equal(prevented,1);
 f.setMedia({narrow:false,coarse:true,fine:false});assert.equal(f.input().enterkeyhint,'enter','a wide touch-only tablet adds a line too');
 f.setMedia({narrow:true,coarse:true,fine:false});assert.equal(f.input().enterkeyhint,'enter','touch-only narrow layout remains multiline');
 f.entry.end();
});
test('hidden document cancels recovery timers; real visibility resume consumes the same finite budget, duplicate visible events do not read',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:1766900000000});
 let posts=0;
 const f=fixture((url,opts)=>{if(opts.method==='POST'){posts++;throw Error('lost launch');}return fixtureReady(url);});
 const seen=[];f.doc.addEventListener=(kind,fn)=>{if(kind==='visibilitychange')seen.push(fn);};
 await f.entry.ready;f.open();f.type('Question');await f.launch();const initial=f.calls.length;
 const visibility=hidden=>{f.doc.hidden=hidden;seen.forEach(fn=>fn());};
 // A timer that wakes after the document became hidden, even before the
 // visibility event reaches this code, stops without spending any reads.
 f.doc.hidden=true;t.mock.timers.tick(120000);await drain();visibility(true);t.mock.timers.tick(120000);await drain();assert.equal(f.calls.length,initial);
 visibility(false);t.mock.timers.tick(1);await drain();assert.equal(f.calls.length,initial+1);
 visibility(false);t.mock.timers.tick(1);await drain();assert.equal(f.calls.length,initial+1);
 for(let i=0;i<4;i++){visibility(true);t.mock.timers.tick(10000);await drain();visibility(false);t.mock.timers.tick(1);await drain();assert.equal(f.calls.length,initial+i+2);}
 for(let i=0;i<4;i++){visibility(true);visibility(false);t.mock.timers.tick(60000);await drain();}
 assert.equal(f.calls.length,initial+5);assert.equal(posts,1);assert.equal(f.form().hidden,true);
 assert.equal(f.btn('Check launch status').parent.className,'cw-chat-title-row');f.entry.end();
});
test('waiting-answer automatic-check budget stays exhausted across visibility resumes and the required recovery button is visible',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const f=fixture(url=>respond(url,state('launched',id1,{sessionUrl:session1,answer:waiting})));
 const seen=[];f.doc.addEventListener=(kind,fn)=>{if(kind==='visibilitychange')seen.push(fn);};
 await f.entry.ready;f.open();
 for(let i=0;i<20;i++){t.mock.timers.tick(3000);await drain();}
 for(let i=0;i<116;i++){t.mock.timers.tick(15000);await drain();}
 const n=f.calls.length;assert.match(ansStatus(f).textContent,/Check launch status/);
 assert.equal(f.btn('Check launch status').parent.className,'cw-chat-title-row');
 for(let i=0;i<3;i++){f.doc.hidden=true;seen.forEach(fn=>fn());f.doc.hidden=false;seen.forEach(fn=>fn());t.mock.timers.tick(60000);await drain();}
 assert.equal(f.calls.length,n);await f.refresh();assert.equal(f.calls.length,n+1);
 assert.equal(f.btn('Check launch status').parent.className,'cw-chat-title-row');f.entry.end();
});
test('a valid draft forced into a blocked uncertain form still cannot generate an ID or POST until the exact prior launch is explicitly acknowledged',async()=>{
 const storage=fakeStorage();const f=fixture((url,opts,n)=>n===1?fixtureReady(url):n===2?(()=>{throw Error('lost launch');})():
   opts.method==='GET'?respond(url,state('unknown',id1)):respond(url,state('launched',id2,{sessionUrl:session2})),{storage,ids:[id1,id2]});
 await f.entry.ready;f.open();try{f.type('Original');await f.launch();
 assert.equal(f.form().hidden,true);assert.equal(f.generated,1);assert.equal(createTabMarker(storage).read().requestId,id1);
 f.type('Valid forced question');await f.launch();await f.input().dispatch('keydown',{key:'Enter'});assert.equal(f.calls.length,2);assert.equal(f.generated,1);
 await f.refresh();assert.equal(f.risk().disabled,false);assert.equal(f.input().readOnly,true);
 f.type('Valid forced question after status');await f.launch();await f.input().dispatch('keydown',{key:'Enter'});
 assert.equal(f.calls.length,3);assert.equal(f.generated,1);assert.equal(createTabMarker(storage).read().requestId,id1);
 f.risk().dispatch('click');f.type('Deliberate distinct new question');await f.launch();
 assert.equal(f.calls.length,4);assert.equal(f.generated,2);assert.deepEqual(body(f.calls[3]),{version:2,requestId:id2,text:'Deliberate distinct new question',observed:{receipt:id1,answerState:'none'},acknowledgesUnknown:id1});
 }finally{f.entry.end();}
});

function realMockReply(){
 const rows=new Map(),alarms=[],calls=[],owner='a'.repeat(64),config='b'.repeat(64),hash='c'.repeat(64);let queue=Promise.resolve(),now=timestamp;
 const storage={kv:{get:k=>structuredClone(rows.get(k)),put:(k,v)=>rows.set(k,structuredClone(v)),delete:k=>rows.delete(k)},
   transactionSync(fn){return fn();},sync:async()=>{},async transaction(fn){
    const previous=queue;let done;queue=new Promise(r=>{done=r;});await previous;const before=new Map(rows),n=alarms.length;
    try{return await fn({setAlarm:async at=>alarms.push(at)});}catch(e){rows.clear();for(const [k,v]of before)rows.set(k,v);alarms.length=n;throw e;}finally{done();}
   }};
 const store=createQuestionStore(storage,owner,()=>now),wrapped={...store,read:(k,t)=>store.read(k,t,config),finish:(k,id,digest,value,t)=>store.finish(k,id,digest,value,t,config)};
 const handle=createQuestionLauncher({origin,ownerKey:owner,verifyOwner:async()=>({ownerKey:owner,verified:true,human:true,expiresAt:timestamp+86400000}),
   configured:async()=>true,store:wrapped,digestQuestion:async()=>hash,now:()=>now,
   issueCode:async()=>({code:'synthetic-only',codeHash:hash,replyConfig:config}),dispatchQuestion:async text=>{calls.push(text);return {kind:'confirmedStarted',payload:{
    type:'routine_fire',claude_code_session_id:'cse_Synthetic123',claude_code_session_url:session1}};}});
 const fetch=async(url,opts)=>{const r=await handle({path:new URL(url).pathname,method:opts.method,origin:opts.method==='POST'?origin:null,fetchSite:'same-origin',
   contentType:opts.method==='POST'?'application/json':null,body:opts.body?JSON.parse(opts.body):null});return respond(url,r.body,{code:r.status});};
 return {fetch,calls,rows,alarms,answer:async text=>{now++;return store.submit(hash,text,null,config);}};
}
test('two real mock-client tabs sharing the transactional store cannot end an unseen awaited answer, even when the answer arrives between read and claim',async()=>{
 const backend=realMockReply(),a=fixture(backend.fetch,{ids:[id1]}),b=fixture(backend.fetch,{ids:[id2,id3,other]});
 await Promise.all([a.entry.ready,b.entry.ready]);a.open();b.open();
 try{
  a.type('First question');await a.launch();assert.equal(backend.calls.length,1);const before=structuredClone(backend.rows),alarms=backend.alarms.slice();
  b.type('My distinct question');await b.launch();assert.match(b.status().textContent,/This question was not sent/);
  assert.equal(b.input().value,'My distinct question');assert.equal(b.input().readOnly,true);assert.equal(b.storage.data.size,0);
  assert.deepEqual(backend.rows,before);assert.deepEqual(backend.alarms,alarms);assert.deepEqual(backend.calls,['First question']);
  await b.launch();assert.equal(b.calls.length,2);
  await b.refresh();assert.equal(b.input().value,'My distinct question');assert.equal(b.form().hidden,false);assert.equal(b.btn('Send').disabled,true);
  b.btn('Send another question').dispatch('click');
  assert.ok((await backend.answer('First answer')).accepted);const arrived=structuredClone(backend.rows),afterAlarm=backend.alarms.slice();
  await b.launch();assert.match(b.status().textContent,/This question was not sent/);assert.equal(b.input().value,'My distinct question');
  assert.deepEqual(body(b.calls[3]).observed,{receipt:id1,answerState:'waiting'});
  assert.deepEqual(body(b.calls[3]).acknowledgesAnswer,{receipt:id1,state:'waiting'});
  assert.deepEqual(backend.rows,arrived);assert.deepEqual(backend.alarms,afterAlarm);assert.deepEqual(backend.calls,['First question']);
  await b.refresh();assert.equal(ansText(b).textContent,'First answer');assert.equal(b.input().value,'My distinct question');assert.equal(b.btn('Send').disabled,false);
  await b.launch();assert.deepEqual(backend.calls,['First question','My distinct question']);
  assert.deepEqual(body(b.calls[5]).observed,{receipt:id1,answerState:'answered'});
  assert.equal(body(b.calls[5]).acknowledgesAnswer,undefined);
 }finally{a.entry.end();b.entry.end();}
});
test('correlated definitive stale rejection restores an earlier unresolved marker and draft, recheck and explicit acknowledgement required again',async()=>{
 for(const failRestore of [false,true]){
  const storage=fakeStorage();const original=storage.setItem.bind(storage);let writes=0;storage.setItem=(k,v)=>{writes++;if(failRestore&&writes===3)throw Error('restore blocked');original(k,v);};
  const f=fixture((url,opts,n)=>n===1?fixtureReady(url):n===2?(()=>{throw Error('unknown');})():
   n===3?respond(url,state('unknown',id1)):
   n===4?respond(url,{...state('launched',other,{sessionUrl:session2}),error:'launch-observation-stale',requestId:id2},{code:409}):
   respond(url,state('launched',other,{sessionUrl:session2})),{storage,ids:[id1,id2,id3]});
  await f.entry.ready;f.open();try{
   f.type('Earlier');await f.launch();await f.refresh();f.risk().dispatch('click');f.type('Keep this draft');await f.launch();
   assert.match(f.status().textContent,/This question was not sent/);assert.equal(f.input().value,'Keep this draft');
   assert.equal(createTabMarker(storage).read().requestId,failRestore?id2:id1);assert.equal(f.input().readOnly,true);
   await f.launch();assert.equal(f.calls.length,4);await f.refresh();
   assert.equal(f.risk().disabled,failRestore);assert.equal(f.input().readOnly,true);
   if(!failRestore){f.risk().dispatch('click');assert.equal(f.input().value,'Keep this draft');assert.equal(f.form().hidden,false);}
   else{await f.launch();assert.equal(f.calls.length,5);}
  }finally{f.entry.end();}
 }
});
test('malformed or wrong-ID definitive refusal is ambiguous; exact old-client upgrade response preserves draft and requires read',async()=>{
 for(const reply of [
  {error:'launch-observation-stale',requestId:other},
  {error:'launch-observation-stale',requestId:id1,unexpected:'x'},
  {error:'launch-precondition-required',requestId:id1}
 ]){
  const f=fixture((url,opts,n)=>n===1?fixtureReady(url):respond(url,{...state('ready'),...reply},{code:409}));
  await f.entry.ready;f.open();try{f.type('Draft');await f.launch();
   if(reply.error==='launch-precondition-required'){
    assert.match(f.status().textContent,/updated chat page/);assert.equal(f.input().value,'Draft');assert.equal(f.storage.data.size,0);
   }else{
    assert.match(f.status().textContent,/could not be confirmed/);assert.equal(createTabMarker(f.storage).read().requestId,id1);
    assert.doesNotMatch(f.status().textContent,/not sent/);
   }
   assert.equal(f.form().hidden,reply.error!=='launch-precondition-required');await f.launch();assert.equal(f.calls.length,2);
  }finally{f.entry.end();}
 }
});

test('known build mismatch shows a notice that does not block Send, and never destroys a draft; reload waits for explicit clear',async()=>{
 const a='a'.repeat(64),b='b'.repeat(64),f=fixture((url,opts,n)=>respond(url,state('ready',null,{buildId:n===1?a:b})),{buildId:a});
 let reloads=0;f.doc.defaultView.location={reload(){reloads++;}};
 await f.entry.ready;f.open();try{
  const upgrade=find(f.pane(),'className','cw-chat-upgrade');
  assert.equal(upgrade.hidden,true);f.type('Keep this unsent draft');await f.refresh();
  assert.equal(upgrade.hidden,false);assert.match(upgrade.children[0].textContent,/Copy or clear/);
  assert.equal(f.input().value,'Keep this unsent draft');assert.equal(f.input().disabled,false);assert.equal(f.btn('Send').disabled,false);
  assert.equal(f.btn('Reload workspace').disabled,true);f.btn('Reload workspace').dispatch('click');
  assert.equal(reloads,0);assert.equal(f.generated,0);assert.equal(f.calls.length,2);
  f.type('');f.btn('Reload workspace').dispatch('click');assert.equal(reloads,1);assert.equal(f.storage.writes.length,0);
 }finally{f.entry.end();}
});
test('same, missing, malformed or legacy page version does not claim an upgrade; valid status mismatch at initial entry does',async()=>{
 const a='a'.repeat(64),b='b'.repeat(64);
 for(const [client,server,expected] of [[a,a,false],[a,undefined,false],[a,b+'\n',false],[undefined,b,false],[a,b,true]]){
  const f=fixture(url=>respond(url,state('ready',null,{buildId:server})),{buildId:client});
  await f.entry.ready;f.open();try{assert.equal(find(f.pane(),'className','cw-chat-upgrade').hidden,!expected);f.type('Question');assert.equal(f.btn('Send').disabled,false);}finally{f.entry.end();}
 }
});
test('in-flight response from new build keeps answer and same unresolved marker; no extra send or polling budget',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});const a='a'.repeat(64),b='b'.repeat(64);let settle,reloads=0;
 const f=fixture((url,opts,n)=>n===1?respond(url,state('ready',null,{buildId:a})):n===2?new Promise(r=>{settle=()=>r(respond(url,state('pending',id1,{buildId:b})));}):
   respond(url,state('launched',id1,{buildId:b,sessionUrl:session1,answer:{state:'answered',answeredAt:timestamp+1,text:'58'}})),{buildId:a});
 f.doc.defaultView.location={reload(){reloads++;}};await f.entry.ready;f.open();try{
  f.type('Question');const pending=f.launch();assert.equal(f.btn('Reload workspace').disabled,true);f.btn('Reload workspace').dispatch('click');assert.equal(reloads,0);
  settle();await pending;assert.equal(createTabMarker(f.storage).read().requestId,id1);assert.equal(find(f.pane(),'className','cw-chat-upgrade').hidden,false);
  const calls=f.calls.length;await f.launch();assert.equal(f.calls.length,calls);f.btn('Reload workspace').dispatch('click');assert.equal(reloads,1);assert.equal(createTabMarker(f.storage).read().requestId,id1);
  await f.refresh();assert.equal(ansText(f).textContent,'58');assert.equal(f.storage.data.size,0);f.type('Draft');assert.equal(f.btn('Send').disabled,false);
  t.mock.timers.tick(60000);await drain();assert.equal(f.calls.length,calls+1);
 }finally{f.entry.end();}
});
test('an old page still sends after it has learned of a newer build; the server decides',async()=>{
 const a='a'.repeat(64),b='b'.repeat(64),f=fixture((url,opts,n)=>respond(url,n===1?state('ready',null,{buildId:b}):state('launched',id1,{sessionUrl:session1,buildId:b})),{buildId:a});
 await f.entry.ready;f.open();try{
  assert.equal(find(f.pane(),'className','cw-chat-upgrade').hidden,false);f.type('Still works');await f.launch();
  assert.equal(f.calls.length,2);assert.equal(body(f.calls[1]).text,'Still works');assert.equal(f.sent().textContent,'Still works');
 }finally{f.entry.end();}
});

test('upgrade copy action selects only a local unsent draft; explicit clear enables reload without storage or sends',async()=>{
 const a='a'.repeat(64),b='b'.repeat(64),f=fixture((url,opts,n)=>respond(url,state('ready',null,{buildId:n===1?a:b})),{buildId:a});
 let reloads=0,selected=0;f.doc.defaultView.location={reload(){reloads++;}};
 await f.entry.ready;f.open();try{
  f.type('Retain exact unsent text\nfor copying');await f.refresh();f.input().select=()=>{selected++;};
  assert.equal(f.btn('Select draft to copy').hidden,false);f.btn('Select draft to copy').dispatch('click');
  assert.equal(selected,1);assert.equal(f.input().value,'Retain exact unsent text\nfor copying');
  assert.equal(f.storage.data.size,0);assert.equal(f.calls.length,2);assert.equal(f.btn('Reload workspace').disabled,true);
  f.btn('Clear unsent draft').dispatch('click');assert.equal(f.input().value,'');assert.equal(f.btn('Select draft to copy').hidden,true);
  assert.equal(reloads,0);f.btn('Reload workspace').dispatch('click');assert.equal(reloads,1);
  assert.equal(f.calls.length,2);assert.equal(f.storage.writes.length,0);
 }finally{f.entry.end();}
});
test('definite precondition upgrade refusal keeps local draft selectable and forbids Send until reload even after a read',async()=>{
 const f=fixture((url,opts,n)=>n===2?respond(url,{...state('ready'),error:'launch-precondition-required',requestId:id1},{code:409}):fixtureReady(url));
 let reloads=0;f.doc.defaultView.location={reload(){reloads++;}};
 await f.entry.ready;f.open();try{
  f.type('Unsent text');await f.launch();assert.equal(f.storage.data.size,0);
  assert.equal(f.form().hidden,false);assert.equal(f.input().readOnly,true);assert.equal(f.input().value,'Unsent text');
  assert.equal(find(f.pane(),'className','cw-chat-upgrade').hidden,false);await f.refresh();
  assert.equal(f.btn('Send').disabled,true);assert.equal(f.input().value,'Unsent text');await f.launch();assert.equal(f.calls.length,3);
  f.btn('Clear unsent draft').dispatch('click');f.btn('Reload workspace').dispatch('click');assert.equal(reloads,1);assert.equal(f.calls.length,3);
 }finally{f.entry.end();}
});
test('after a clock refusal the kept text can be copied or cleared, and the page never says it is still there once it is gone',async t=>{
 for(const end of ['button','typing']){
  t.mock.timers.reset();t.mock.timers.enable({apis:['Date','setTimeout'],now:1770000000000});
  const f=fixture((url,opts,n)=>n===1?fixtureReady(url):respond(url,clockAhead(id1),{code:400}));
  await f.entry.ready;f.open();try{
   f.type('Long question');t.mock.timers.tick(240000);await f.launch();
   const panel=find(f.pane(),'className','cw-chat-upgrade');
   assert.match(f.status().textContent,/^No question was sent\..*still in the box\.$/u);assert.equal(f.input().value,'Long question');
   assert.equal(panel.hidden,false);assert.match(panel.children[0].textContent,/was not sent/);
   assert.equal(f.btn('Select draft to copy').disabled,false);assert.equal(f.btn('Clear unsent draft').disabled,false);
   t.mock.timers.tick(3600000);assert.equal(f.input().value,'Long question');
   if(end==='typing')f.type('');else f.btn('Clear unsent draft').dispatch('click');
   assert.equal(f.input().value,'');assert.equal(panel.hidden,true);
   assert.match(f.status().textContent,/^No question was sent\./u);assert.doesNotMatch(f.status().textContent,/still in the box/);
   assert.equal(f.calls.length,2);assert.equal(f.storage.data.size,0);
  }finally{f.entry.end();}
 }
});
test('a page that must reload never offers "type a new question", and names an earlier question only when there is one',async()=>{
 const f=fixture((url,opts,n)=>n===1?fixtureReady(url):n===2?(()=>{throw Error('unknown');})():
  n===4?respond(url,{...state('unknown',id1),error:'launch-precondition-required',requestId:id2},{code:409}):respond(url,state('unknown',id1)),{ids:[id1,id2,id3]});
 f.doc.defaultView.location={reload(){}};await f.entry.ready;f.open();try{
  f.type('Earlier');await f.launch();await f.refresh();f.risk().dispatch('click');f.type('Second');await f.launch();await f.refresh();
  const risk=f.risk();assert.equal(risk.disabled,true);
  f.btn('Clear unsent draft').dispatch('click');const note=find(f.pane(),'className','cw-chat-upgrade').children[0].textContent;
  assert.match(note,/earlier question may have arrived/);assert.equal(createTabMarker(f.storage).read().requestId,id1);assert.equal(f.calls.length,5);
 }finally{f.entry.end();}
 const a='a'.repeat(64),b='b'.repeat(64),g=fixture(url=>respond(url,state('ready',null,{buildId:b})),{buildId:a});
 await g.entry.ready;g.open();try{
  assert.doesNotMatch(find(g.pane(),'className','cw-chat-upgrade').children[0].textContent,/earlier question|unresolved/);
 }finally{g.entry.end();}
});

const history=f=>walk(f.pane()).filter(n=>'data-thread-question' in n||'data-thread-answer' in n||'data-thread-line' in n).filter(n=>n.textContent&&!n.parent.hidden).map(n=>n.textContent);
const note=f=>find(f.pane(),'data-test-a-question-note','');
const replyTo=(url,opts,urls=[session1])=>{const b=JSON.parse(opts.body),n=[id1,id2,id3].indexOf(b.requestId);
 return respond(url,state('launched',b.requestId,{sessionUrl:urls[n]??urls.at(-1),answer:{...answered,text:'answer '+(n+1)}}));};
test('the whole visit stays in order; a changed session draws one line; closing empties everything',async()=>{
 const f=fixture((url,opts,n)=>n===1?fixtureReady(url):replyTo(url,opts,[session1,session1,session2]));
 await f.entry.ready;f.open();for(const q of ['one','two']){f.type(q);await f.launch();}
 assert.deepEqual(history(f),['one','answer 1']);assert.equal(f.sent().textContent,'two');assert.equal(ansText(f).textContent,'answer 2');
 f.type('three');await f.launch();
 assert.deepEqual(history(f),['one','answer 1','two','answer 2','New Claude conversation. Claude doesn’t remember what’s above.']);
 const kept=walk(f.pane()).filter(n=>'data-thread-question' in n);f.entry.end();assert.ok(kept.every(n=>n.textContent===''));
});
test('New chat asks once, clears the thread, and the next question alone carries newConversation',async()=>{
 const f=fixture((url,opts,n)=>n===1?fixtureReady(url):opts.method==='GET'?respond(url,state('launched',id1,{sessionUrl:session1,answer:{...answered,text:'answer 1'}})):replyTo(url,opts,[session1,session2]));
 await f.entry.ready;f.open();const start=f.btn('New chat');assert.equal(start.hidden,true);
 f.type('one');await f.launch();assert.equal(start.hidden,false);start.dispatch('click');const ask=f.btn('Start new chat').parent;assert.equal(ask.hidden,false);
 f.btn('Keep this one').dispatch('click');assert.equal(ask.hidden,true);assert.equal(f.sent().textContent,'one');
 start.dispatch('click');f.btn('Start new chat').dispatch('click');assert.equal(f.sent().textContent,'');assert.equal(ansText(f).textContent,'');assert.equal(start.hidden,true);
 await f.refresh();assert.equal(ansText(f).textContent,'','a status check does not bring the cleared answer back');
 f.type('two');await f.launch();f.type('three');await f.launch();
 assert.deepEqual(f.calls.filter(c=>c.options.method==='POST').map(c=>body(c).newConversation),[undefined,true,undefined]);
 assert.deepEqual(history(f),['two','answer 2']);f.entry.end();
});
test('while Claude works the box takes typing, Send is off and nothing is asked; after 60 seconds one line offers another question',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:timestamp});
 const f=fixture((url,opts,n)=>n===1?fixtureReady(url):respond(url,state('launched',opts.method==='POST'&&n>3?id2:id1,{sessionUrl:session1,answer:waiting})));
 await f.entry.ready;f.open();f.type('one');const going=f.launch();f.type('early');const more=f.btn('Send another question'),word=()=>walk(f.pane()).find(n=>n.className?.includes('cw-chat-short'));
 const quiet=()=>{assert.equal(f.form().hidden,false);assert.equal(f.input().disabled,false);assert.equal(f.input().readOnly,false);assert.equal(f.btn('Send').disabled,true);assert.equal(more.parent.hidden,true);
  assert.equal(word().textContent,'Working…');assert.equal(f.status().textContent,'Claude is working.');assert.equal(f.status().className,'cw-chat-quiet');};
 quiet();await going;quiet();assert.equal(f.input().value,'early');
 t.mock.timers.tick(59999);quiet();t.mock.timers.tick(1);assert.equal(more.parent.hidden,false);assert.match(more.parent.children[0].textContent,/^No answer yet\. You can keep waiting/);
 more.dispatch('click');assert.equal(f.btn('Send').disabled,false);await f.launch();
 const sent=body(f.calls.at(-1));assert.equal(sent.text,'early');assert.deepEqual(sent.acknowledgesAnswer,{receipt:id1,state:'waiting'});
 assert.deepEqual(history(f),['one']);assert.ok(walk(f.pane()).some(n=>n.textContent==='You sent another question before the answer arrived.'&&!n.hidden));f.entry.end();
});
test('an unknown question is marked in its place, keeps early typing, and takes a late answer; a refused or unsent one is never shown as sent',async()=>{
 let mode='unknown';
 const f=fixture((url,opts,n)=>n===1?fixtureReady(url):mode==='unknown'?respond(url,state('unknown',id1)):replyTo(url,opts));
 await f.entry.ready;f.open();f.type('lost');const going=f.launch();f.type('typed early');await going;
 assert.equal(f.input().readOnly,true);assert.equal(f.input().value,'typed early');assert.match(note(f).textContent,/Not confirmed/);assert.equal(note(f).hidden,false);
 await f.refresh();f.risk().dispatch('click');assert.equal(f.input().value,'typed early');assert.deepEqual(history(f),['lost']);
 mode='ok';await f.launch();assert.deepEqual(history(f),['lost']);assert.equal(ansText(f).textContent,'answer 2');f.entry.end();
 const g=fixture((url,opts,n)=>n===1?fixtureReady(url):respond(url,state('rejected',id1)));
 await g.entry.ready;g.open();g.type('no');await g.launch();assert.equal(note(g).textContent,'Claude did not accept this question.');g.entry.end();
 const h=fixture((url,opts,n)=>n===1?respond(url,state('launched',other,{sessionUrl:session1,answer:waiting})):opts.method==='POST'?
  respond(url,{...state('launched',other,{sessionUrl:session1,answer:answered}),error:'launch-observation-stale',requestId:id1},{code:409}):respond(url,state('launched',other,{sessionUrl:session1,answer:answered})));
 await h.entry.ready;h.open();h.btn('Send another question').dispatch('click');h.type('stale');const sending=h.launch();h.type('and more');await sending;
 assert.equal(h.input().value,'stale\nand more');assert.equal(h.sent().textContent,'');assert.deepEqual(history(h),['This question was not sent. Its text is back in the box.']);
 await h.refresh();assert.equal(ansText(h).textContent,answered.text);h.type('stale');h.input().value='';h.input().dispatch('input');h.entry.end();
});
test('opening the chat puts the cursor in the box with a mouse, not on touch; at most 100 questions stay',async()=>{
 const touch=fixture(url=>fixtureReady(url),{narrow:true,coarse:true});await touch.entry.ready;touch.open();assert.equal(touch.input().focused,undefined);assert.equal(touch.pane().focused,true);touch.entry.end();
 const id=n=>'q2_'+timestamp+'_fixture_request_'+String(n).padStart(6,'0');
 const f=fixture((url,opts,n)=>n===1?fixtureReady(url):respond(url,state('launched',body({options:opts}).requestId,{sessionUrl:session1,answer:{...answered,text:'a'+(n-1)}})),{ids:Array.from({length:105},(_,i)=>id(i+1))});
 await f.entry.ready;f.open();assert.equal(f.input().focused,true);
 for(let n=1;n<=105;n++){f.type('q'+n);await f.launch();}
 const all=history(f);assert.equal(all.length,198);assert.equal(all[0],'q6');assert.equal(all.at(-1),'a104');assert.equal(f.sent().textContent,'q105');f.entry.end();
});

const other2='q2_'+timestamp+'_another_request_000002',earlierLine='An answer to a question asked earlier or in another tab.';
test('an answer to another tab’s question never sits under a question of this tab',async()=>{
 const f=fixture((url,opts,n)=>n===1?fixtureReady(url):opts.method==='POST'?respond(url,state('launched',body({options:opts}).requestId,{sessionUrl:session1,answer:waiting})):
  respond(url,state('launched',other2,{sessionUrl:session1,answer:{...answered,text:'theirs'}})));
 await f.entry.ready;f.open();f.type('mine');await f.launch();await f.refresh();
 const source=find(f.pane(),'data-test-a-answer-source','');
 assert.deepEqual(history(f),['mine']);assert.equal(f.sent().parent.hidden,true);assert.equal(ansText(f).textContent,'theirs');
 assert.equal(source.hidden,false);assert.equal(source.textContent,earlierLine);
 const order=walk(f.pane());assert.ok(order.indexOf(source)<order.indexOf(ansText(f))&&order.indexOf(source)>order.findIndex(n=>n.textContent==='mine'));
 f.type('next');await f.launch();assert.deepEqual(history(f),['mine',earlierLine,'theirs']);assert.equal(source.hidden,true);f.entry.end();
});
test('New chat after a lost question: the cleared answer stays away, and newConversation is sent until a launch is known',async()=>{
 let mode='ok';
 const f=fixture((url,opts,n)=>{if(n===1)return fixtureReady(url);
  if(opts.method==='GET')return respond(url,mode==='late'?state('launched',id3,{sessionUrl:session2,answer:answered}):state('launched',id1,{sessionUrl:session1,answer:{...answered,text:'answer 1'}}));
  if(mode==='lost')throw Error('lost');return replyTo(url,opts,[session1,session2]);},{ids:[id1,id2,id3,other,other2]});
 const ack=async()=>{await f.refresh();f.risk().dispatch('click');const more=f.btn('Send another question');if(!more.parent.hidden)more.dispatch('click');};
 await f.entry.ready;f.open();f.type('one');await f.launch();mode='lost';f.type('two');await f.launch();
 await ack();f.type('x');f.btn('Send another question').dispatch('click');f.btn('New chat').dispatch('click');f.btn('Start new chat').dispatch('click');
 assert.equal(ansText(f).textContent,'');assert.equal(panel(f).hidden,true);assert.deepEqual(history(f),[]);assert.equal(f.input().value,'x');
 f.type('three');await f.launch();await ack();f.type('four');f.btn('Send another question').dispatch('click');mode='ok';
 const sent=()=>f.calls.filter(c=>c.options.method==='POST').map(c=>body(c).newConversation);
 await f.launch();assert.deepEqual(sent(),[undefined,undefined,true,true]);
 f.type('five');await f.launch();assert.deepEqual(sent(),[undefined,undefined,true,true,undefined]);f.entry.end();
});
test('after a refusal the earlier question loses "You sent another question" and still takes its answer',async()=>{
 const replaced=f=>walk(f.pane()).some(n=>/^You sent another question/.test(n.textContent??'')&&!n.hidden);let reads=0;
 const f=fixture((url,opts,n)=>n===1?fixtureReady(url):opts.method==='POST'&&n>2?respond(url,{...state('launched',id1,{sessionUrl:session1,answer:waiting}),error:'launch-observation-stale',requestId:id2},{code:409}):
  respond(url,state('launched',id1,{sessionUrl:session1,answer:opts.method==='GET'?[waiting,answered][reads++]:waiting})));
 await f.entry.ready;f.open();const at=Date.now;f.type('one');await f.launch();
 try{Date.now=()=>at()+61000;await f.refresh();f.type('two');f.btn('Send another question').dispatch('click');await f.launch();}finally{Date.now=at;}
 assert.equal(replaced(f),false);assert.deepEqual(history(f),['one','This question was not sent. Its text is back in the box.']);
 await f.refresh();assert.deepEqual(history(f).slice(0,2),['one',answered.text]);assert.equal(f.input().value,'two');f.entry.end();
});
