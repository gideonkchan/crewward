import test from 'node:test';
import assert from 'node:assert/strict';
import {mountAdminEntry} from '../site/admin-route.mjs';
import {formatHandoffPacket} from '../site/handoff-packet.mjs';
import {createWorkInbox} from '../site/work-inbox.mjs';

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
const packet=task=>find(task,'className','cw-handoff-packet');
function pending(evidence='https://safe.invalid/proof'){
 const inbox=createWorkInbox();let result=inbox.add({title:'Title',owner:'Owner',doneWhen:'Criterion',dueDate:'2028-02-29',evidenceUrl:evidence});
 result=inbox.revise(result.task.id,result.task.version,{doneWhen:'Criterion',nextAction:'Next action',dueDate:'2028-02-29',evidenceUrl:evidence});
 result=inbox.propose(result.task.id,result.task.version,{to:'Recipient',note:'Line one\nLine two'});
 return {inbox,task:result.task};
}
test('packet preserves ownership and describes the exact completion criterion, note, next step, date only and manual boundary',()=>{
 const {inbox,task}=pending();const before=inbox.list();
 const value=formatHandoffPacket(task);
 assert.match(value,/not sent or accepted/);assert.match(value,/Current owner: Owner\nProposed recipient: Recipient/);
 assert.match(value,/Done when: Criterion\nNext action \/ unblock step: Next action\nHandoff note: Line one Line two/);
 assert.match(value,/2028-02-29 \(date only; no exact UTC deadline/);
 assert.match(value,/Evidence link recorded; omitted/);assert.doesNotMatch(value,/safe\.invalid/);
 assert.match(value,/Acceptance is not completion/);assert.deepEqual(before,inbox.list());
 assert.match(formatHandoffPacket(task,{includeEvidence:true}),/^Unverified evidence link: https:\/\/safe\.invalid\/proof$/m);
 assert.equal(formatHandoffPacket({...task,handoff:null}),null);
 assert.equal(formatHandoffPacket({...task,status:'done'}),null);
 assert.equal(formatHandoffPacket({...task,owner:'Different'}),null);
 assert.match(formatHandoffPacket({...task,dueDate:'2027-02-29',status:'blocked'}),/Recorded due date: Not recorded/);
 assert.match(formatHandoffPacket({...task,status:'blocked'}),/Recorded task state: Waiting/);
});
test('selected evidence excludes query, fragment, credentials, empty credential marker, whitespace, backslash and other protocols',()=>{
 const {task}=pending();
 for(const url of ['http://unsafe.invalid','https://safe.invalid/p?token=X','https://safe.invalid/p#secret','https://user:secret@safe.invalid','https://@safe.invalid','https://safe.invalid/space here','https://safe.invalid\\other']) {
  const result=formatHandoffPacket({...task,evidenceUrl:url},{includeEvidence:true});
  assert.doesNotMatch(result,/Unverified evidence link:/);assert.match(result,/Evidence link recorded; omitted/);
 }
});
test('signed-in desk makes packet explicit, invalidates retained controls on change and clears on session end',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});
 const {nodes,desk,signIn}=fixture(async()=>({kind:'accepted',expiresInSeconds:45}));await signIn();
 press(desk,'Work inbox');
 addTask(desk,'First','https://safe.invalid/proof');addTask(desk,'Unrelated','https://separate.invalid/private');
 let current=propose(desk,'First');
 let panel=packet(current), output=find(panel,'name','handoff-packet'), evidence=find(panel,'name','handoff-packet-evidence');
 assert.equal(output.value,'');assert.equal(output.parent.hidden,true);
 press(panel,'Prepare packet');assert.match(output.value,/First/);assert.doesNotMatch(output.value,/safe\.invalid|Unrelated|separate\.invalid/);
 evidence.checked=true;evidence.dispatch('change');assert.equal(output.value,'');
 press(panel,'Prepare packet');assert.match(output.value,/Unverified evidence link: https:\/\/safe\.invalid\/proof/);
 const retained=output,oldPrepare=get(panel,'Prepare packet');
 const select=find(current,'name','work-status');select.value='waiting';press(current,'Record status');
 assert.equal(retained.value,'');oldPrepare.dispatch('click');assert.equal(retained.value,'');
 current=card(desk,'First');panel=packet(current);output=find(panel,'name','handoff-packet');
 press(panel,'Prepare packet');assert.match(output.value,/Recorded task state: Waiting/);
 find(current,'name','recipient').value='Recipient';press(current,'Record acceptance');
 assert.equal(output.value,'');assert.equal(packet(card(desk,'First')),undefined);
 assert.match(card(desk,'First').textContent,/Owner: Recipient/);
 current=propose(desk,'Unrelated');panel=packet(current);output=find(panel,'name','handoff-packet');
 press(panel,'Prepare packet');assert.match(output.value,/Unrelated/);
 const detached=get(panel,'Prepare packet');
 nodes.end.dispatch('click');assert.equal(output.value,'');detached.dispatch('click');assert.equal(output.value,'');
 assert.equal(desk.children.length,0);
});
