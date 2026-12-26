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
const values={title:'Synthetic meeting title',summary:'Synthetic executive summary',
  decisions:'Synthetic decision',recap:'Synthetic detailed recap',transcript:'Synthetic transcript'};
function record(desk,changed={}){
 const f=find(desk,'name','summary').parent.parent.parent;
 for(const [key,value] of Object.entries({...values,...changed})) find(f,'name',key).value=value;
 f.dispatch('submit');
 return walk(desk).find(n=>n.tag==='article'&&find(n,'textContent',changed.title??values.title));
}
function retained(container,words){
 const elements=words.map(value=>find(container,'textContent',value));
 assert.ok(elements.every(Boolean));
 return {elements,texts:elements.map(x=>x.childNodes[0])};
}
function blank({elements,texts}){
 assert.ok(elements.every(x=>x.textContent===''));
 assert.ok(texts.every(x=>x.data===''));
}
for(const mode of ['signout','expiry','pagehide']) test('retained meeting/overview element and text refs are blank after '+mode,async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});
 const {nodes,desk,doc,signIn}=fixture(async()=>({kind:'accepted',expiresInSeconds:45}));
 await signIn();
 const nav=find(desk,'aria-label','Workspace sections');
 find(nav,'textContent','Agents’ Meeting').dispatch('click');
 const first=record(desk);
 const recordRefs=retained(first,Object.values(values));
 const latest=find(desk,'textContent','Latest recorded meeting').parent;
 const overviewRefs=retained(latest,[values.title,values.summary]);
 const transcript=recordRefs.elements.at(-1).parent;
 transcript.open=true;
 find(nav,'textContent','Owner overview').dispatch('click');
 assert.equal(recordRefs.texts.at(-1).data,values.transcript);
 assert.equal(overviewRefs.texts.at(-1).data,values.summary);
 const draft=find(desk,'name','transcript');draft.value='unsaved synthetic transcribed draft';
 if(mode==='signout') nodes.end.dispatch('click');
 if(mode==='expiry') t.mock.timers.tick(45000);
 if(mode==='pagehide') doc.defaultView.dispatch('pagehide');
 assert.equal(desk.hidden,true);
 assert.equal(desk.children.length,0);
 blank(recordRefs);blank(overviewRefs);
 assert.equal(draft.value,'');
 await signIn();
 assert.equal(find(desk,'textContent',values.title),undefined);
 nodes.end.dispatch('click');
});
test('overview replacement blanks the old copied title and summary before detach, not the original meeting',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});
 const {nodes,desk,signIn}=fixture(async()=>({kind:'accepted',expiresInSeconds:45}));
 await signIn();
 const first=record(desk);
 const a=retained(first,Object.values(values));
 const latest=find(desk,'textContent','Latest recorded meeting').parent;
 const old=retained(latest,[values.title,values.summary]);
 record(desk,{title:'Second meeting title',summary:'Second summary'});
 blank(old);
 assert.equal(a.texts[0].data,values.title);
 assert.equal(a.texts.at(-1).data,values.transcript);
 nodes.end.dispatch('click');
 blank(a);
});
