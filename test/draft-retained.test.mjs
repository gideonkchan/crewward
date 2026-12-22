import test from 'node:test';
import assert from 'node:assert/strict';
import {mountAdminEntry} from '../site/admin-route.mjs';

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
const draft='Non-sensitive unsent draft only <fixture>';
function prepare(desk){
 const click=text=>find(desk,'textContent',text)?.dispatch('click');
 const field=name=>find(desk,'name',name);
 click('Start from scratch');
 field('title').value='Synthetic work';field('owner').value='Fixture owner';field('doneWhen').value='Check evidence';
 field('title').parent.parent.dispatch('submit');
 const q=field('manager-question'), message=field('manager-draft');q.value=draft;q.dispatch('input');q.parent.parent.dispatch('submit');
 assert.ok(message.value.includes(draft));
 return {q,message,field};
}
for(const way of ['signout','admin expiry','pagehide'])test('real desk disposes retained manager-question/prepared DOM refs after '+way,async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:5_000});
 const {nodes,desk,doc,signIn}=fixture(async()=>({kind:'accepted',expiresInSeconds:45}));
 await signIn();
 const {q,message,field}=prepare(desk);
 const refs=[[q,message]];
 const filter=find(desk,'tag','select');
 filter.value='blocked';filter.dispatch('change');
 filter.value='all';filter.dispatch('change');
 const succeeding=[field('manager-question'),field('manager-draft')];refs.push(succeeding);
 assert.notEqual(succeeding[0],q);
 assert.equal(succeeding[0].value,draft);assert.ok(succeeding[1].value.includes(draft));
 if(way==='signout')nodes.end.dispatch('click');
 if(way==='admin expiry')t.mock.timers.tick(45_000);
 if(way==='pagehide')doc.defaultView.dispatch('pagehide');
 assert.ok(desk.hidden);
 for(const [retainedDraft,retainedPrepared] of refs){
   assert.equal(retainedDraft.value,'');assert.equal(retainedPrepared.value,'');
   retainedDraft.parent.parent.dispatch('submit');
   assert.equal(retainedPrepared.value,'');
 }
 await signIn();assert.equal(field('manager-question'),undefined);nodes.end.dispatch('click');
});
