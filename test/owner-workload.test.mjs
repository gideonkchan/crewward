import test from 'node:test';
import assert from 'node:assert/strict';
import {ownerWorkload,mountOwnerWorkload} from '../site/owner-workload.mjs';
import {createWorkInbox} from '../site/work-inbox.mjs';
import {mountPrivateDesk} from '../site/private-desk.mjs';
const today='2026-12-22';
function task(owner,status='open',dueDate='',handoff=null){return {owner,status,dueDate,handoff};}
test('groups exact labels and unfinished records, never moves ownership on a proposal',()=>{
 const rows=ownerWorkload([
  task('Codex','open','2026-12-21',{to:'Reviewer'}),
  task('Codex','blocked',today),
  task('Codex','done','2026-12-20'),
  task('codex','open','2026-12-23'),
  task('Reviewer'),
 ],today);
 assert.deepEqual(rows,[
  {owner:'Codex',unfinished:2,open:1,waiting:1,handoffs:1,overdue:1,dueToday:1,noDue:0},
  {owner:'Reviewer',unfinished:1,open:1,waiting:0,handoffs:0,overdue:0,dueToday:0,noDue:1},
  {owner:'codex',unfinished:1,open:1,waiting:0,handoffs:0,overdue:0,dueToday:0,noDue:0},
 ]);
 assert.deepEqual(ownerWorkload([task('Done','done')],today),[]);
});
test('real inbox acceptance moves only the operator-recorded owner; completion and reopen affect counts',()=>{
 const inbox=createWorkInbox();
 let q=inbox.add({title:'Review',owner:'Builder',doneWhen:'Proof recorded',dueDate:today});
 q=inbox.propose(q.task.id,q.task.version,{to:'Reviewer'});
 assert.equal(ownerWorkload(inbox.list(),today)[0].owner,'Builder');
 q=inbox.accept(q.task.id,q.task.version,{by:'Reviewer'});
 assert.deepEqual(ownerWorkload(inbox.list(),today)[0],{owner:'Reviewer',unfinished:1,open:1,waiting:0,handoffs:0,overdue:0,dueToday:1,noDue:0});
 q=inbox.updateStatus(q.task.id,q.task.version,'done');
 assert.deepEqual(ownerWorkload(inbox.list(),today),[]);
 q=inbox.updateStatus(q.task.id,q.task.version,'open');
 assert.equal(ownerWorkload(inbox.list(),today)[0].owner,'Reviewer');
});
class E {
 constructor(tag){this.tag=tag;this.children=[];this.events={};this.style={};this.value='';this.hidden=false;this.textContent='';}
 append(...nodes){for(const n of nodes){n.parent=this;this.children.push(n);}}
 prepend(n){n.parent=this;this.children.unshift(n);}
 replaceChildren(...nodes){this.children=[];this.append(...nodes);}
 remove(){if(this.parent)this.parent.children=this.parent.children.filter(n=>n!==this);}
 setAttribute(k,v){this[k]=v;}
 addEventListener(k,f){this.events[k]=f;}
 removeEventListener(k){delete this.events[k];}
 focus(){}
 reset(){for(const n of walk(this))if(n.tag==='input'||n.tag==='textarea')n.value='';}
 dispatch(k){return this.events[k]?.({preventDefault(){}});}
}
const walk=r=>[r,...r.children.flatMap(walk)];
const find=(r,prop,v)=>walk(r).find(n=>n[prop]===v);
const doc=()=>{const d=new E('doc');d.createElement=t=>new E(t);return d;};
test('workload is text-only, clears old rows before replacing, and fails closed on dispose',()=>{
 const section=new E('section'),view=mountOwnerWorkload(section,doc());
 view.render([task('<img src=x onerror=x>')],today);
 const name=find(section,'textContent','<img src=x onerror=x>');
 assert.equal(name.tag,'strong');
 view.render([task('New owner')],today);assert.equal(name.textContent,'');
 const old=find(section,'textContent','New owner');
 view.dispose();assert.equal(old.textContent,'');
 view.render([task('Never after end')],today);assert.equal(find(section,'textContent','Never after end'),undefined);
});
test('signed-in desk updates full owner workload independent of task filter and clears the new view on end',()=>{
 const root=new E('main'),d=doc(),close=mountPrivateDesk(root,d);
 find(root,'textContent','Bring your team').dispatch('click');
 for(let i=0;i<6;i++){
  const get=name=>find(root,'name',name);
  get('title').value='Task '+i;get('owner').value='Owner '+i;get('doneWhen').value='Proof';
  get('title').parent.parent.dispatch('submit');
 }
 // The sixth task is not in the top-five action list, but is counted in workload.
 assert.equal(find(root,'textContent','Owner 5').tag,'strong');
 const mark=find(root,'textContent','Owner 5');
 const f=find(root,'tag','select');f.value='done';f.dispatch('change');
 assert.equal(find(root,'textContent','Owner 5').tag,'strong');assert.equal(mark.textContent,'');
 const current=find(root,'textContent','Owner 5');
 close();assert.equal(current.textContent,'');assert.equal(root.children.length,0);
});

// Reproduce the independent R1 320x640/24px keyboard geometry, including the
// 3px outline at 4px offset being clipped below y=640. Pump exactly one frame.
import {keepWorkloadDisclosureFocusVisible} from '../site/owner-workload.mjs';
function focusFixture(rect={left:30,right:290,top:567.921875,bottom:639.921875},viewport=null){
 const callbacks=new Map(),gestures=new Map(),calls=[],handlers=new Map();
 let serial=0,disposed=false,visible=true,r={...rect};
 const view={innerWidth:320,innerHeight:640,visualViewport:viewport,
   requestAnimationFrame(f){callbacks.set(++serial,f);return serial;},
   cancelAnimationFrame(id){callbacks.delete(id);},
   addEventListener(k,f){gestures.set(k,f);},
   removeEventListener(k,f){if(gestures.get(k)===f)gestures.delete(k);},
   scrollBy(value){calls.push(value);r={left:r.left-value.left,right:r.right-value.left,top:r.top-value.top,bottom:r.bottom-value.top};}};
 const doc={defaultView:view};
 const summary={style:{},ownerDocument:doc,isConnected:true,matches:()=>visible,
   getBoundingClientRect:()=>r,addEventListener(k,f){handlers.set(k,f);}};
 const cancel=keepWorkloadDisclosureFocusVisible(summary,()=>disposed);
 doc.activeElement=summary;
 return {summary,doc,calls,gestures,handlers,cancel,setDisposed(){disposed=true;cancel();},setVisible(v){visible=v;},
   setRect(v){r=v;},getRect:()=>r,fire(k,event={}){handlers.get(k)?.(event);},
   flush(){for(const [id,callback] of [...callbacks]){callbacks.delete(id);callback();}},
   gesture(k){gestures.get(k)?.();},frames:()=>callbacks.size};
}
test('independent 320px/24px defect: one measured correction exposes all seven outline pixels',()=>{
 const q=focusFixture();
 assert.equal(q.summary.style.scrollMarginBlock,'8px');
 q.fire('focus');q.flush();
 assert.deepEqual(q.calls,[{left:0,top:8,behavior:'instant'}]);
 assert.ok(q.getRect().bottom+7<=640);assert.equal(q.gestures.size,0);
 // Opening at keyboard activation can change layout, so measure again after Enter.
 q.setRect({left:30,right:290,top:567.921875,bottom:639.921875});
 q.fire('keydown',{key:'Enter',repeat:false});q.flush();
 assert.equal(q.calls.length,2);assert.ok(q.getRect().bottom+7<=640);
 // Space toggles natively on keyup, not keydown; no interception.
 q.setRect({left:30,right:290,top:567.921875,bottom:639.921875});
 q.fire('keydown',{key:' '});assert.equal(q.frames(),0);
 q.fire('keyup',{key:' '});q.flush();
 assert.equal(q.calls.length,3);assert.ok(q.getRect().bottom+7<=640);
});
test('disclosure focus correction respects gestures, moving focus, pointer-only and disposal',()=>{
 for(const type of ['wheel','touchstart','pointerdown']){
  const q=focusFixture();q.fire('focus');q.gesture(type);q.flush();
  assert.equal(q.calls.length,0);assert.equal(q.gestures.size,0);
 }
 for(const why of ['blur','move','pointer','dispose','hidden','detached']){
  const q=focusFixture();
  if(why==='pointer'){q.fire('pointerdown');q.fire('focus');}
  else {q.fire('focus');
   if(why==='blur')q.fire('blur');
   if(why==='move')q.doc.activeElement={};
   if(why==='dispose')q.setDisposed();
   if(why==='hidden')q.setVisible(false);
   if(why==='detached')q.summary.isConnected=false;
  }
  q.flush();assert.equal(q.calls.length,0,why);assert.equal(q.gestures.size,0,why);
 }
});
test('visible summary needs no correction; viewport offsets and tiny heights use measured start',()=>{
 const q=focusFixture({left:30,right:290,top:100,bottom:172});q.fire('focus');q.flush();
 assert.equal(q.calls.length,0);
 const zoom=focusFixture({left:55,right:185,top:200,bottom:272},{offsetLeft:50,offsetTop:100,width:195,height:180});
 zoom.fire('focus');zoom.flush();assert.deepEqual(zoom.calls,[{left:-3,top:0,behavior:'instant'}]);
 const tiny=focusFixture({left:30,right:290,top:140,bottom:280},{offsetLeft:0,offsetTop:100,width:320,height:100});
 tiny.fire('focus');tiny.flush();assert.deepEqual(tiny.calls,[{left:0,top:32,behavior:'instant'}]);
});

import {recordedQueueCandidates} from '../site/owner-workload.mjs';
const readyCandidate=(title,owner='Owner',extra={})=>({title,owner,doneWhen:'Exact proof',nextAction:'Inspect evidence',status:'open',handoff:null,dueDate:'',...extra});
test('candidate projection is conservative, mutually exclusive and does not infer live readiness',()=>{
 const list=[
   readyCandidate('One'),readyCandidate('Two'),
   readyCandidate('Waiting','Owner',{status:'blocked',handoff:{to:'Other'}}),
   readyCandidate('Transfer','Owner',{handoff:{to:'Other'}}),
   readyCandidate('Missing','Owner',{nextAction:'  '}),
   readyCandidate('Duplicate'),readyCandidate(' Ｄuplicate ','Other'),
   readyCandidate('Completed','Historical',{status:'done'}),
   readyCandidate('Unknown','Owner',{status:'missing'}),
   readyCandidate('Different case','owner'),
 ];
 const {counts,byOwner}=recordedQueueCandidates(list);
 assert.deepEqual(counts,{candidate:3,waiting:1,handoff:1,incomplete:1,duplicate:2,unknown:1,done:1});
 assert.equal(Object.values(counts).reduce((a,b)=>a+b),list.length);
 assert.deepEqual(byOwner.get('Owner'),{candidate:2,unfinished:7,done:0});
 assert.deepEqual(byOwner.get('owner'),{candidate:1,unfinished:1,done:0});
 assert.deepEqual(byOwner.get('Historical'),{candidate:0,unfinished:0,done:1});
 assert.equal(byOwner.has('Never recorded'),false);
 assert.equal(recordedQueueCandidates([]).byOwner.size,0);
});
test('candidate target changes only planning assessment, recounts on task changes and scrubs old views',()=>{
 const section=new E('section'),view=mountOwnerWorkload(section,doc());
 const target=find(section,'name','queue-candidate-target');
 assert.equal(target.value,'5');
 view.render([readyCandidate('One','Synthetic owner'),readyCandidate('Two','Synthetic owner'),
  readyCandidate('Only done','Historical owner',{status:'done'})],today);
 assert.ok(find(section,'textContent','2 recorded candidates / target 5 · Short by 3 candidates; check actual readiness separately.'));
 const old=find(section,'textContent','Synthetic owner');
 assert.ok(find(section,'textContent','2 recorded queue candidates · verified readiness unknown'));
 assert.ok(find(section,'textContent','Completed records only · no unfinished records; actual workload unknown.'));
 target.value='2';target.dispatch('change');
 assert.ok(find(section,'textContent','2 recorded candidates / target 2 · Recorded candidate count meets target; readiness not verified.'));
 target.value='11';target.dispatch('change');assert.ok(find(section,'textContent','Choose a target from 1 to 10.'));
 target.value='2';view.render([readyCandidate('One','New owner')],today);
 assert.equal(old.textContent,'');assert.ok(find(section,'textContent','1 recorded candidate / target 2 · Short by 1 candidate; check actual readiness separately.'));
 view.render(null,today);assert.equal(target.disabled,true);assert.ok(find(section,'textContent','Candidate count unavailable.'));
 view.render([],today);assert.equal(target.disabled,false);assert.ok(find(section,'textContent','No recorded owner labels. Workload and eligibility of actual agents are unknown.'));
 const latest=find(section,'textContent','No recorded owner labels. Workload and eligibility of actual agents are unknown.');
 view.dispose();assert.equal(target.value,'');assert.equal(target.disabled,true);assert.equal(latest.textContent,'');
 target.value='1';target.dispatch('change');assert.equal(find(section,'textContent','0 recorded candidates / target 1 · Short by 1 candidate; check actual readiness separately.'),undefined);
});
