import test from 'node:test';
import assert from 'node:assert/strict';
import {mountAdminEntry} from '../site/admin-route.mjs';
import {formatHandoffPacket} from '../site/handoff-packet.mjs';
import {createWorkInbox,maxOutcomeReceipts} from '../site/work-inbox.mjs';
import {encodeTaskBackup,decodeTaskBackup} from '../site/task-backup.mjs';
import {createSessionOverview} from '../site/session-overview.mjs';
import {recordedQueueCandidates} from '../site/owner-workload.mjs';

class Node {
 constructor(tag){this.tag=tag;this.children=[];this.events={};this.contentNodes=[];this.style={};this.value='';this.hidden=false;}
 get childNodes(){return [...this.children,...this.contentNodes];}
 get textContent(){return this.childNodes.map(n=>n.nodeType===3?n.data:n.textContent).join('');}
 set textContent(value){this.children=[];this.contentNodes=value?[{nodeType:3,data:value}]:[];}
 append(...c){for(const child of c){child.parent=this;this.children.push(child);}}
 prepend(child){child.parent=this;this.children.unshift(child);}
 replaceChildren(...c){this.children=[];this.contentNodes=[];this.append(...c);}
 remove(){this.parent.children=this.parent.children.filter(n=>n!==this);}
 setAttribute(k,v){this[k]=v;}
 addEventListener(k,f){this.events[k]=f;}
 removeEventListener(k){delete this.events[k];}
 focus(){this.focused=true;}
 reset(){walk(this).forEach(n=>{if(n.tag==='input'||n.tag==='textarea')n.value='';});}
 set innerHTML(_){throw new Error('Only text and nodes are allowed');}
 dispatch(k){return this.events[k]?.({preventDefault(){}});}
}
const walk=n=>[n,...n.children.flatMap(walk)];
const find=(r,key,value)=>walk(r).find(n=>n[key]===value);
function fixture(verify){
 const keys={'back':'a','form':'form','code':'input','submit':'button','end':'button','status':'p'};
 const nodes=Object.fromEntries(Object.entries(keys).map(([k,v])=>[k,new Node(v)]));
 const desk=new Node('section');desk.hidden=true;
 const host=new Node('main');host.classList=new Set();host.classList.remove=host.classList.delete;
 host.querySelector=s=>s==='[data-private-desk]'?desk:nodes[s.match(/data-admin-(\w+)/)?.[1]];
 const doc=new Node('document');doc.defaultView=new Node('window');doc.createElement=t=>new Node(t);
 doc.getElementById=()=>null;doc.querySelector=()=>host;
 doc.querySelectorAll=()=>[{getAttribute:()=> 'https://www.midasapp.ai/api/site-data/key_1234'}];
 mountAdminEntry(doc,new URL('https://fixture.midaslab.app/admin'),verify);
 return {nodes,desk,doc,signIn:()=>{nodes.code.value='synthetic';return nodes.form.dispatch('submit');}};
}

const get=(root,value)=>find(root,'textContent',value);
const press=(root,value)=>{const target=get(root,value);assert.ok(target,value);return target.dispatch('click');};
const addTask=(desk,title,evidence='')=>{
 const input=find(desk,'name','title'),form=input.parent.parent;
 input.value=title;find(form,'name','owner').value='Operator';
 find(form,'name','doneWhen').value='Synthetic criterion';find(form,'name','evidence').value=evidence;
 form.dispatch('submit');
 return card(desk,title);
};
const card=(desk,title)=>walk(desk).find(n=>n.className==='cw-desk-card'&&get(n,title));
function propose(desk,title){
 const proposal=card(desk,title);find(proposal,'name','next').value='Recipient';
 find(proposal,'name','why').value='Synthetic handoff note';
 const buttons=walk(proposal).filter(n=>n.tag==='button'&&n.textContent==='Propose handoff');
 buttons[0].dispatch('click');return card(desk,title);
}
const link='https://proof.invalid/synthetic/pull/7388';
function pending(){
 const inbox=createWorkInbox();let q=inbox.add({title:'Assignment 7356',owner:'Manager',doneWhen:'PM closes source issue'});
 q=inbox.revise(q.task.id,q.task.version,{doneWhen:'PM closes source issue',nextAction:'Check PM reconciliation'});
 q=inbox.propose(q.task.id,q.task.version,{to:'PM'});return {inbox,task:q.task};
}
test('review and merge observations never imply release, completion, PM reconciliation or acceptance',()=>{
 const {inbox,task}=pending();
 let q=inbox.recordOutcome(task.id,task.version,{kind:'review',url:link,note:'Review reported'});
 q=inbox.recordOutcome(task.id,q.task.version,{kind:'merge',url:link,note:'Merged branch reported; production unknown'});
 const after=q.task;
 for(const key of ['status','owner','evidenceUrl','history','handoff','doneWhen','nextAction'])assert.deepEqual(after[key],task[key],key);
 assert.deepEqual(after.outcomeReceipts.map(x=>x.kind),['review','merge']);
 assert.equal(inbox.updateStatus(task.id,after.version,'done').code,'handoff-pending');
 assert.equal(inbox.revise(task.id,after.version,{doneWhen:'new'}).code,'handoff-pending');
 assert.equal(inbox.recordOutcome(task.id,task.version,{kind:'release',url:link}).code,'stale-version');
 assert.equal(inbox.recordOutcome(task.id,after.version,{kind:'merge',url:link}).code,'duplicate-outcome');
 assert.doesNotMatch(formatHandoffPacket(after),/proof\.invalid|Merged branch|Review reported/);
 const backup=encodeTaskBackup(inbox.list());assert.doesNotMatch(backup,/proof\.invalid|outcomeReceipts|Merged branch/);
 const restored=createWorkInbox();assert.equal(restored.restorePlans(decodeTaskBackup(backup)).ok,true);assert.deepEqual(restored.list()[0].outcomeReceipts,[]);
 const overview=createSessionOverview();assert.doesNotMatch(JSON.stringify(overview.replace(overview.read(),{tasks:inbox.list()})),/proof\.invalid|outcomeReceipts|Merged branch/);
 const accepted=inbox.accept(task.id,after.version,{by:'PM'}).task;
 assert.equal(accepted.owner,'PM');assert.equal(accepted.status,'open');assert.deepEqual(accepted.outcomeReceipts,after.outcomeReceipts);
 assert.equal(inbox.recordOutcome(task.id,accepted.version,{kind:'release',url:link}).code,'no-pending-handoff');
 const next=inbox.propose(task.id,accepted.version,{to:'Release operator'}).task;
 const release=inbox.recordOutcome(task.id,next.version,{kind:'release',url:'https://proof.invalid/release/1'}).task;
 assert.deepEqual(release.outcomeReceipts.map(x=>x.kind),['review','merge','release']);
 const returned=inbox.returnHandoff(task.id,release.version,{by:'Release operator'}).task;
 assert.equal(returned.owner,'PM');assert.equal(returned.status,'open');assert.deepEqual(returned.outcomeReceipts,release.outcomeReceipts);
 const done=inbox.updateStatus(task.id,returned.version,'done').task;
 assert.equal(done.evidenceUrl,'');assert.deepEqual(done.outcomeReceipts,release.outcomeReceipts);
 const reopened=inbox.updateStatus(task.id,done.version,'open').task;
 assert.deepEqual(reopened.outcomeReceipts,release.outcomeReceipts);
 release.outcomeReceipts[0].note='tampered';assert.notEqual(inbox.list()[0].outcomeReceipts[0].note,'tampered');
 inbox.dispose();assert.equal(inbox.recordOutcome(task.id,reopened.version,{kind:'merge',url:link}).code,'disposed');
});
test('receipt validation and cap fail closed',()=>{
 const {inbox,task}=pending();
 for(const kind of ['','ship','Merge',undefined,{}])assert.equal(inbox.recordOutcome(task.id,task.version,{kind,url:link}).code,'invalid-outcome-kind');
 for(const url of ['','http://proof.invalid','https://proof.invalid/a?','https://proof.invalid/a#','https://proof.invalid/a?token=x','https://proof.invalid/a#secret','https://@proof.invalid','https://u:p@proof.invalid','https://proof.invalid\\@evil.invalid',' https://proof.invalid','https://proof.invalid/has space','javascript:x','https://proof.invalid/\n','https://proof.invalid/'+ 'x'.repeat(2050)])
  assert.equal(inbox.recordOutcome(task.id,task.version,{kind:'review',url}).code,'invalid-outcome-link',url);
 for(const note of ['x'.repeat(301),'bad\u0000','bad\u202e',{}])assert.equal(inbox.recordOutcome(task.id,task.version,{kind:'review',url:link,note}).code,'invalid-outcome-note');
 let q=task;
 for(let i=0;i<maxOutcomeReceipts;i++)q=inbox.recordOutcome(q.id,q.version,{kind:'review',url:'https://proof.invalid/'+i}).task;
 assert.equal(q.outcomeReceipts.length,12);assert.equal(inbox.recordOutcome(q.id,q.version,{kind:'review',url:link}).code,'outcome-limit');
});
test('five open detailed planning candidates stay five, not six and not verified ready',()=>{
 const {inbox,task}=pending();
 for(let i=0;i<5;i++){const t=inbox.add({title:'Candidate '+i,owner:'Owner',doneWhen:'Completion proof'}).task;inbox.revise(t.id,t.version,{doneWhen:'Completion proof',nextAction:'Check next'});}
 const projected=()=>recordedQueueCandidates(inbox.list()).counts;
 assert.equal(projected().candidate,5);assert.equal(projected().handoff,1);
 const latest=inbox.recordOutcome(task.id,task.version,{kind:'merge',url:link}).task;
 assert.equal(projected().candidate,5);assert.equal(projected().handoff,1);assert.equal(latest.status,'open');assert.equal(latest.owner,'Manager');
});
const panel=task=>find(task,'className','cw-outcome-receipts');
function recordReceipt(current,kind,url,note=''){
 const view=panel(current);find(view,'name','outcome-kind').value=kind;find(view,'name','outcome-url').value=url;find(view,'name','outcome-note').value=note;find(view,'tag','form').dispatch('submit');
}
test('signed-in mount records unverified merge, preserves pending and scrubs retained link, note and stale form',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});
 const {nodes,desk,signIn}=fixture(async()=>({kind:'accepted',expiresInSeconds:45}));await signIn();press(desk,'Work inbox');
 addTask(desk,'Assignment 7356');addTask(desk,'Unrelated');let current=propose(desk,'Assignment 7356');
 const first=panel(current),retainedForm=find(first,'tag','form'),retainedUrl=find(first,'name','outcome-url');
 recordReceipt(current,'merge',link+'?secret','Do not save');assert.match(first.textContent,/Enter a plain HTTPS link/);
 recordReceipt(current,'merge',link,'Synthetic merge observed; reconciliation pending');
 assert.equal(retainedUrl.value,'');assert.equal(first.textContent,'');
 retainedUrl.value='https://never.invalid';retainedForm.dispatch('submit');retainedUrl.value='';
 current=card(desk,'Assignment 7356');assert.match(current.textContent,/Handoff proposed to Recipient. Operator remains responsible/);
 assert.match(current.textContent,/Merge receipt · link unverified/);assert.doesNotMatch(current.textContent,/Release receipt · link unverified/);
 const view=panel(current),oldLink=find(view,'href',link),oldNote=find(view,'textContent','Synthetic merge observed; reconciliation pending').contentNodes[0];
 const packet=find(current,'className','cw-handoff-packet');press(packet,'Prepare packet');assert.doesNotMatch(find(packet,'name','handoff-packet').value,/proof\.invalid|reconciliation pending/);
 assert.equal(panel(card(desk,'Unrelated')),undefined);
 find(current,'name','recipient').value='Recipient';press(current,'Record acceptance');assert.equal(oldLink.href,'');assert.equal(oldNote.data,'');
 current=card(desk,'Assignment 7356');assert.match(current.textContent,/Owner: Recipient/);assert.match(current.textContent,/Merge receipt · link unverified/);assert.equal(find(panel(current),'name','outcome-url'),undefined);
 press(current,'Mark done');current=card(desk,'Assignment 7356');assert.match(current.textContent,/Completion recorded · no evidence link/);
 const donePanel=panel(current),doneLink=find(donePanel,'href',link);nodes.end.dispatch('click');assert.equal(doneLink.href,'');assert.equal(donePanel.textContent,'');assert.equal(desk.children.length,0);
});
