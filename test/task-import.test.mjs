import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorkInbox} from '../site/work-inbox.mjs';
import {parseTaskImport,mountTaskImport,maxImportChars,maxImportLines} from '../site/task-import.mjs';
import {mountAdminEntry} from '../site/admin-route.mjs';
import {encodeTaskBackup} from '../site/task-backup.mjs';

const header='Task ID\tTask\tOwner\tDone when\tDue date\tStatus\tNext action';
const row=(i,over={})=>Object.values({key:'issue-'+i,title:'Task '+i,owner:'Owner '+i,doneWhen:'Proof '+i,dueDate:'2028-02-29',status:'open',nextAction:'Verify '+i,...over}).join('\t');
const batch=n=>Array.from({length:n},(_,i)=>row(i+1)).join('\n');
const plans=(text)=>parseTaskImport(text).plans;
test('parse seven columns, optional exact header, CRLF, Chinese, blank optional fields and complete 200-row bound',()=>{
 const r=parseTaskImport(header+'\r\n'+row(1,{title:'確認報告',owner:'編輯',dueDate:'',nextAction:''})+'\n'+row(2,{status:'waiting'}));
 assert.equal(r.ok,true);assert.equal(r.plans.length,2);assert.deepEqual(r.sourceLines,[2,3]);assert.equal(r.plans[0].title,'確認報告');
 assert.equal(r.plans[1].status,'blocked');assert.equal(r.plans[0].dueDate,'');
 assert.equal(parseTaskImport(header+'\n'+batch(200)).plans.length,200);
 assert.equal(parseTaskImport(header+'\n'+batch(200)+'\n').plans.length,200);
 assert.equal(parseTaskImport(batch(201)).code,'lines');
 assert.equal(parseTaskImport('\n'.repeat(maxImportLines)+row(1)).code,'lines');
 assert.equal(parseTaskImport(' '.repeat(maxImportChars)+row(1)).code,'size');
 assert.equal(parseTaskImport(header).code,'empty');
 for(const bad of ['done','active','Ready','Waiting',' open\u202e'])assert.equal(parseTaskImport(row(1,{status:bad})).issues[0].code,'row');
 assert.equal(parseTaskImport(row(1,{title:'bad\u0000'})).issues[0].code,'row');
 assert.equal(parseTaskImport(row(1)+'\textra').issues[0].code,'columns');
 assert.doesNotMatch(JSON.stringify(parseTaskImport('PRIVATE\tbad')),/PRIVATE/);
});
test('domain import stages atomically, no real status, evidence, acceptance, activity or overwrite',()=>{
 const inbox=createWorkInbox();const existing=inbox.add({key:'existing',title:'Independent',owner:'Someone',doneWhen:'Proof'}).task;
 const before=inbox.importSnapshot(), data=plans(row(1)+'\n'+row(2,{status:'waiting'}));
 const p=inbox.previewImport(data);assert.equal(p.ready,true);assert.equal(inbox.list().length,1);
 assert.deepEqual(p.rows.map(r=>r.status),['open','blocked']);
 const result=inbox.importPlans(data,before);assert.deepEqual(result,{ok:true,count:2});
 assert.deepEqual(inbox.list()[0],existing);
 for(const task of inbox.list().slice(1)){assert.deepEqual(task.history,[]);assert.equal(task.evidenceUrl,'');assert.equal(task.handoff,null);assert.deepEqual(task.outcomeReceipts,[]);}
 assert.equal(inbox.importPlans(data,before).code,'stale-import');
 assert.equal(inbox.previewImport(data).ready,false);
 assert.equal(inbox.importPlans(data,inbox.importSnapshot()).code,'invalid-import');
 assert.equal(inbox.list().length,3);
 assert.doesNotMatch(encodeTaskBackup(inbox.list()),/issue-1|outcomeReceipts/);
 const next=inbox.add({title:'Next',owner:'Each',doneWhen:'Done'}).task;assert.equal(next.id,'task-4');
 inbox.dispose();assert.equal(inbox.importPlans(data,inbox.importSnapshot()).code,'disposed');assert.deepEqual(inbox.list(),[]);
});
test('duplicates, malformed dates, missing unblock step, status and cap fail whole batch; restored plans duplicate guard',()=>{
 const inbox=createWorkInbox();const one=inbox.add({key:'issue-1',title:'Task 1',owner:'Owner 1',doneWhen:'Old'}).task;
 inbox.updateStatus(one.id,one.version,'done');const before=inbox.list();
 const cases=[
  [row(2),row(3,{key:'ISSUE-1'})], [row(2),row(3,{title:'Ｔａｓｋ 1',owner:'OWNER 1'})],
  [row(2),row(3,{key:'ISSUE-2'})],[row(2),row(3,{dueDate:'2027-02-29'})],
  [row(2),row(3,{status:'waiting',nextAction:''})],[row(2),row(3,{key:'https://example.invalid'})],
  [row(2),row(3,{title:''})]
 ];
 for(const lines of cases){const p=plans(lines.join('\n'));assert.equal(inbox.previewImport(p).ready,false,lines.join('\n'));assert.equal(inbox.importPlans(p,inbox.importSnapshot()).ok,false);assert.deepEqual(inbox.list(),before);}
 assert.equal(inbox.previewImport(plans(batch(200))).overflow,1);
 const empty=createWorkInbox(),p=plans(batch(200));assert.equal(empty.importPlans(p,empty.importSnapshot()).count,200);
 assert.equal(empty.previewImport(plans(row(201))).overflow,1);
 assert.equal(empty.importPlans(plans(row(201)),empty.importSnapshot()).ok,false);
 assert.equal(empty.list().length,200);
 const restored=createWorkInbox();assert.equal(restored.restorePlans([{title:'Task 7',owner:'Owner 7',doneWhen:'Old',dueDate:'',nextAction:'',status:'open'}]).ok,true);
 assert.equal(restored.previewImport(plans(row(7))).ready,false);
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
test('review-only UI rejects malformed rows, stale source and stale inbox; scrub previous review on edits and disposal',()=>{
 const inbox=createWorkInbox(),root=new Node('main'),doc={createElement:t=>new Node(t)};let commits=0;
 const v=mountTaskImport(root,doc,inbox,()=>commits++);
 v.open({focusInput:false});assert.equal(find(root,'className','cw-task-import').open,true);assert.equal(input(root).focused,undefined);
 v.open();assert.equal(input(root).focused,true);
 assert.equal(input(root).maxLength,undefined);
 paste(root,row(1)+'\nPRIVATE\twrong');review(root);assert.equal(confirm(root).disabled,true);assert.doesNotMatch(root.textContent,/PRIVATE/);confirm(root).dispatch('click');assert.equal(commits,0);
 paste(root,row(1));review(root);assert.equal(inbox.list().length,0);assert.equal(confirm(root).disabled,false);
 const old=find(root,'textContent','Row 1: Task 1').firstChild;paste(root,row(2));assert.equal(old.data,'');assert.equal(confirm(root).disabled,true);
 review(root);input(root).value=row(3);confirm(root).dispatch('click');assert.equal(commits,0);
 paste(root,row(2));review(root);inbox.add({title:'Other task',owner:'Person',doneWhen:'Proof'});confirm(root).dispatch('click');assert.equal(commits,0);
 paste(root,row(2)+'\n'+row(3,{status:'waiting'}));review(root);const retained=find(root,'textContent','Row 2: Task 3').firstChild;
 confirm(root).dispatch('click');assert.equal(retained.data,'');assert.equal(commits,1);assert.equal(input(root).value,'');assert.equal(inbox.list().length,3);
 paste(root,row(4));review(root);const last=find(root,'textContent','Row 1: Task 4').firstChild;const stale=confirm(root).handlers.get('click')[0];v.dispose();stale();
 assert.equal(last.data,'');assert.equal(input(root).value,'');assert.equal(commits,1);
});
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
test('actual signed-in desk imports existing plans only after confirmation, never marks active, and clears on logout',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});
 const f=fixture(async()=>({kind:'accepted',expiresInSeconds:45}));await f.signIn();const d=f.desk;
 btn(d,'Import task list').dispatch('click');
 assert.equal(input(d).focused,true);
 paste(d,header+'\n'+row(1)+'\n'+row(2,{status:'waiting'}));review(d);
 assert.equal(walk(d).filter(n=>n.className==='cw-desk-card').length,0);
 confirm(d).dispatch('click');assert.equal(walk(d).filter(n=>n.className==='cw-desk-card').length,2);
 assert.match(d.textContent,/2 unfinished · 0 awaiting handoff/);assert.match(d.textContent,/Task ID: issue-1/);
 btn(d,'Overview').dispatch('click');assert.match(d.textContent,/Waiting/);
 btn(d,'Work inbox').dispatch('click');paste(d,row(3));review(d);assert.equal(confirm(d).disabled,false);
 const retained=find(d,'textContent','Row 1: Task 3').firstChild;const retainedInput=input(d);f.nodes.end.dispatch('click');
 assert.equal(retained.data,'');assert.equal(retainedInput.value,'');assert.equal(d.children.length,0);
 await f.signIn();btn(d,'Work inbox').dispatch('click');assert.equal(walk(d).filter(n=>n.className==='cw-desk-card').length,0);assert.equal(input(d).value,'');
 f.nodes.end.dispatch('click');
});
