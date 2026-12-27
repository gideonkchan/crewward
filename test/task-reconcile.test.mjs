import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorkInbox} from '../site/work-inbox.mjs';
import {parseTaskImport} from '../site/task-import.mjs';
import {mountTaskReconcile} from '../site/task-reconcile.mjs';
import {mountAdminEntry} from '../site/admin-route.mjs';

const row=(i,over={})=>Object.values({key:'issue-'+i,title:'Task '+i,owner:'Owner '+i,doneWhen:'Proof '+i,dueDate:'2028-02-29',status:'open',nextAction:'Verify '+i,...over}).join('\t');
const plans=text=>parseTaskImport(text).plans;
const newInbox=(n=2)=>{
 const inbox=createWorkInbox();const imported=plans(Array.from({length:n},(_,i)=>row(i+1)).join('\n'));
 assert.equal(inbox.importPlans(imported,inbox.importSnapshot()).ok,true);return inbox;
};
test('updates exact matched plans in one atomic operation; only changed rows bump version and no other fields change',()=>{
 const inbox=newInbox(3);
 const two=inbox.list()[1];
 const revised=inbox.revise(two.id,two.version,{doneWhen:two.doneWhen,nextAction:two.nextAction,dueDate:two.dueDate,evidenceUrl:'https://example.invalid/proof'}).task;
 const proposed=inbox.propose(revised.id,revised.version,{to:'Backup',note:'Private handoff'}).task;
 const receipt=inbox.recordOutcome(proposed.id,proposed.version,{kind:'review',url:'https://example.invalid/review',note:'Keep receipt'}).task;
 assert.equal(inbox.returnHandoff(receipt.id,receipt.version,{by:'Backup'}).ok,true);
 const before=inbox.list(), snapshot=inbox.importSnapshot();
 const updates=plans([row(1),row(2,{dueDate:'',status:'waiting',nextAction:'Await review'}),row(3,{dueDate:'2027-12-31',nextAction:''})].join('\n'));
 const preview=inbox.previewReconciliation(updates);
 assert.equal(preview.ready,true);assert.deepEqual(preview.rows.map(r=>r.changed),[false,true,true]);
 assert.deepEqual(preview.rows[1].before,{dueDate:'2028-02-29',status:'open',nextAction:'Verify 2'});
 assert.deepEqual(preview.rows[1].after,{dueDate:'',status:'blocked',nextAction:'Await review'});
 assert.doesNotMatch(JSON.stringify(preview),/example.invalid|Keep receipt|Private handoff/);
 assert.deepEqual(inbox.list(),before);
 const result=inbox.reconcilePlans(updates,snapshot);
 assert.deepEqual(result,{ok:true,count:2,ids:[before[1].id,before[2].id]});
 const after=inbox.list();assert.deepEqual(after[0],before[0]);
 assert.deepEqual(after[1],{...before[1],dueDate:'',status:'blocked',nextAction:'Await review',version:before[1].version+1});
 assert.deepEqual(after[2],{...before[2],dueDate:'2027-12-31',nextAction:'',version:before[2].version+1});
 assert.equal(inbox.reconcilePlans(updates,snapshot).code,'stale-reconciliation');
 assert.equal(inbox.previewReconciliation(updates).ready,false); // all unchanged
 assert.equal(inbox.reconcilePlans(updates,inbox.importSnapshot()).code,'invalid-reconciliation');
 assert.deepEqual(inbox.list(),after);
});
test('unknown, wrong case, ambiguous, duplicate, identity mismatch, done, pending handoff and invalid fields reject whole batch',()=>{
 const inbox=newInbox(5);
 let task=inbox.list()[1];inbox.updateStatus(task.id,task.version,'done');
 task=inbox.list()[2];inbox.propose(task.id,task.version,{to:'Backup'});
 const existing=inbox.list()[3];
 inbox.add({key:existing.key,title:'Another task',owner:'Another owner',doneWhen:'Other proof'});
 const before=inbox.list(),snapshot=inbox.importSnapshot(),good=row(1,{nextAction:'Changed'});
 const cases=[
   [row(6),'reconciliation-not-found'],[row(5,{key:'ISSUE-5'}),'reconciliation-not-found'],
   [row(4),'reconciliation-ambiguous'],[row(1),'duplicate-reconciliation-row'],
   [row(5,{title:'Task one'}),'reconciliation-identity-mismatch'],[row(5,{owner:'Different'}),'reconciliation-identity-mismatch'],
   [row(5,{doneWhen:'New proof'}),'reconciliation-identity-mismatch'],[row(2),'task-done'],[row(3),'handoff-pending'],
   [row(5,{dueDate:'2027-02-29'}),'invalid-due-date'],[row(5,{nextAction:'x'.repeat(301)}),'invalid-next-action'],
   [row(5,{status:'waiting',nextAction:''}),'waiting-needs-action']
 ];
 for(const [line,code] of cases){
   const data=plans(good+'\n'+line),p=inbox.previewReconciliation(data);
   assert.equal(p.ready,false,code);assert.equal(p.issues[0].code,code);
   assert.equal(inbox.reconcilePlans(data,snapshot).ok,false);assert.deepEqual(inbox.list(),before,code);
 }
 for(const over of [{status:'done'},{status:'active'},{dueDate:undefined},{nextAction:undefined}]){
   const data=[...plans(good),{...plans(row(5))[0],...over}];
   assert.equal(inbox.previewReconciliation(data).ready,false);
   assert.equal(inbox.reconcilePlans(data,snapshot).ok,false);
 }
 assert.equal(inbox.previewReconciliation([]).ok,false);
 assert.equal(inbox.previewReconciliation(Array(201).fill(plans(good)[0])).ok,false);
 assert.deepEqual(inbox.list(),before);
 inbox.dispose();assert.equal(inbox.reconcilePlans(plans(good),snapshot).code,'disposed');
});
test('full 200-row update at capacity succeeds without allocating IDs; a post-preview change rejects all writes',()=>{
 const inbox=newInbox(200),data=plans(Array.from({length:200},(_,i)=>row(i+1,{nextAction:'New '+i})).join('\n'));
 const snapshot=inbox.importSnapshot();assert.equal(inbox.previewReconciliation(data).ready,true);
 let task=inbox.list()[199];inbox.updateStatus(task.id,task.version,'blocked');
 assert.equal(inbox.reconcilePlans(data,snapshot).code,'stale-reconciliation');
 assert.equal(inbox.list()[0].nextAction,'Verify 1');
 assert.equal(inbox.reconcilePlans(data,inbox.importSnapshot()).count,200);
 assert.equal(inbox.list().length,200);assert.equal(inbox.list()[199].id,'task-200');
 assert.equal(inbox.list()[199].nextAction,'New 199');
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
const input=r=>find(r,'name','task-reconcile-input');
const paste=(r,v)=>{input(r).value=v;input(r).dispatch('input');};
const review=r=>input(r).parent.parent.dispatch('submit');
const confirm=r=>btn(r,'Confirm task updates');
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

test('UI source and inbox edits invalidate preview; malformed/identity rows fail closed; unchanged rows remain reviewed no-ops',()=>{
 const inbox=newInbox(),root=new Node('main'),doc={createElement:t=>new Node(t)};let commits=[];
 const view=mountTaskReconcile(root,doc,inbox,ids=>commits.push(ids));
 paste(root,row(1,{nextAction:'Valid update'})+'\nPRIVATE\tbad');review(root);
 assert.equal(confirm(root).disabled,true);assert.doesNotMatch(root.textContent,/PRIVATE/);
 paste(root,row(1,{nextAction:'Updated'})+'\n'+row(2,{owner:'Changed owner'}));review(root);
 assert.equal(confirm(root).disabled,true);assert.match(root.textContent,/differs from the current record/);
 paste(root,row(1));review(root);assert.equal(confirm(root).disabled,true);assert.match(root.textContent,/No updates to apply/);
 paste(root,row(1,{nextAction:'Updated'})+'\n'+row(2));review(root);
 assert.equal(confirm(root).disabled,false);assert.equal(inbox.list()[0].nextAction,'Verify 1');
 assert.match(root.textContent,/1 to update · 1 unchanged · 0 rows to fix/);
 assert.match(root.textContent,/Before: Verify 1 After: Updated/);
 const old=find(root,'textContent',' After: Updated').firstChild;
 paste(root,row(2,{nextAction:'Other'}));assert.equal(old.data,'');assert.equal(confirm(root).disabled,true);
 review(root);input(root).value=row(1,{nextAction:'Unreviewed'});confirm(root).dispatch('click');assert.equal(commits.length,0);
 paste(root,row(2,{nextAction:'Other'}));review(root);const task=inbox.list()[0];inbox.updateStatus(task.id,task.version,'blocked');view.invalidate();
 assert.equal(confirm(root).disabled,true);
 paste(root,row(2,{nextAction:'Other'}));review(root);const retained=find(root,'textContent',' After: Other').firstChild;
 confirm(root).dispatch('click');assert.deepEqual(commits,[['task-2']]);assert.equal(retained.data,'');assert.equal(input(root).value,'');
 paste(root,row(2,{nextAction:'Sensitive test value'}));review(root);const last=find(root,'textContent',' After: Sensitive test value').firstChild;
 const stale=confirm(root).handlers.get('click')[0];view.dispose();stale();
 assert.equal(last.data,'');assert.equal(input(root).value,'');assert.equal(commits.length,1);
});
test('actual signed-in desk applies only reviewed updates, retires prior local activity for changed tasks, preserves unchanged activity and scrubs at logout',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});
 const f=fixture(async()=>({kind:'accepted',expiresInSeconds:45}));await f.signIn();const d=f.desk;
 btn(d,'Import task list').dispatch('click');
 const importInput=find(d,'name','task-import-input');importInput.value=row(1)+'\n'+row(2);importInput.dispatch('input');importInput.parent.parent.dispatch('submit');
 btn(d,'Confirm task import').dispatch('click');
 const cards=()=>walk(d).filter(n=>n.className==='cw-desk-card');
 assert.equal(cards().length,2);
 for(const card of cards()){find(card,'name','work-status').value='in-progress';btn(card,'Record status').dispatch('click');}
 // Rerender after each status write, so ensure the second task's current control was used.
 const second=cards().find(c=>c.textContent.includes('Task ID: issue-2'));
 find(second,'name','work-status').value='in-progress';btn(second,'Record status').dispatch('click');
 btn(d,'Overview').dispatch('click');assert.match(d.textContent,/In progress \(reported here, not verified\): 2/);
 btn(d,'Work inbox').dispatch('click');
 paste(d,row(1,{status:'waiting',nextAction:'Await owner'})+'\n'+row(2));review(d);
 assert.equal(confirm(d).disabled,false);assert.match(cards()[0].textContent,/In progress/);
 confirm(d).dispatch('click');assert.equal(cards().length,2);
 const one=cards().find(c=>c.textContent.includes('Task ID: issue-1'));assert.match(one.textContent,/Waiting · operator recorded/);
 assert.match(one.textContent,/Await owner/);
 const unchanged=cards().find(c=>c.textContent.includes('Task ID: issue-2'));assert.match(unchanged.textContent,/In progress · operator reported/);
 // A second open update clears the earlier waiting state, never marks activity live.
 paste(d,row(1,{status:'open',dueDate:'',nextAction:'New next step'}));review(d);confirm(d).dispatch('click');
 assert.match(cards().find(c=>c.textContent.includes('Task ID: issue-1')).textContent,/Ready · work not reported/);
 // Change due date on the in-progress task, keeping state open; its report is retired too.
 paste(d,row(2,{dueDate:'2027-02-28'}));review(d);confirm(d).dispatch('click');
 assert.match(cards().find(c=>c.textContent.includes('Task ID: issue-2')).textContent,/Ready · work not reported/);
 paste(d,row(2,{nextAction:'Private logout sentinel'}));review(d);const retained=find(d,'textContent',' After: Private logout sentinel').firstChild,raw=input(d);
 f.nodes.end.dispatch('click');assert.equal(retained.data,'');assert.equal(raw.value,'');assert.equal(d.children.length,0);
 await f.signIn();btn(d,'Work inbox').dispatch('click');assert.equal(cards().length,0);assert.equal(input(d).value,'');
 f.nodes.end.dispatch('click');
});
