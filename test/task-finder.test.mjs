import test from 'node:test';
import assert from 'node:assert/strict';
import {taskSearchTerms,matchesTaskFinder,mountTaskFinder} from '../site/task-finder.mjs';
import {mountAdminEntry} from '../site/admin-route.mjs';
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

const t=(over={})=>({title:'Verify photo exports',key:'issue-12',owner:'Editor',status:'open',dueDate:'2026-12-24',nextAction:'PRIVATE_NEXT',doneWhen:'PRIVATE_DONE',evidenceUrl:'https://example.invalid/private',...over});
test('query matches normalized ID, title and current owner only; due windows are independent and exclude completed work',()=>{
 const today='2026-12-24', m=(q,w,task=t())=>matchesTaskFinder(task,taskSearchTerms(q),w,today);
 assert.equal(m('ＩＳＳＵＥ-12   editor photo','today'),true);
 assert.equal(m('issue-12 owner','any'),false);
 assert.equal(m('PRIVATE_NEXT','any'),false);assert.equal(m('PRIVATE_DONE','any'),false);assert.equal(m('example.invalid','any'),false);
 assert.equal(m('編輯','any',t({owner:'編輯'})),true);
 assert.equal(m('','overdue',t({dueDate:'2026-12-23',status:'blocked'})),true);
 assert.equal(m('','future',t({dueDate:'2026-12-25'})),true);
 assert.equal(m('','undated',t({dueDate:''})),true);
 assert.equal(m('','today',t({status:'done'})),false);assert.equal(m('','any',t({status:'done'})),true);
 assert.equal(m('','overdue',t({dueDate:''})),false);
 assert.equal(taskSearchTerms('bad\u202e'),null);assert.equal(taskSearchTerms('x'.repeat(161)),null);
});
test('filter changes remain unapplied until explicit submit; invalid criteria preserve old results, reset and dispose scrub query',()=>{
 const r=new Node('main'),doc={createElement:t=>new Node(t)},applied=[];
 const v=mountTaskFinder(r,doc,b=>applied.push(b));
 const q=find(r,'name','task-finder-query'),due=find(r,'name','task-finder-due');
 q.value='editor';q.dispatch('input');assert.equal(v.matches(t({owner:'Other'}),'2026-12-24'),true);assert.deepEqual(applied,[]);
 q.parent.parent.dispatch('submit');assert.deepEqual(applied,[false]);assert.equal(v.matches(t({owner:'Other'}),'2026-12-24'),false);
 q.value='x'.repeat(161);q.parent.parent.dispatch('submit');assert.equal(v.matches(t(),'2026-12-24'),true);assert.deepEqual(applied,[false]);
 q.value='';due.value='overdue';q.parent.parent.dispatch('submit');assert.equal(v.matches(t(),'2026-12-24'),false);
 btn(r,'Reset all task filters').dispatch('click');assert.equal(q.value,'');assert.equal(due.value,'any');assert.equal(v.matches(t(),'2026-12-24'),true);
 q.value='private';q.parent.parent.dispatch('submit');v.dispose();assert.equal(q.value,'');assert.equal(due.value,'any');assert.equal(q.disabled,true);
});
test('actual signed-in work list combines search, due window and state; overview links reset filters and show target',async tctx=>{
 tctx.mock.timers.enable({apis:['Date','setTimeout'],now:Date.parse('2026-12-24T18:00:00Z')});
 const f=fixture(async()=>({kind:'accepted',expiresInSeconds:45}));await f.signIn();const d=f.desk;
 btn(d,'Import task list').dispatch('click');
 input(d).value=['issue-1\tAlpha task\tEditor\tProof\t2026-12-23\twaiting\tGet approval','issue-2\tBeta task\tBuilder\tProof\t2026-12-24\topen\tCheck','issue-3\tGamma task\tEditor\tProof\t\topen\t'].join('\n');
 review(d);confirm(d).dispatch('click');
 const cards=()=>walk(d).filter(n=>n.className==='cw-desk-card');
 const q=find(d,'name','task-finder-query'),due=find(d,'name','task-finder-due');
 const apply=()=>q.parent.parent.dispatch('submit');
 assert.equal(cards().length,3);q.value='editor';q.dispatch('input');assert.equal(cards().length,3);apply();assert.equal(cards().length,2);
 due.value='overdue';apply();assert.equal(cards().length,1);assert.match(cards()[0].textContent,/Alpha task/);
 const status=walk(d).find(n=>n.tag==='select'&&n['aria-describedby']==='cw-desk-completion-evidence-count');
 status.value='open';status.dispatch('change');assert.equal(cards().length,0);assert.match(d.textContent,/No tasks match the current filters/);
 btn(d,'Owner overview').dispatch('click');btn(d,'Open task: Beta task').dispatch('click');assert.equal(cards().length,3);assert.equal(q.value,'');assert.equal(due.value,'any');assert.equal(status.value,'all');
 assert.equal(find(d,'textContent','Beta task').focused,true);
 q.value='secret query';apply();f.nodes.end.dispatch('click');assert.equal(q.value,'');assert.equal(d.children.length,0);
});
