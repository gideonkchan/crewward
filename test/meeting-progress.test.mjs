import test from 'node:test';
import assert from 'node:assert/strict';
import {mountAdminEntry} from '../site/admin-route.mjs';
import {meetingFollowUpProgress} from '../site/meeting-progress.mjs';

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
const meeting=(desk,title,decisions='Private decision <marker>')=>{
 const form=find(desk,'name','summary').parent.parent.parent;
 for(const [key,value] of Object.entries({title,summary:'Private summary',decisions,transcript:'Private transcript'}))find(form,'name',key).value=value;
 form.dispatch('submit');
 return walk(desk).find(n=>n.tag==='article'&&get(n,title));
};
const addTask=(desk,title,{evidence='',owner='Operator'}={})=>{
 const input=find(desk,'name','title');
 const form=input.parent.parent;
 input.value=title;find(form,'name','owner').value=owner;
 find(form,'name','doneWhen').value='Private done condition';find(form,'name','evidence').value=evidence;
 form.dispatch('submit');
 return walk(desk).find(n=>n.className==='cw-desk-card'&&get(n,title));
};
const card=(desk,title)=>walk(desk).find(n=>n.className==='cw-desk-card'&&get(n,title));
const progress=article=>find(article,'className','cw-meeting-progress');
const count=(n,expected)=>assert.ok(get(n,expected),expected);

test('projection counts disjoint recorded states and handoffs independently; never copies URLs or other details',()=>{
 const heading={isConnected:true};
 const sources=new Map([
  ['task-1',{number:1,heading}],['task-2',{number:1,heading}],['task-3',{number:1,heading}],
  ['task-4',{number:1,heading}],['task-5',{number:2,heading}],['task-6',{number:1,heading:{isConnected:false}}]
 ]);
 const tasks=[
  {id:'task-1',title:'Open',status:'open',handoff:{to:'Private recipient'},owner:'Private owner'},
  {id:'task-2',title:'Waiting',status:'blocked'},
  {id:'task-3',title:'Done no link',status:'done',evidenceUrl:''},
  {id:'task-4',title:'Done link',status:'done',evidenceUrl:'https://secret.example/path'},
  {id:'task-5',title:'Other meeting',status:'open'},
  {id:'task-6',title:'Detached meeting source',status:'open'},
  {id:'task-7',title:'Unrelated',status:'open'}
 ];
 const result=meetingFollowUpProgress(tasks,sources,1);
 assert.deepEqual(result.counts,{open:1,waiting:1,doneNoLink:1,doneWithLink:1,pendingHandoffs:1});
 assert.deepEqual(result.rows.map(r=>r.label),['Open','Waiting','Done · no evidence link','Done · link unverified']);
 assert.doesNotMatch(JSON.stringify(result),/Private owner|Private recipient|secret\.example|Other meeting|Detached meeting|Unrelated/);
 assert.equal(meetingFollowUpProgress(tasks,sources,2).counts.open,1);
 assert.deepEqual(meetingFollowUpProgress(tasks,sources,9).rows,[]);
});

test('signed-in flow links only manual follow-ups, updates counts and opens the correct current task',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});
 const {nodes,desk,signIn}=fixture(async()=>({kind:'accepted',expiresInSeconds:45}));
 await signIn();
 t.after(()=>nodes.end.dispatch('click'));
 press(desk,'Agents’ Meeting');
 const first=meeting(desk,'First meeting');
 const firstProgress=progress(first);
 assert.ok(firstProgress);count(firstProgress,'No follow-up tasks linked to this meeting yet.');
 const hidden=meeting(desk,'No decisions','');
 assert.equal(progress(hidden),undefined);
 const second=meeting(desk,'Second meeting');
 const secondProgress=progress(second);
 press(first,'Prepare follow-up task');
 addTask(desk,'First action');
 // Merely preparing a second linked task does not count until explicit submission.
 press(desk,'Agents’ Meeting');press(first,'Prepare follow-up task');
 count(firstProgress,'1 linked · 1 open · 0 waiting · 0 done (no link) · 0 done (link unverified) · 0 pending handoffs');
 addTask(desk,'Second action',{evidence:'https://proof.example/no-fetch'});
 press(desk,'Agents’ Meeting');press(second,'Prepare follow-up task');
 addTask(desk,'Other meeting action');
 // Explicit removal of a meeting link must exclude the next task.
 press(desk,'Agents’ Meeting');press(first,'Prepare follow-up task');press(desk,'Remove meeting link');
 addTask(desk,'Unrelated action');
 count(firstProgress,'2 linked · 2 open · 0 waiting · 0 done (no link) · 0 done (link unverified) · 0 pending handoffs');
 count(secondProgress,'1 linked · 1 open · 0 waiting · 0 done (no link) · 0 done (link unverified) · 0 pending handoffs');
 assert.equal(get(firstProgress,'Open linked task #3'),undefined);
 assert.equal(get(firstProgress,'Open linked task #4'),undefined);
 // Changing status replaces and scrubs old rows; even retained button references are inert.
 const old=get(firstProgress,'Open linked task #1');const oldText=get(firstProgress,'First action').childNodes[0];
 assert.match(old['aria-describedby'],/cw-linked-title-1-task-1 cw-linked-status-1-task-1/);
 const firstCard=card(desk,'First action');find(firstCard,'name','work-status').value='waiting';press(firstCard,'Record status');
 assert.equal(old.textContent,'');assert.equal(oldText.data,'');assert.equal(old.disabled,true);
 count(firstProgress,'2 linked · 1 open · 1 waiting · 0 done (no link) · 0 done (link unverified) · 0 pending handoffs');
 const openFirst=find(card(desk,'First action'),'name','next');openFirst.value='Reviewer';
 walk(card(desk,'First action')).find(n=>n.tag==='button'&&n.textContent==='Propose handoff').dispatch('click');
 count(firstProgress,'2 linked · 1 open · 1 waiting · 0 done (no link) · 0 done (link unverified) · 1 pending handoffs');
 const accept=card(desk,'First action');find(accept,'name','recipient').value='Reviewer';press(accept,'Record acceptance');
 count(firstProgress,'2 linked · 1 open · 1 waiting · 0 done (no link) · 0 done (link unverified) · 0 pending handoffs');
 press(card(desk,'First action'),'Mark done');
 press(card(desk,'Second action'),'Mark done');
 count(firstProgress,'2 linked · 0 open · 0 waiting · 1 done (no link) · 1 done (link unverified) · 0 pending handoffs');
 assert.match(firstProgress.textContent,/Done · no evidence link \(operator recorded\)/);
 assert.match(firstProgress.textContent,/Done · link unverified \(operator recorded\)/);
 assert.doesNotMatch(firstProgress.textContent,/proof\.example|Private decision|Private summary|Private transcript|Private done condition|Reviewer/);
 // Navigation intentionally resets a filter, even if the requested completed task is hidden.
 const filter=walk(desk).find(n=>n.tag==='select'&&n.children.some(c=>c.value==='completion-no-evidence'));filter.value='completion-no-evidence';filter.dispatch('change');
 assert.equal(card(desk,'Second action'),undefined);
 press(desk,'Agents’ Meeting');
 old.dispatch('click');
 assert.equal(get(desk,'Agents’ Meeting')['aria-pressed'],'true');
 press(firstProgress,'Open linked task #2');
 assert.equal(filter.value,'all');assert.equal(get(desk,'Work inbox')['aria-pressed'],'true');
 assert.equal(get(card(desk,'Second action'),'Second action').focused,true);
 press(card(desk,'First action'),'Reopen work');
 count(firstProgress,'2 linked · 1 open · 0 waiting · 0 done (no link) · 1 done (link unverified) · 0 pending handoffs');
 // A link is not carried into backup files or inferred from another task.
 press(desk,'Prepare backup');
 const backup=walk(desk).find(n=>n.tag==='textarea'&&n.value?.includes('crewward-task-plans/v1'));
 assert.ok(backup);assert.doesNotMatch(backup.value,/Private decision|Private summary|Private transcript|sourceMeeting|proof\.example/);
});

for(const mode of ['signout','expiry','pagehide'])test('meeting projection and retained title/count Text nodes scrub on '+mode,async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});
 const {nodes,desk,doc,signIn}=fixture(async()=>({kind:'accepted',expiresInSeconds:45}));
 await signIn();
 const article=meeting(desk,'Private meeting');
 press(article,'Prepare follow-up task');addTask(desk,'Private linked task');
 const panel=progress(article);
 const button=get(panel,'Open linked task #1'),oldText=get(panel,'Private linked task').childNodes[0];
 const counter=get(panel,'1 linked · 1 open · 0 waiting · 0 done (no link) · 0 done (link unverified) · 0 pending handoffs');
 const countText=counter.childNodes[0];
 if(mode==='signout')nodes.end.dispatch('click');
 if(mode==='expiry')t.mock.timers.tick(45000);
 if(mode==='pagehide')doc.defaultView.dispatch('pagehide');
 assert.equal(panel.textContent,'');assert.equal(button.textContent,'');assert.equal(oldText.data,'');assert.equal(countText.data,'');
 assert.equal(button.disabled,true);button.dispatch('click');assert.equal(desk.children.length,0);
 await signIn();assert.equal(progress(desk),undefined);nodes.end.dispatch('click');
});
