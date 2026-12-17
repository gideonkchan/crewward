import test from 'node:test';
import assert from 'node:assert/strict';
import {mountAdminEntry} from '../site/admin-route.mjs';

class Node {
 constructor(tag){this.tag=tag;this.children=[];this.events={};this.style={};this.value='';this.hidden=false;}
 append(...c){for(const child of c){child.parent=this;this.children.push(child);}}
 prepend(child){child.parent=this;this.children.unshift(child);}
 replaceChildren(...c){this.children=[];this.append(...c);}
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
test('signed-in entry allows one work handoff and one private meeting, then purges both',async()=>{
 const {nodes,desk,signIn}=fixture(async()=>({kind:'accepted',expiresInSeconds:45}));
 assert.equal(desk.hidden,true);
 await signIn();
 assert.equal(desk.hidden,false);
 find(desk,'textContent','Bring your team').dispatch('click');
 const task=name=>find(desk,'name',name);
 task('title').value='Verify <b>release</b>';
 task('owner').value='Gideon';
 assert.equal(task('owner').autocomplete,'off');
 task('doneWhen').value='Review evidence';
 task('key').value='LAB-1';
 task('evidence').value='https://Example.TEST/private-proof';
 task('title').focused=false;
 find(desk,'tag','select').value='blocked';
 task('title').parent.parent.dispatch('submit');
 assert.equal(find(desk,'textContent','Verify <b>release</b>').focused,true);
 assert.equal(find(desk,'tag','select').value,'all');
 assert.equal(task('title').focused,false);
 assert.equal(task('title').value,'');
 const evidence=find(desk,'textContent','Open unverified evidence at example.test');
 assert.equal(evidence.href,'https://example.test/private-proof');
 assert.equal(evidence.rel,'noopener noreferrer');
 assert.equal(evidence.referrerPolicy,'no-referrer');
 find(desk,'textContent','Add another task').dispatch('click');
 assert.equal(task('title').focused,true);
 task('next').value='Reviewer';
 find(desk,'textContent','Propose handoff').parent.children.find(n=>n.tag==='button').dispatch('click');
 assert.ok(find(desk,'textContent','Open · Owner: Gideon'));
 task('recipient').value='Reviewer';
 find(desk,'textContent','Record acceptance').dispatch('click');
 assert.ok(find(desk,'textContent','Open · Owner: Reviewer'));
 assert.equal(find(desk,'textContent','Verify <b>release</b>').focused,true);
 find(desk,'textContent','Agents’ Meeting').dispatch('click');
 const meetingForm=task('summary').parent.parent.parent;
 find(meetingForm,'name','title').value='Founder meeting';
 task('summary').value='Next release goes to QA.';
 task('transcript').value='This stays private.';
 meetingForm.dispatch('submit');
 assert.ok(find(desk,'textContent','Next release goes to QA.'));
 nodes.end.dispatch('click');
 assert.equal(desk.hidden,true);
 assert.equal(desk.children.length,0);
 await signIn();
 assert.equal(find(desk,'textContent','Next release goes to QA.'),undefined);
 assert.equal(find(desk,'textContent','Verify <b>release</b>'),undefined);
 nodes.end.dispatch('click');
});
test('failed authentication and navigation during delayed sign-in leave the desk empty',async()=>{
 const rejected=fixture(async()=>({kind:'rejected'}));
 await rejected.signIn();
 assert.equal(rejected.desk.hidden,true);
 let resolve;
 const delayed=fixture(()=>new Promise(r=>{resolve=r;}));
 const outstanding=delayed.signIn();
 delayed.doc.defaultView.dispatch('pagehide');
 resolve({kind:'accepted',expiresInSeconds:45});
 await outstanding;
 assert.equal(delayed.desk.hidden,true);
 assert.equal(delayed.desk.children.length,0);
});
