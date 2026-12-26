import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorkInbox} from '../site/work-inbox.mjs';
import {parseTaskImport} from '../site/task-import.mjs';
import {createDecisionQueue,formatDecisionRequest,mountDecisionQueue,maxDecisionRequests,orderDecisionRows} from '../site/decision-queue.mjs';
import {encodeTaskBackup} from '../site/task-backup.mjs';
import {mountAdminEntry} from '../site/admin-route.mjs';
const row=(i,over={})=>Object.values({key:'issue-'+i,title:'Task '+i,owner:'Owner '+i,doneWhen:'Proof '+i,dueDate:'2028-02-29',status:'open',nextAction:'Verify '+i,...over}).join('\t');
const inbox=(n=3)=>{
 const i=createWorkInbox();assert.equal(i.importPlans(parseTaskImport(Array.from({length:n},(_,j)=>row(j+1)).join('\n')).plans,i.importSnapshot()).ok,true);return i;
};
const request=(i,n=1,over={})=>{const task=i.list()[n-1];return {taskId:task.id,taskVersion:task.version,decisionOwner:'Chief Advisor',question:'Choose an option?',recommendation:'Use option A',alternatives:'Option B',dueDate:'',...over};};
const reply={answer:'Reported option B',sourceNote:'Seen in discussion',sourceUrl:'https://example.invalid/receipt'};
test('pending request, answer and withdrawal remain separate from task records, proof and handoff, with manual link-redacted packet',()=>{
 const i=inbox(),d=createDecisionQueue();
 let t=i.list()[0];t=i.revise(t.id,t.version,{doneWhen:t.doneWhen,nextAction:t.nextAction,dueDate:t.dueDate,evidenceUrl:'https://example.invalid/PRIVATE-EVIDENCE'}).task;
 t=i.propose(t.id,t.version,{to:'PRIVATE-RECIPIENT',note:'PRIVATE-HANDOFF'}).task;
 i.recordOutcome(t.id,t.version,{kind:'review',url:'https://example.invalid/PRIVATE-RECEIPT',note:'PRIVATE-NOTE'});
 const before=i.list(),backup=encodeTaskBackup(before);
 const create=d.create(before,request(i,1,{question:'Choose <b>A</b> or B?',recommendation:'Read https://example.invalid/PRIVATE-TYPED then choose A'}));
 assert.deepEqual(create,{ok:true,id:'decision-1'});
 assert.equal(d.create(before,request(i,1)).code,'pending-exists');
 const snap=d.read(before),r=snap.rows[0];assert.deepEqual(snap.counts,{pendingCurrent:1,pendingStale:0,answerRecorded:0,withdrawn:0});
 assert.equal(r.decisionOwner,'Chief Advisor');assert.equal(r.taskOwner,'Owner 1');
 const packet=formatDecisionRequest(r);assert.match(packet,/not sent or approved/);assert.match(packet,/Choose <b>A<\/b> or B/);assert.match(packet,/\[link omitted\]/);
 assert.doesNotMatch(packet,/PRIVATE|example.invalid|RECEIPT|Handoff proposed/);
 assert.doesNotMatch(JSON.stringify(snap),/PRIVATE-EVIDENCE|PRIVATE-HANDOFF|PRIVATE-RECIPIENT|PRIVATE-RECEIPT|PRIVATE-NOTE/);
 assert.ok(d.recordAnswer(before,r.id,r.version,reply).ok);
 assert.equal(d.recordAnswer(before,r.id,r.version,reply).code,'stale-request');assert.equal(d.withdraw(r.id,2,'Changed mind').code,'not-pending');
 let next=d.read(before);assert.equal(next.rows[0].status,'answer-recorded');assert.equal(next.rows[0].sourceUrl,reply.sourceUrl);
 assert.equal(formatDecisionRequest(next.rows[0]),'');assert.deepEqual(next.counts,{pendingCurrent:0,pendingStale:0,answerRecorded:1,withdrawn:0});
 assert.ok(d.create(before,request(i,1,{alternatives:'',dueDate:'2028-02-29'})).ok);
 assert.ok(d.withdraw('decision-2',1,'No decision needed').ok);
 next=d.read(before);assert.equal(next.rows[1].status,'withdrawn');assert.deepEqual(next.counts,{pendingCurrent:0,pendingStale:0,answerRecorded:1,withdrawn:1});
 assert.deepEqual(i.list(),before);assert.equal(encodeTaskBackup(i.list()),backup);
});
test('stale/missing task disables copy and answer, permits withdrawal, and never automatically resolves decision on done',()=>{
 const i=inbox(),d=createDecisionQueue(),old=request(i,1);
 assert.ok(d.create(i.list(),old).ok);i.updateStatus(old.taskId,old.taskVersion,'blocked');
 const stale=d.read(i.list());assert.equal(stale.rows[0].freshness,'changed');assert.equal(stale.counts.pendingStale,1);
 assert.equal(formatDecisionRequest(stale.rows[0]),'');assert.equal(d.recordAnswer(i.list(),'decision-1',1,reply).code,'stale-task');
 assert.equal(d.create(i.list(),old).code,'stale-task');assert.equal(d.create(i.list(),request(i,1)).code,'pending-exists');
 assert.equal(d.read(i.list().slice(1)).rows[0].freshness,'missing');assert.equal(d.recordAnswer(i.list().slice(1),'decision-1',1,reply).code,'stale-task');
 assert.ok(d.withdraw('decision-1',1,'Old scope').ok);assert.ok(d.create(i.list(),request(i,1)).ok);
 i.updateStatus(i.list()[0].id,i.list()[0].version,'done');
 assert.equal(d.create(i.list(),request(i,1)).code,'done-task');assert.equal(d.read(i.list()).counts.pendingStale,1);
 assert.ok(d.withdraw('decision-2',1,'Task done, not approval').ok);
 assert.equal(d.create(i.list(),{...request(i,2),taskId:'task-999'}).code,'missing-task');
 assert.equal(d.read([...i.list(),i.list()[0]]).code,'invalid-task-snapshot');
});
test('complete request and source fields, control/invalid date/unsafe link/size refusals',()=>{
 const i=inbox(2),d=createDecisionQueue(),all=i.list();
 for(const over of [{decisionOwner:''},{question:''},{recommendation:''},{alternatives:'',dueDate:''},
   {question:'bad\u0000'},{question:'bad\u202e'},{decisionOwner:'bad\nname'},{recommendation:'x'.repeat(601)},
   {alternatives:'',dueDate:'2027-02-29'},{dueDate:'0000-01-01'}])assert.equal(d.create(all,request(i,1,over)).code,'invalid-request',JSON.stringify(over));
 assert.ok(d.create(all,request(i,1,{question:'Line 1\nLine 2',alternatives:'',dueDate:'2028-02-29'})).ok);
 for(const over of [{answer:''},{sourceNote:''},{sourceNote:'bad\u0000'},{answer:'x'.repeat(801)},
   {sourceUrl:'http://example.invalid'},{sourceUrl:'https://u:p@example.invalid'},{sourceUrl:'https://example.invalid/?token=x'},
   {sourceUrl:'https://example.invalid/#fragment'},{sourceUrl:'https://example.invalid/a\tb'}])
   assert.equal(d.recordAnswer(all,'decision-1',1,{...reply,...over}).code,'invalid-answer',JSON.stringify(over));
 assert.equal(d.withdraw('decision-1',1,'').code,'invalid-withdrawal');assert.equal(d.read(all).counts.pendingCurrent,1);
 assert.ok(d.recordAnswer(all,'decision-1',1,{...reply,sourceUrl:''}).ok);assert.deepEqual(i.list(),all);
});
test('bounded queue, 200 task choices and disposed state fail closed',()=>{
 const i=inbox(200),d=createDecisionQueue();assert.equal(d.read(i.list()).choices.length,200);
 for(let n=1;n<=maxDecisionRequests;n++)assert.equal(d.create(i.list(),request(i,n)).ok,true);
 assert.equal(d.create(i.list(),request(i,maxDecisionRequests+1)).code,'request-limit');
 assert.equal(d.read(i.list()).counts.pendingCurrent,maxDecisionRequests);assert.equal(d.read(i.list()).choices.length,200-maxDecisionRequests);
 d.dispose();assert.equal(d.read(i.list()).code,'disposed');assert.equal(d.create(i.list(),request(i,1)).code,'disposed');
 assert.equal(d.recordAnswer(i.list(),'decision-1',1,reply).code,'disposed');assert.equal(d.withdraw('decision-1',1,'reason').code,'disposed');
});
class Node{
 constructor(tag){this.tag=tag;this.children=[];this.handlers=new Map();this.style={};this.value='';this.hidden=false;this.attrs={};this.firstChild=null;}
 set textContent(v){for(const c of this.children)c.parent=null;this.children=[];this.firstChild=v?{nodeType:3,data:String(v)}:null;}
 get textContent(){return (this.firstChild?.data??'')+this.children.map(c=>c.textContent).join('');}
 get childNodes(){return [...(this.firstChild?[this.firstChild]:[]),...this.children];}
 append(...nodes){for(const child of nodes){child.parent=this;this.children.push(child);}}
 prepend(child){child.parent=this;this.children.unshift(child);}
 replaceChildren(...nodes){for(const child of this.children)child.parent=null;this.children=[];this.firstChild=null;this.append(...nodes);}
 remove(){if(this.parent)this.parent.children=this.parent.children.filter(c=>c!==this);this.parent=null;}
 setAttribute(k,v){this.attrs[k]=v;this[k]=v;}
 addEventListener(k,f){const l=this.handlers.get(k)??[];l.push(f);this.handlers.set(k,l);}
 removeEventListener(k,f){this.handlers.set(k,(this.handlers.get(k)??[]).filter(x=>x!==f));}
 dispatch(k){const results=[...(this.handlers.get(k)??[])].map(f=>f({preventDefault(){},detail:1}));return results.length===1?results[0]:Promise.all(results);}
 click(){this.dispatch('click');}
 focus(){this.focused=true;}
 reset(){for(const n of walk(this))if(n.tag==='input'||n.tag==='textarea')n.value='';}
 set innerHTML(_){throw Error('unsafe markup');}
}
const walk=n=>[n,...n.children.flatMap(walk)];
const find=(r,k,v)=>walk(r).find(n=>n[k]===v);
const btn=(r,text)=>walk(r).find(n=>n.tag==='button'&&n.textContent===text);
const input=r=>find(r,'name','task-import-input');
const paste=(r,v)=>{input(r).value=v;input(r).dispatch('input');};
const review=r=>input(r).parent.parent.dispatch('submit');
const confirm=r=>btn(r,'Confirm task import');
function fixture(verify){
 const keys={back:'a',form:'form',code:'input',submit:'button',end:'button',status:'p'};
 const nodes=Object.fromEntries(Object.entries(keys).map(([k,v])=>[k,new Node(v)]));
 const desk=new Node('section');desk.hidden=true;const host=new Node('main');host.classList=new Set();host.classList.remove=host.classList.delete;
 host.querySelector=s=>s==='[data-private-desk]'?desk:nodes[s.match(/data-admin-(\w+)/)?.[1]];
 const doc=new Node('document');doc.defaultView=new Node('window');doc.defaultView.performance={now:()=>Date.now()};
 doc.createElement=t=>new Node(t);doc.getElementById=()=>null;doc.querySelector=()=>host;doc.querySelectorAll=()=>[{getAttribute:()=> 'https://www.midasapp.ai/api/site-data/fixture_key'}];
 mountAdminEntry(doc,new URL('https://fixture.midaslab.app/admin/'),verify);
 return {nodes,desk,doc,signIn:()=>{nodes.code.value='synthetic';return nodes.form.dispatch('submit');}};
}

const panel=d=>walk(d).find(n=>n.className==='cw-decision-queue');
const card=(d,n)=>walk(d).find(c=>c.className==='cw-decision-card'&&c.children[0].textContent==='Request #'+n);
const fillRequest=(d,id='task-1')=>{
 find(d,'className','cw-decision-composer').open=true;
 find(d,'name','decision-task').value=id;
 for(const [key,value] of [['decision-owner','Chief Advisor'],['decision-question','Choose release path?'],['decision-recommendation','Prefer A'],['decision-alternatives','Choose B']])find(d,'name',key).value=value;
};
const submitRequest=d=>find(d,'name','decision-owner').parent.parent.dispatch('submit');
const fillAnswer=d=>{find(d,'name','decision-answer').value='Reported answer';find(d,'name','decision-source-note').value='Source note';find(d,'name','decision-source-url').value='https://example.invalid/receipt';};
const submitAnswer=d=>find(d,'name','decision-answer').parent.parent.dispatch('submit');
test('UI explicit request and manual packet; task edit scrubs preview/draft and disables stale answer, withdrawal still works',()=>{
 const i=inbox(),root=new Node('section'),doc={createElement:t=>new Node(t)};let opened=[];
 const v=mountDecisionQueue(root,doc,{readTasks:()=>i.list(),openTask:id=>{opened.push(id);return true;}});
 v.render();fillRequest(root);submitRequest(root);
 const first=card(root,1);assert.match(first.textContent,/Pending · operator recorded/);assert.equal(find(first,'name','decision-packet').value,'');
 btn(first,'Open task #1').dispatch('click');assert.deepEqual(opened,['task-1']);
 btn(first,'Prepare request note').dispatch('click');const retained=find(first,'name','decision-packet');assert.match(retained.value,/not sent or approved/);
 fillAnswer(first);const formerAnswer=find(first,'name','decision-answer'),stale=formerAnswer.parent.parent.handlers.get('submit')[0];
 const task=i.list()[0];i.updateStatus(task.id,task.version,'blocked');v.render();assert.equal(retained.value,'');assert.equal(formerAnswer.value,'');stale({preventDefault(){}});
 const pending=card(root,1);assert.match(pending.textContent,/stale or missing task/);assert.equal(btn(pending,'Prepare request note'),undefined);
 assert.equal(find(pending,'name','decision-answer'),undefined);
 find(pending,'name','decision-withdraw-note').value='Scope changed';find(pending,'name','decision-withdraw-note').parent.parent.dispatch('submit');
 assert.match(card(root,1).textContent,/Withdrawn · operator recorded/);
 fillRequest(root);submitRequest(root);const second=card(root,2);fillAnswer(second);submitAnswer(second);
 assert.match(card(root,2).textContent,/Answer recorded · unverified, not approval/);
 const title=card(root,2).children[0].firstChild;v.hide();assert.equal(title.data,'');assert.equal(card(root,2),undefined);
 v.render();assert.match(card(root,2).textContent,/Answer recorded/);v.dispose();assert.equal(find(root,'name','decision-owner').value,'');
});
test('stale new selection rejected, duplicate pending option removed, invalid reported source rejected',()=>{
 const i=inbox(2),root=new Node('section'),doc={createElement:t=>new Node(t)};
 const v=mountDecisionQueue(root,doc,{readTasks:()=>i.list(),openTask:()=>true});v.render();fillRequest(root);
 const t=i.list()[0];i.updateStatus(t.id,t.version,'blocked');submitRequest(root);
 assert.match(root.textContent,/The task changed/);assert.equal(card(root,1),undefined);
 v.render();fillRequest(root);submitRequest(root);assert.ok(card(root,1));
 assert.equal(find(root,'name','decision-task').children.map(o=>o.value).includes('task-1'),false);
 fillAnswer(card(root,1));find(card(root,1),'name','decision-source-url').value='https://example.invalid/?secret=1';
 submitAnswer(card(root,1));assert.match(root.textContent,/Enter a reported answer and source note/);assert.match(card(root,1).textContent,/Pending/);
 fillAnswer(card(root,1));submitAnswer(card(root,1));assert.match(card(root,1).textContent,/Answer recorded/);v.dispose();
});
test('actual signed-in navigation resets status filter, hidden view scrub, decision state independent of task and backup, clear on logout',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});const f=fixture(async()=>({kind:'accepted',expiresInSeconds:45}));await f.signIn();const d=f.desk;
 btn(d,'Import task list').dispatch('click');paste(d,[row(1),row(2,{status:'waiting'})].join('\n'));review(d);confirm(d).dispatch('click');
 const cards=()=>walk(d).filter(n=>n.className==='cw-desk-card');
 const filter=walk(d).find(n=>n.tag==='select'&&n.children.some(c=>c.textContent==='All tasks'));
 filter.value='blocked';filter.dispatch('change');assert.equal(cards().length,1);
 btn(d,'Decisions').dispatch('click');const view=panel(d);fillRequest(view);find(view,'name','decision-question').value='PRIVATE DECISION QUESTION';submitRequest(view);
 const requestCard=card(view,1);btn(requestCard,'Prepare request note').dispatch('click');
 const retained=find(requestCard,'name','decision-packet'),retainedTitle=requestCard.children[1].firstChild;
 btn(requestCard,'Open task #1').dispatch('click');
 assert.equal(btn(d,'Work inbox')['aria-pressed'],'true');assert.equal(cards().length,2);
 assert.ok(cards().find(c=>c.children[0].textContent==='Task 1').children[0].focused);
 assert.equal(retained.value,'');assert.equal(retainedTitle.data,'');assert.equal(card(view,1),undefined);
 btn(d,'Prepare backup').dispatch('click');const backup=walk(d).find(n=>n.tag==='textarea'&&n.readOnly&&n.value.includes('crewward-task-plans/v1'));
 assert.ok(backup);assert.doesNotMatch(backup.value,/PRIVATE DECISION QUESTION|Chief Advisor|decision-1/);
 btn(d,'Decisions').dispatch('click');assert.match(card(view,1).textContent,/PRIVATE DECISION QUESTION/);
 fillAnswer(card(view,1));submitAnswer(card(view,1));assert.match(card(view,1).textContent,/Answer recorded · unverified, not approval/);
 btn(d,'Work inbox').dispatch('click');assert.match(cards()[0].textContent,/Ready · work not reported/);
 btn(d,'Decisions').dispatch('click');const terminal=card(view,1).children[0].firstChild;fillRequest(view);
 f.nodes.end.dispatch('click');assert.equal(terminal.data,'');assert.equal(find(view,'name','decision-question').value,'');assert.equal(d.children.length,0);
 await f.signIn();btn(d,'Decisions').dispatch('click');assert.equal(card(panel(d),1),undefined);assert.match(panel(d).textContent,/0 pending/);
 f.nodes.end.dispatch('click');
});
for(const ending of ['expiry','pagehide'])test('decision fields, packet and retained row scrub on '+ending,async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});const f=fixture(async()=>({kind:'accepted',expiresInSeconds:45}));await f.signIn();const d=f.desk;
 btn(d,'Import task list').dispatch('click');paste(d,row(1));review(d);confirm(d).dispatch('click');
 btn(d,'Decisions').dispatch('click');const view=panel(d);fillRequest(view);submitRequest(view);
 const r=card(view,1);btn(r,'Prepare request note').dispatch('click');fillAnswer(r);
 const packet=find(r,'name','decision-packet'),answer=find(r,'name','decision-answer'),title=r.children[0].firstChild,stale=answer.parent.parent.handlers.get('submit')[0];
 if(ending==='expiry')t.mock.timers.tick(45000);else f.doc.defaultView.dispatch('pagehide');
 assert.equal(packet.value,'');assert.equal(answer.value,'');assert.equal(title.data,'');assert.equal(d.children.length,0);stale({preventDefault(){}});assert.equal(d.children.length,0);
});


test('current decisions sort by earliest date then numeric request order, stale/history stay separate',()=>{
 const rec=(n,dueDate,over={})=>({id:'decision-'+n,dueDate,status:'pending',freshness:'current',...over});
 const rows=[rec(10,'2026-12-25'),rec(2,''),rec(3,'2026-12-24'),rec(1,'2026-12-25'),rec(4,'2025-01-01',{freshness:'changed'}),rec(5,'',{status:'withdrawn'}),rec(6,'',{status:'answer-recorded'})];
 const before=JSON.stringify(rows),p=orderDecisionRows(rows,'2026-12-25');
 assert.deepEqual(p.current.map(x=>x.record.id),['decision-3','decision-1','decision-10','decision-2']);
 assert.deepEqual(p.current.map(x=>x.timing),['Earlier than device date','Due on device date','Due on device date','No date recorded']);
 assert.deepEqual(p.stale.map(x=>x.id),['decision-4']);assert.deepEqual(p.history.map(x=>x.id),['decision-5','decision-6']);assert.equal(JSON.stringify(rows),before);
 assert.match(orderDecisionRows(rows,'not-a-date').current[0].timing,/lateness unknown/);
 assert.equal(orderDecisionRows([...rows,rows[0]],'2026-12-25'),null);
 assert.equal(orderDecisionRows([rec(1,'2026-02-30')],'2026-12-25'),null);
 assert.equal(orderDecisionRows([rec(1,' ')],'2026-12-25'),null);
 assert.equal(orderDecisionRows([rec(101,'')],'2026-12-25'),null);
 assert.equal(orderDecisionRows([rec(1,null)],'2026-12-25'),null);
});

test('decision groups show current dates in order, retain stale withdrawal, and scrub on hide',()=>{
 const i=inbox(),root=new Node('section'),doc={createElement:t=>new Node(t)};
 const v=mountDecisionQueue(root,doc,{readTasks:()=>i.list(),openTask:()=>true});v.render();
 for(const [id,due] of [['task-1','2028-01-02'],['task-2',''],['task-3','2028-01-01']]){
  fillRequest(root,id);find(root,'name','decision-due').value=due;submitRequest(root);
 }
 const list=()=>find(root,'aria-labelledby','cw-current-requests');
 const names=()=>list().children.filter(n=>n.className==='cw-decision-card').map(n=>n.children[0].textContent);
 assert.deepEqual(names(),['Request #3','Request #1','Request #2']);
 const t=i.list()[2];i.updateStatus(t.id,t.version,'blocked');v.render();
 assert.deepEqual(names(),['Request #1','Request #2']);const old=card(root,3);assert.equal(old.parent['aria-labelledby'],'cw-stale-requests');assert.equal(btn(old,'Prepare request note'),undefined);
 const retained=old.children[0].firstChild;v.hide();assert.equal(retained.data,'');assert.equal(card(root,3),undefined);v.dispose();
});

test('device-date transition updates labels on render without destroying an unsubmitted new-request draft',t=>{
 const now=new Date(2026,11,25,23,59).getTime();t.mock.timers.enable({apis:['Date'],now});
 const i=inbox(),root=new Node('section'),doc={createElement:t=>new Node(t)};
 const v=mountDecisionQueue(root,doc,{readTasks:()=>i.list(),openTask:()=>true});v.render();fillRequest(root,'task-1');find(root,'name','decision-due').value='2026-12-25';submitRequest(root);
 assert.match(card(root,1).textContent,/Due on device date/);
 fillRequest(root,'task-2');find(root,'name','decision-question').value='Unsubmitted draft';
 t.mock.timers.setTime(now+120000);assert.match(card(root,1).textContent,/Due on device date/);
 v.render();assert.match(card(root,1).textContent,/Earlier than device date/);assert.equal(find(root,'name','decision-question').value,'Unsubmitted draft');assert.equal(find(root,'name','decision-task').value,'task-2');v.dispose();
});

test('queue-first review, composer disclosure, focus and priority groups remain independent',()=>{
 const i=inbox(3),root=new Node('section'),doc={createElement:t=>new Node(t)};
 const v=mountDecisionQueue(root,doc,{readTasks:()=>i.list(),openTask:()=>true});
 v.render();const queue=panel(root),composer=find(queue,'className','cw-decision-composer');
 const currentHeading=find(queue,'id','cw-current-requests'),stale=find(queue,'id','cw-stale-requests').parent;
 const currentRows=find(queue,'aria-labelledby','cw-current-requests');
 assert.equal(composer.open,false);assert.equal(stale.hidden,true);
 assert.ok(queue.children.indexOf(currentHeading)<queue.children.indexOf(composer));
 fillRequest(root);find(root,'name','decision-question').value='';submitRequest(root);
 assert.equal(composer.open,true);assert.equal(card(root,1),undefined);
 find(root,'name','decision-question').value='Choose safe option?';find(root,'name','decision-due').value='2028-01-02';submitRequest(root);
 assert.equal(composer.open,false);assert.equal(card(root,1).children[0].focused,true);
 assert.match(card(root,1).textContent,/Current task record: Open · not reported done/);
 fillRequest(root,'task-2');find(root,'name','decision-due').value='2028-01-01';submitRequest(root);
 assert.deepEqual(currentRows.children.map(c=>c.children[0].textContent),['Request #2','Request #1']);
 const old=i.list()[0];i.updateStatus(old.id,old.version,'blocked');
 v.render();assert.equal(stale.hidden,false);assert.match(stale.children[0].textContent,/\(1\)/);
 assert.equal(card(root,1).parent.parent,stale);assert.notEqual(card(root,2).parent.parent,stale);
 assert.match(card(root,1).textContent,/Current task record: Blocked · operator recorded/);
 assert.equal(btn(card(root,1),'Prepare request note'),undefined);
 assert.match(card(root,2).textContent,/any unverified evidence link/);
 fillRequest(root,'task-3');find(root,'name','decision-question').value='Keep draft';v.render();
 assert.equal(composer.open,true);assert.equal(find(root,'name','decision-question').value,'Keep draft');
 v.hide();assert.equal(composer.open,false);assert.equal(stale.hidden,true);
 assert.equal(find(root,'name','decision-question').value,'');v.dispose();
});
