import test from 'node:test';
import assert from 'node:assert/strict';
import {captureWorkloadBaseline,compareWorkloadBaseline,mountWorkloadBaseline} from '../site/workload-baseline.mjs';
import {createWorkInbox} from '../site/work-inbox.mjs';
import {createSessionOverview} from '../site/session-overview.mjs';
import {mountAdminEntry} from '../site/admin-route.mjs';

const start=Date.parse('2026-12-24T15:00:00Z');
const end=start+60_000;
const row=(n,overrides={})=>({id:'task-'+n,title:'Synthetic task '+n,owner:'Builder',
 status:'open',dueDate:'',hasEvidenceLink:false,handoff:null,...overrides});

test('baseline is a minimal copy with exact owner labels, not raw task data or a mutable alias',()=>{
 const tasks=[row(2,{status:'done',hasEvidenceLink:true,owner:'builder'}),row(1,{status:'blocked',
  title:'Synthetic title',owner:'Builder',dueDate:'2026-12-25',handoff:{to:'Other'},
  doneWhen:'Private criteria',nextAction:'Private notes',evidenceUrl:'https://fixture.test/private-proof'})];
 const captured=captureWorkloadBaseline(tasks,start);
 assert.equal(captured.ok,true);
 assert.deepEqual(captured.baseline,{at:start,rows:[
  {id:'task-1',owner:'Builder',status:'blocked',dueDate:'2026-12-25',hasEvidenceLink:false,pendingHandoff:true},
  {id:'task-2',owner:'builder',status:'done',dueDate:'',hasEvidenceLink:true,pendingHandoff:false}
 ]});
 assert.deepEqual(captured.totals,{total:2,unfinished:1,open:0,waiting:1,done:1,doneWithLink:1,doneWithoutLink:0,pending:1});
 tasks[1].owner='Changed later'; tasks[1].handoff.to='Changed later too';
 assert.equal(captured.baseline.rows[0].owner,'Builder');
 assert.match(JSON.stringify(captured.baseline),/pendingHandoff/);
 for(const privateValue of ['Synthetic title','Private criteria','Private notes','fixture.test','Changed later']) {
  assert.ok(!JSON.stringify(captured.baseline).includes(privateValue));
 }
});

test('compare partitions new, missing and retained IDs and preserves independent overlapping field counts',()=>{
 const before=[row(1,{status:'blocked'}),row(2,{handoff:{to:'Reviewer'}}),row(3,{status:'done'}),
  row(4,{status:'blocked'}),row(5,{owner:'builder'}),row(6),row(7,{status:'done',hasEvidenceLink:true})];
 const after=[row(1,{status:'done',hasEvidenceLink:true,dueDate:'2026-12-25'}),
  row(2,{owner:'Reviewer',status:'done'}),row(3,{status:'open'}),row(4,{status:'blocked'}),
  row(5,{owner:'builder'}),row(8,{status:'done',hasEvidenceLink:true}),row(9,{status:'done'})];
 const b=captureWorkloadBaseline(before,start).baseline;
 const result=compareWorkloadBaseline(b,after,end);
 assert.equal(result.ok,true);
 assert.deepEqual(result.changes,{new:2,missing:2,retained:5,changed:3,unchanged:2,
  owner:1,status:3,dueDate:1,hasEvidenceLink:1,pendingHandoff:1,newlyDoneWithLink:1,newlyDoneWithoutLink:1,
  newDoneWithLink:1,newDoneWithoutLink:1,reopened:1,stillWaiting:1});
 assert.deepEqual(result.differences.map(x=>[x.id,x.kind]),[
  ['task-1','changed'],['task-2','changed'],['task-3','changed'],['task-6','missing'],['task-7','missing'],
  ['task-8','new'],['task-9','new']]);
 assert.equal(result.differences.find(x=>x.id==='task-6').title,undefined);
 assert.deepEqual(result.owners.find(x=>x.owner==='Builder'),{owner:'Builder',before:4,after:2,
  beforeWaiting:2,afterWaiting:1,beforePending:1,afterPending:0});
 assert.equal(result.owners.find(x=>x.owner==='Reviewer').after,0);
 assert.equal(result.owners.find(x=>x.owner==='builder').before,1);
 assert.equal(result.before.total,result.changes.retained+result.changes.missing);
 assert.equal(result.after.total,result.changes.retained+result.changes.new);
});

test('invalid rows, duplicate IDs, dates, clock rollback and over-capacity snapshots fail closed',()=>{
 const valid=[row(1)];
 const b=captureWorkloadBaseline(valid,start).baseline;
 for(const invalid of [null,[row(1),row(1)],[row(0)],[row(1,{status:'active'})],
   [row(1,{dueDate:'2026-02-29'})],[row(1,{dueDate:'0000-01-01'})],
   [row(1,{owner:'bad\u202eowner'})],[row(1,{owner:'  Builder '})],
   [row(1,{handoff:{}})],[row(1,{status:'done',handoff:{to:'Other'}})],
   [row(1,{hasEvidenceLink:'yes'})],Array.from({length:201},(_,i)=>row(i+1))]){
    assert.deepEqual(captureWorkloadBaseline(invalid,start),{ok:false,code:'unavailable'});
    assert.deepEqual(compareWorkloadBaseline(b,invalid,end),{ok:false,code:'unavailable'});
 }
 for(const t of [NaN,Infinity,-1,1.25,8640000000000001]){
  assert.deepEqual(captureWorkloadBaseline(valid,t),{ok:false,code:'unavailable'});
  assert.deepEqual(compareWorkloadBaseline(b,valid,t),{ok:false,code:'unavailable'});
 }
 assert.deepEqual(compareWorkloadBaseline(b,valid,start-1),{ok:false,code:'clock'});
 assert.deepEqual(compareWorkloadBaseline({at:start,rows:[...b.rows,...b.rows]},valid,end),{ok:false,code:'unavailable'});
 assert.deepEqual(compareWorkloadBaseline({at:start,rows:[{...b.rows[0],evidenceUrl:'https://fixture.test'}]},valid,end),{ok:false,code:'unavailable'});
});

test('200 records compare in bounded groups; empty, equal-clock and reordered records are well-defined',()=>{
 const records=Array.from({length:200},(_,i)=>row(i+1,{owner:'Owner '+(i%40)}));
 const b=captureWorkloadBaseline(records,start).baseline;
 const updated=records.map((r,i)=>({...r,status:i%2===0?'done':'blocked'})).reverse();
 const compared=compareWorkloadBaseline(b,updated,end);
 assert.equal(compared.changes.changed,200);
 assert.equal(compared.changes.newlyDoneWithoutLink,100);
 assert.equal(compared.after.waiting,100);
 assert.equal(compared.owners.length,40);
 const equal=compareWorkloadBaseline(b,[...records].reverse(),start);
 assert.equal(equal.changes.unchanged,200);
 assert.equal(equal.differences.length,0);
 const empty=captureWorkloadBaseline([],0).baseline;
 assert.equal(compareWorkloadBaseline(empty,[],0).after.total,0);
});

test('real inbox projection leaves evidence unverified and distinguishes handoff proposal from recorded acceptance',()=>{
 const inbox=createWorkInbox(),view=createSessionOverview();
 const records=()=>view.replace(view.read(),{tasks:inbox.list(),meeting:null}).tasks;
 let t=inbox.add({title:'Fixture task',owner:'Builder',doneWhen:'Proof',evidenceUrl:'https://fixture.test/private-proof'}).task;
 const b=captureWorkloadBaseline(records(),start).baseline;
 t=inbox.propose(t.id,t.version,{to:'Reviewer'}).task;
 let d=compareWorkloadBaseline(b,records(),end);
 assert.equal(d.changes.pendingHandoff,1);assert.equal(d.changes.owner,0);
 assert.equal(d.after.pending,1);
 t=inbox.accept(t.id,t.version,{by:'Reviewer'}).task;
 t=inbox.updateStatus(t.id,t.version,'done').task;
 d=compareWorkloadBaseline(b,records(),end);
 assert.equal(d.changes.owner,1);assert.equal(d.changes.newlyDoneWithLink,1);
 assert.equal(d.after.pending,0);
 assert.ok(!JSON.stringify(d).includes('fixture.test'));
});

class E {
 constructor(tag){this.tag=tag;this.children=[];this.contentNodes=[];this.events={};this.style={};this.value='';this.hidden=false;this.disabled=false;}
 get childNodes(){return [...this.children,...this.contentNodes];}
 get textContent(){return this.childNodes.map(n=>n.nodeType===3?n.data:n.textContent).join('');}
 set textContent(v){this.children=[];this.contentNodes=v?[{nodeType:3,data:v}]:[];}
 append(...n){for(const c of n){c.parent=this;this.children.push(c);}}
 prepend(n){n.parent=this;this.children.unshift(n);}
 replaceChildren(...n){this.children=[];this.contentNodes=[];this.append(...n);}
 remove(){if(this.parent)this.parent.children=this.parent.children.filter(n=>n!==this);}
 setAttribute(k,v){this[k]=v;}
 addEventListener(k,f){this.events[k]=f;}
 removeEventListener(k){delete this.events[k];}
 focus(){}
 reset(){for(const n of walk(this))if(n.tag==='input'||n.tag==='textarea')n.value='';}
 dispatch(k){return this.events[k]?.({preventDefault(){}});}
}
const walk=r=>[r,...r.children.flatMap(walk)];
const find=(r,key,value)=>walk(r).find(n=>n[key]===value);
const button=(r,name)=>walk(r).find(n=>n.tag==='button'&&n.textContent===name);
const doc=()=>{const d=new E('document');d.createElement=t=>new E(t);return d;};
const contains=(r,words)=>r.textContent.includes(words);

test('review capture and comparison are explicit; stale reviews, stale results and unavailable states are clear',()=>{
 const root=new E('section');let time=start;
 const view=mountWorkloadBaseline(root,doc(),{clock:()=>time});
 const review=button(root,'Review workload baseline'),capture=button(root,'Capture reviewed baseline'),
 compare=button(root,'Compare current records'),clear=button(root,'Clear baseline');
 assert.equal(review.disabled,true);
 view.render([row(1)]);assert.equal(review.disabled,false);assert.equal(capture.disabled,true);
 review.dispatch('click');assert.equal(capture.disabled,false);assert.ok(contains(root,'Reviewed only'));
 view.render([row(1,{owner:'Changed owner'})]);assert.equal(capture.disabled,true);
 capture.dispatch('click');assert.equal(compare.disabled,true);
 review.dispatch('click');capture.dispatch('click');
 assert.equal(compare.disabled,false);assert.equal(review.disabled,true);
 time=end;
 view.render([row(1,{owner:'New owner'})]);
 compare.dispatch('click');
 const item=walk(root).find(n=>n.tag==='strong'&&n.textContent==='New owner');
 const textRef=item.childNodes[0];assert.ok(textRef.data);
 assert.ok(contains(root,'Comparison ready. Recorded states only, not live activity.'));
 // No record change from filtering or section navigation should invalidate the result.
 view.render([row(1,{owner:'New owner'})]);assert.equal(item.textContent,'New owner');
 view.render(null);
 assert.equal(item.textContent,'');assert.equal(textRef.data,'');assert.equal(compare.disabled,true);
 assert.ok(contains(root,'Recorded task snapshot unavailable'));
 view.render([row(1,{owner:'New owner'})]);
 assert.ok(!contains(root,'Recorded task snapshot unavailable'));
 assert.ok(contains(root,'Recorded tasks available again'));
 compare.dispatch('click');
 assert.ok(contains(root,'Comparison ready'));
 time=start-1;compare.dispatch('click');
 assert.ok(contains(root,'Device clock is earlier'));
 clear.dispatch('click');
 assert.equal(compare.disabled,true);assert.equal(review.disabled,false);
 assert.ok(contains(root,'No baseline captured'));
 view.dispose();assert.equal(root.children.length,0);
 view.render([row(5)]);review.dispatch('click');assert.equal(root.children.length,0);
});

function fixture(){
 const keys={back:'a',form:'form',code:'input',submit:'button',end:'button',status:'p'};
 const nodes=Object.fromEntries(Object.entries(keys).map(([k,v])=>[k,new E(v)]));
 const desk=new E('section');desk.hidden=true;
 const host=new E('main');host.classList=new Set();host.classList.remove=host.classList.delete;
 host.querySelector=s=>s==='[data-private-desk]'?desk:nodes[s.match(/data-admin-(\w+)/)?.[1]];
 const d=doc();d.defaultView=new E('window');d.getElementById=()=>null;d.querySelector=()=>host;
 d.querySelectorAll=()=>[{getAttribute:()=> 'https://www.midasapp.ai/api/site-data/key_1234'}];
 const verify=async()=>({kind:'accepted',expiresInSeconds:45});
 mountAdminEntry(d,new URL('https://fixture.midaslab.app/admin'),verify);
 return {nodes,desk,d,signIn:()=>{nodes.code.value='synthetic';return nodes.form.dispatch('submit');}};
}
for(const mode of ['signout','expiry','pagehide'])test('synthetic signed-in admin entry captures all records and scrubs retained baseline descendants on '+mode,async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:start});
 const {nodes,desk,d,signIn}=fixture();
 assert.equal(desk.hidden,true);
 await signIn();assert.equal(desk.hidden,false);
 button(desk,'Bring your team').dispatch('click');
 for(const [name,owner] of [['Synthetic first task','Unique first owner'],['Synthetic second task','Unique second owner']]){
  find(desk,'name','title').value=name;find(desk,'name','owner').value=owner;
  find(desk,'name','doneWhen').value='Observed receipt';find(desk,'name','title').parent.parent.dispatch('submit');
 }
 const filter=find(desk,'tag','select');filter.value='done';filter.dispatch('change');
 button(desk,'Owner overview').dispatch('click');
 const box=find(desk,'className','cw-workload-baseline');
 button(box,'Review workload baseline').dispatch('click');
 assert.ok(contains(box,'2 recorded tasks'));
 button(box,'Capture reviewed baseline').dispatch('click');
 button(box,'Compare current records').dispatch('click');
 const name=walk(box).find(n=>n.tag==='strong'&&n.textContent==='Unique first owner');
 const nameText=name.childNodes[0];
 assert.equal(nameText.data,'Unique first owner');
 if(mode==='signout') nodes.end.dispatch('click');
 if(mode==='expiry') t.mock.timers.tick(45000);
 if(mode==='pagehide') d.defaultView.dispatch('pagehide');
 assert.equal(name.textContent,'');assert.equal(nameText.data,'');
 assert.equal(desk.hidden,true);assert.equal(desk.children.length,0);
 await signIn();
 const fresh=find(desk,'className','cw-workload-baseline');
 assert.ok(contains(fresh,'No baseline captured in this session.'));
 assert.ok(!contains(fresh,'Unique first owner'));assert.equal(button(fresh,'Compare current records').disabled,true);
 nodes.end.dispatch('click');
});

test('synthetic admin entry compares real recorded edits, includes filtered-out tasks and labels timestamp/limits',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:start});
 const {nodes,desk,signIn}=fixture();await signIn();
 const add=(title,owner)=>{
  find(desk,'name','title').value=title;find(desk,'name','owner').value=owner;
  find(desk,'name','doneWhen').value='Recorded receipt';find(desk,'name','title').parent.parent.dispatch('submit');
 };
 button(desk,'Bring your team').dispatch('click');
 add('Synthetic original','Synthetic builder');
 button(desk,'Owner overview').dispatch('click');
 const box=find(desk,'className','cw-workload-baseline');
 button(box,'Review workload baseline').dispatch('click');
 button(box,'Capture reviewed baseline').dispatch('click');
 assert.ok(contains(box,'Baseline captured 2026-12-24 15:00:00.000 UTC'));
 button(desk,'Work inbox').dispatch('click');
 button(desk,'Mark done').dispatch('click');
 add('Synthetic addition','Synthetic reviewer');
 const filter=find(desk,'tag','select');filter.value='done';filter.dispatch('change');
 button(desk,'Owner overview').dispatch('click');
 t.mock.timers.tick(10000);
 button(box,'Compare current records').dispatch('click');
 assert.ok(contains(box,'Compared 2026-12-24 15:00:10.000 UTC (device clock, not verified provider time)'));
 assert.ok(contains(box,'Current: 2 recorded tasks · 1 unfinished'));
 assert.ok(contains(box,'1 new local IDs · 0 no longer present (not counted as completed) · 1 retained IDs: 1 changed, 0 unchanged'));
 assert.ok(contains(box,'Retained IDs newly marked done: 0 link unverified · 1 no evidence link'));
 assert.ok(contains(box,'Recorded states only, not live activity.'));
 nodes.end.dispatch('click');
});
