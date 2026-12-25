import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorkInbox} from '../site/work-inbox.mjs';
import {parseTaskImport,maxImportChars} from '../site/task-import.mjs';
import {exportTaskPlans,mountTaskPlanExport} from '../site/task-plan-export.mjs';
import {mountAdminEntry} from '../site/admin-route.mjs';

const task=(i,over={})=>({key:'issue-'+i,title:'Task '+i,owner:'Owner '+i,doneWhen:'Proof '+i,dueDate:'2028-02-29',status:'open',nextAction:'Verify '+i,...over});
const row=(i,over={})=>{const t=task(i,over);return [t.key,t.title,t.owner,t.doneWhen,t.dueDate,t.status==='blocked'?'waiting':t.status,t.nextAction].join('\t');};
const header='Task ID\tTask\tOwner\tDone when\tDue date\tStatus\tNext action';
const planFields=t=>({key:t.key,title:t.title,owner:t.owner,doneWhen:t.doneWhen,dueDate:t.dueDate,status:t.status,nextAction:t.nextAction});
function populated(n=2){
 const inbox=createWorkInbox();
 assert.equal(inbox.importPlans(parseTaskImport(Array.from({length:n},(_,i)=>row(i+1)).join('\n')).plans,inbox.importSnapshot()).ok,true);
 return inbox;
}
test('preserves exactly seven portable fields, Unicode, date blanks and waiting steps; shared parser and empty inbox import roundtrip',()=>{
 const inbox=populated(2);
 let first=inbox.list()[0];
 first=inbox.revise(first.id,first.version,{doneWhen:first.doneWhen,nextAction:'核對報告',dueDate:'',evidenceUrl:'https://example.invalid/PRIVATE-EVIDENCE'}).task;
 const proposed=inbox.propose(first.id,first.version,{to:'Backup',note:'PRIVATE-HANDOFF'}).task;
 const receipt=inbox.recordOutcome(proposed.id,proposed.version,{kind:'review',url:'https://example.invalid/PRIVATE-RECEIPT',note:'PRIVATE-NOTE'}).task;
 assert.ok(inbox.returnHandoff(receipt.id,receipt.version,{by:'Backup'}).ok);
 const second=inbox.list()[1];assert.ok(inbox.updateStatus(second.id,second.version,'blocked').ok);
 const before=inbox.list();const result=exportTaskPlans(before);
 assert.equal(result.ok,true);assert.equal(result.count,2);assert.equal(result.total,2);
 assert.ok(result.text.startsWith(header+'\n'));assert.match(result.text,/核對報告/);
 assert.doesNotMatch(result.text,/PRIVATE|Backup|task-1|history|version|evidenceUrl/);
 assert.deepEqual(parseTaskImport(result.text).plans,before.map(planFields));
 const target=createWorkInbox();assert.deepEqual(target.importPlans(parseTaskImport(result.text).plans,target.importSnapshot()),{ok:true,count:2});
 assert.deepEqual(target.list().map(planFields),before.map(planFields));
 assert.deepEqual(inbox.list(),before);
 const waiting=exportTaskPlans(before,'waiting');assert.equal(waiting.count,1);
 assert.equal(waiting.excluded.outside,1);assert.deepEqual(parseTaskImport(waiting.text).plans,[planFields(before[1])]);
 const open=exportTaskPlans(before,'open');assert.equal(open.count,1);assert.equal(open.excluded.outside,1);
});
test('all exclusions are counted once; ambiguity includes completed/pending records and normalized title/owner matches',()=>{
 const tasks=[
  task(1,{status:'done',title:'PRIVATE-DONE'}),
  task(2,{handoff:{to:'PRIVATE-PENDING'}}),
  task(3,{key:'duplicate'}),task(4,{key:'duplicate',title:'PRIVATE-DUPLICATE'}),
  task(5,{key:'done-key'}),task(6,{key:'done-key',status:'done'}),
  task(7,{title:'Shared title',owner:'Name'}),task(8,{title:'Ｓｈａｒｅｄ title',owner:'NAME'}),
  task(9,{key:'has space'}),task(10,{doneWhen:'two\nlines'}),task(11,{nextAction:'two\tcolumns'}),
  task(12,{dueDate:'2027-02-29'}),task(13,{status:'blocked',nextAction:''}),
  task(14,{nextAction:'=PRIVATE-FORMULA'}),task(15,{owner:'＋PRIVATE-FULLWIDTH'}),task(16,{title:'"PRIVATE-QUOTE'}),
  task(17,{key:'valid/id-17'}),task(18,{status:'blocked',nextAction:'Wait for proof'})
 ];
 const result=exportTaskPlans(tasks);assert.equal(result.ok,true);assert.equal(result.total,18);assert.equal(result.count,2);
 assert.deepEqual(result.excluded,{done:2,pending:1,outside:0,ambiguousId:3,ambiguousPair:2,nonportable:5,unsafeLiteral:3});
 assert.equal(result.total,result.count+Object.values(result.excluded).reduce((a,b)=>a+b,0));
 assert.doesNotMatch(result.text,/PRIVATE|duplicate|Shared title|two|has space/);
 assert.deepEqual(parseTaskImport(result.text).plans,[planFields(tasks[16]),planFields(tasks[17])]);
 const waiting=exportTaskPlans(tasks,'waiting');assert.equal(waiting.count,1);assert.equal(waiting.excluded.done,2);assert.equal(waiting.excluded.pending,1);
 assert.equal(waiting.total,waiting.count+Object.values(waiting.excluded).reduce((a,b)=>a+b,0));
});
test('spreadsheet injection, unsafe invisible/control/trim/quote fields are refused without mutating or prefixing',()=>{
 const formulas=['=1+1','+formula','-formula','@function',"'text",'"text','＝fullwidth','﹫small','＋fullwidth','－fullwidth','＂quote'];
 for(const [i,formula] of formulas.entries()){
   for(const name of ['title','owner','doneWhen','nextAction']){
     const bad=task(i,{[name]:formula});const result=exportTaskPlans([bad]);
     assert.equal(result.count,0,JSON.stringify(bad));assert.equal(result.excluded.unsafeLiteral,1);assert.equal(result.text,'');
   }
 }
 for(const bad of [' lead','trim ','two\u2028lines','\u200b=1','a\u0000b','a\r\nb','a\tb']){
   const result=exportTaskPlans([task(1,{nextAction:bad})]);
   assert.equal(result.count,0,JSON.stringify(bad));assert.equal(result.excluded.nonportable,1);
 }
 // Formula-like IDs are rejected by the portable-key gate rather than modified.
 for(const key of ['=SUM','@x','-x','foo//bar','foo/','https://example.invalid','KEY','a'.repeat(81)]){
   const result=exportTaskPlans([task(1,{key})]);assert.equal(result.count,0,key);
 }
 // Literal interior punctuation survives exact export; no inference or mutation.
 const exact=task(2,{title:'Check + values',nextAction:'Ask @Owner for "proof"'});
 assert.deepEqual(parseTaskImport(exportTaskPlans([exact]).text).plans,[exact]);
});
test('200 rows fit when portable; above cap or oversized intact lists refuse whole output, never truncate',()=>{
 const tasks=Array.from({length:200},(_,i)=>task(i+1));
 const result=exportTaskPlans(tasks);assert.equal(result.ok,true);assert.equal(result.count,200);
 assert.equal(result.text.split('\n').length,201);assert.equal(parseTaskImport(result.text).plans.length,200);
 assert.equal(exportTaskPlans([...tasks,task(201)]).ok,false);
 const huge=tasks.map(t=>({...t,key:(t.key+'-').padEnd(80,'a'),title:t.title.padEnd(160,'x'),owner:t.owner.padEnd(80,'x'),doneWhen:'繁'.repeat(1000),nextAction:'n'.repeat(300)}));
 assert.ok(huge.map(t=>Object.values(t).join('\t')).join('\n').length>maxImportChars);
 const overflow=exportTaskPlans(huge);
 assert.equal(overflow.ok,false);assert.equal(overflow.code,'too-large');assert.equal(overflow.count,200);assert.equal(overflow.text,undefined);
 assert.equal(exportTaskPlans(tasks,'unknown').ok,false);
 assert.equal(exportTaskPlans([{status:'done'}]).text,'');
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
 return {nodes,desk,signIn:()=>{nodes.code.value='synthetic';return nodes.form.dispatch('submit');}};
}

const output=d=>find(d,'name','task-export-output');
const scope=d=>find(d,'name','task-export-scope');
const prepare=d=>btn(d,'Review task spreadsheet');
const exportPanel=d=>walk(d).find(n=>n.className==='cw-task-plan-export');
test('private export preview is explicit; scope/inbox/close/hide/clear/dispose scrub retained values and no stale callback can recreate them',()=>{
 const inbox=populated(2),root=new Node('main'),doc={createElement:t=>new Node(t)};
 assert.ok(inbox.updateStatus(inbox.list()[1].id,inbox.list()[1].version,'blocked').ok);
 const v=mountTaskPlanExport(root,doc,inbox);
 assert.equal(output(root).value,'');assert.equal(output(root).readOnly,true);
 prepare(root).dispatch('click');assert.match(output(root).value,/issue-1/);assert.match(output(root).value,/issue-2/);
 assert.match(root.textContent,/2 portable rows · 0 omitted · 2 recorded tasks/);
 const original=find(root,'textContent','All unfinished (open and waiting): 2 portable rows · 0 omitted · 2 recorded tasks').firstChild;
 scope(root).value='waiting';scope(root).dispatch('change');assert.equal(output(root).value,'');assert.equal(original.data,'');
 prepare(root).dispatch('click');assert.doesNotMatch(output(root).value,/issue-1/);assert.match(output(root).value,/issue-2/);
 const first=inbox.list()[0];inbox.revise(first.id,first.version,{doneWhen:first.doneWhen,nextAction:'Updated',dueDate:first.dueDate});
 v.invalidate();assert.equal(output(root).value,'');
 prepare(root).dispatch('click');btn(root,'Clear task spreadsheet').dispatch('click');assert.equal(output(root).value,'');
 prepare(root).dispatch('click');exportPanel(root).open=false;exportPanel(root).dispatch('toggle');assert.equal(output(root).value,'');
 prepare(root).dispatch('click');v.hide();assert.equal(output(root).value,'');
 prepare(root).dispatch('click');const stale=prepare(root).handlers.get('click')[0],retained=output(root);
 v.dispose();stale();assert.equal(retained.value,'');assert.equal(retained.disabled,true);assert.equal(scope(root).value,'all');
});
test('signed-in export scope ignores visible filter, omits pending handoff, and clears on leaving work or signing out',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});
 const f=fixture(async()=>({kind:'accepted',expiresInSeconds:45}));await f.signIn();const d=f.desk;
 btn(d,'Import task list').dispatch('click');
 paste(d,[row(1),row(2,{status:'blocked'}),row(3)].join('\n'));review(d);confirm(d).dispatch('click');
 const cards=()=>walk(d).filter(n=>n.className==='cw-desk-card');
 assert.equal(cards().length,3);
 const pending=cards().find(card=>card.textContent.includes('Task ID: issue-3'));
 find(pending,'name','next').value='Backup';btn(pending,'Propose handoff').dispatch('click');
 const filter=walk(d).find(n=>n.tag==='select'&&n.children.some(c=>c.textContent==='All tasks'));
 filter.value='blocked';filter.dispatch('change');assert.equal(cards().length,1);
 prepare(d).dispatch('click');
 assert.match(output(d).value,/issue-1/);assert.match(output(d).value,/issue-2/);assert.doesNotMatch(output(d).value,/issue-3|Backup/);
 assert.match(d.textContent,/Pending handoffs: 1/);
 btn(d,'Owner overview').dispatch('click');assert.equal(output(d).value,'');
 btn(d,'Work inbox').dispatch('click');scope(d).value='waiting';scope(d).dispatch('change');prepare(d).dispatch('click');
 assert.match(output(d).value,/issue-2/);assert.doesNotMatch(output(d).value,/issue-1/);
 const retained=output(d);f.nodes.end.dispatch('click');assert.equal(retained.value,'');assert.equal(d.children.length,0);
 await f.signIn();btn(d,'Work inbox').dispatch('click');prepare(d).dispatch('click');assert.equal(output(d).value,'');assert.match(d.textContent,/No portable rows/);
 f.nodes.end.dispatch('click');
});
