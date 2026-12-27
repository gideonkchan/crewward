import test from 'node:test';
import assert from 'node:assert/strict';
import {mountPrivateDesk} from '../site/private-desk.mjs';

import {formatClosurePlan} from '../site/closure-plan.mjs';

class Element {
 constructor(tag){this.tag=tag;this.children=[];this.events={};this.style={};this.value='';}
 append(...nodes){for(const node of nodes){node.parent=this;this.children.push(node);}}
 prepend(node){node.parent=this;this.children.unshift(node);}
 replaceChildren(...nodes){this.children=[];this.append(...nodes);}
 remove(){this.parent.children=this.parent.children.filter(node=>node!==this);}
 setAttribute(key,value){this[key]=value;}
 addEventListener(event,handler){this.events[event]=handler;}
 removeEventListener(event){delete this.events[event];}
 focus(){this.focused=true;}
 matches(selector){return selector===':focus-visible'&&this.keyboardFocused===true;}
 getBoundingClientRect(){return {height:this.height??100};}
 scrollIntoView(options){this.scrollCalls??=[];this.scrollCalls.push(options);}
 reset(){walk(this).filter(node=>node.tag==='input'||node.tag==='textarea').forEach(node=>node.value='');}
 dispatch(event){return this.events[event]?.({preventDefault(){}});}
}
const walk=node=>[node,...node.children.flatMap(walk)];
const find=(root,key,value)=>walk(root).find(node=>node[key]===value);
function fixture(t){
 const desk=new Element('main');
 const doc=new Element('document');
 doc.documentElement={clientHeight:844};
 desk.doc=doc;
 doc.createElement=tag=>Object.assign(new Element(tag),{ownerDocument:doc});
 desk.doc=doc;
 const stop=mountPrivateDesk(desk,doc);let closed=false;
 desk.signOut=()=>{if(!closed){closed=true;stop();}};t.after(desk.signOut);
 return desk;
}

test('a task prepares a selectable explicit UTC plan and keeps both local drafts across filters',t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:new Date(2026,11,17,12).getTime()});
 const desk=fixture(t);
 const field=name=>find(desk,'name',name);
 const click=text=>find(desk,'textContent',text).dispatch('click');
 click('Start from scratch');
 field('title').value='Verify receipt';field('owner').value='<Next owner>';
 field('doneWhen').value='Read the independent check';field('dueDate').value='2026-12-19';
 field('title').parent.parent.dispatch('submit');
 const panel=find(desk,'textContent','Prepare a UTC closure plan')?.parent;
 assert.ok(panel,'task offers a way to prepare a UTC closure plan');
 const planField=name=>find(panel,'name',name);
 assert.equal(planField('closure-date').value,'2026-12-19');
 assert.equal(planField('closure-time').value,'');
 field('manager-question').value='Keep this separate draft';
 field('manager-question').dispatch('input');
 const form=find(panel,'tag','form');
 form.dispatch('submit');
 assert.ok(find(panel,'textContent','Enter an explicit UTC date and time before preparing a plan.'));
 assert.equal(planField('closure-text').value,'');
 planField('closure-time').value='16:35';
 planField('closure-time').dispatch('input');form.dispatch('submit');
 const ready=planField('closure-text');
 assert.equal(ready.value,'Owner: <Next owner>\nPLAN: Read the independent check · 2026-12-19 16:35 UTC');
 assert.equal(ready.readOnly,true);
 assert.equal(field('manager-question').value,'Keep this separate draft');
 let selected=0;ready.select=()=>selected++;
 click('Select plan text');assert.equal(selected,1);
 assert.equal(ready.focused,true);
 const saved=ready.value;
 const filter=find(desk,'tag','select');
 filter.value='blocked';filter.dispatch('change');
 filter.value='all';filter.dispatch('change');
 assert.equal(field('closure-time').value,'16:35');
 assert.equal(field('closure-text').value,saved);
 assert.equal(ready.value,'');
 assert.equal(field('manager-question').value,'Keep this separate draft');
 field('edit-done').value='Review a replacement check';
 field('edit-done').parent.parent.dispatch('submit');
 assert.equal(field('closure-time').value,'');
 assert.equal(field('closure-text').value,'');
});

test('no exact UTC deadline must be chosen explicitly and never assumes midnight',t=>{
 const desk=fixture(t);
 const field=name=>find(desk,'name',name);
 find(desk,'textContent','Start from scratch').dispatch('click');
 field('title').value='Check reference';field('owner').value='Operator';
 field('doneWhen').value='Review the result';
 field('title').parent.parent.dispatch('submit');
 const panel=find(desk,'textContent','Prepare a UTC closure plan')?.parent;
 assert.ok(panel);
 const form=find(panel,'tag','form');
 form.dispatch('submit');
 assert.equal(field('closure-text').value,'');
 field('closure-unscheduled').checked=true;field('closure-unscheduled').dispatch('change');
 form.dispatch('submit');
 assert.equal(field('closure-text').value,'');
 assert.ok(find(panel,'textContent','UTC deadline not set. No plan text is ready to copy.'));
 assert.doesNotMatch(field('closure-text').value,/00:00/);
});

test('UTC formatting validates calendar, bounds and criterion without interpreting local time',()=>{
 const task={owner:' Review owner ',doneWhen:'Check <result>\nreadback'};
 assert.equal(formatClosurePlan(task,{date:'2028-02-29',time:'00:00'}),'Owner: Review owner\nPLAN: Check <result> readback · 2028-02-29 00:00 UTC');
 assert.equal(formatClosurePlan(task,{date:'2028-02-29',time:'23:59'}),'Owner: Review owner\nPLAN: Check <result> readback · 2028-02-29 23:59 UTC');
 for(const [date,time] of [['2027-02-29','08:00'],['2028-02-30','08:00'],['0000-01-01','08:00'],['2028-13-01','08:00'],['2028-01-01','24:00'],['2028-01-01','10:60'],['2028-01-01',''],['','08:00'],['2028-01-01','9:15'],['2028-01-01','09:15+01:00']])
   assert.equal(formatClosurePlan(task,{date,time}),null,[date,time].join(' '));
 assert.equal(formatClosurePlan({...task,doneWhen:'  '},{unscheduled:true}),null);
 assert.equal(formatClosurePlan({...task,owner:''},{unscheduled:true}),null);
 assert.equal(formatClosurePlan({...task,owner:'\u202Ewrong'},{unscheduled:true}),null);
 assert.equal(formatClosurePlan(task,{date:'2028-02-29',time:'00:00',unscheduled:true}),null);
});

test('editing UTC time and signing out clear any stale selectable receipt',t=>{
 const desk=fixture(t);
 const field=name=>find(desk,'name',name);
 find(desk,'textContent','Start from scratch').dispatch('click');
 field('title').value='Synthetic close';field('owner').value='Owner';
 field('doneWhen').value='Check fixture';
 field('title').parent.parent.dispatch('submit');
 const panel=find(desk,'textContent','Prepare a UTC closure plan').parent;
 const form=find(panel,'tag','form');
 field('closure-date').value='2026-12-27';
 field('closure-time').value='10:20';
 form.dispatch('submit');
 assert.match(field('closure-text').value,/10:20 UTC$/);
 field('closure-time').value='11:20';field('closure-time').dispatch('input');
 assert.equal(field('closure-text').value,'');
 form.dispatch('submit');const receipt=field('closure-text'), time=field('closure-time');
 assert.match(receipt.value,/11:20 UTC$/);
 desk.signOut();
 assert.equal(desk.children.length,0);
 assert.equal(receipt.value,'');
 assert.equal(time.value,'');
 form.dispatch('submit');
 assert.equal(receipt.value,'');
});

test('recorded acceptance invalidates the old owner receipt and regenerates only with the named new owner',t=>{
 const desk=fixture(t);
 const field=name=>find(desk,'name',name);
 const click=text=>find(desk,'textContent',text).dispatch('click');
 const prepare=()=>{
   field('closure-date').value='2026-12-27';field('closure-time').value='16:42';
   find(field('closure-time').parent.parent,'tag','button').parent.dispatch('submit');
 };
 click('Start from scratch');
 field('title').value='Case for reviewer';field('owner').value='Original owner';field('doneWhen').value='Check replay';
 field('title').parent.parent.dispatch('submit');
 prepare();const old=field('closure-text');
 assert.match(old.value,/^Owner: Original owner/);
 field('next').value='Next reviewer';
 find(desk,'textContent','Propose handoff').parent.children.find(n=>n.tag==='button').dispatch('click');
 field('recipient').value='Next reviewer';click('Record acceptance');
 assert.equal(old.value,'');
 assert.equal(field('closure-text').value,'');
 prepare();
 assert.equal(field('closure-text').value,'Owner: Next reviewer\nPLAN: Check replay · 2026-12-27 16:42 UTC');
 assert.doesNotMatch(field('closure-text').value,/verified|accepted/i);
});

test('a clipped UTC keyboard focus outline gets one scoped nearest reveal',t=>{
 const desk=fixture(t);
 const doc=desk.doc, frames=[];
 const gestures=new Map();
 doc.defaultView={innerHeight:844,innerWidth:390,requestAnimationFrame(fn){frames.push(fn);},
   addEventListener(event,fn){gestures.set(event,fn);},
   removeEventListener(event,fn){if(gestures.get(event)===fn)gestures.delete(event);}};

 const field=name=>find(desk,'name',name);
 find(desk,'textContent','Start from scratch').dispatch('click');
 field('title').value='Synthetic action';field('owner').value='Fixture owner';field('doneWhen').value='Check receipt';
 field('title').parent.parent.dispatch('submit');
 const summary=find(desk,'textContent','Prepare a UTC closure plan');
 const date=field('closure-date');
 assert.equal(summary.style.scrollMarginBlockStart,'var(--cw-focus-scroll-start, 8px)');assert.equal(summary.style.scrollMarginBlockEnd,'8px');assert.equal(summary.style.scrollMarginInline,'8px');
 const reveals=[];let rect={top:810,bottom:843,left:30,right:220};
 date.matches=selector=>selector===':focus-visible';
 date.getBoundingClientRect=()=>rect;
 date.scrollIntoView=options=>reveals.push(options);
 doc.activeElement=date;
 date.dispatch('focus');assert.equal(frames.length,1);
 frames.shift()();assert.deepEqual(reveals,[{block:'nearest',inline:'nearest',behavior:'instant'}]);assert.equal(doc.activeElement,date);
 rect={...rect,top:720,bottom:760};date.dispatch('focus');frames.shift()();
 assert.equal(reveals.length,1);
 rect={...rect,bottom:843};date.dispatch('focus');doc.activeElement=summary;frames.shift()();
 assert.equal(reveals.length,1);
 doc.activeElement=date;date.dispatch('pointerdown');date.dispatch('focus');
 assert.equal(frames.length,0);
 for(const event of ['wheel','touchstart','pointerdown']){
   date.dispatch('focus');gestures.get(event)();frames.shift()();
   assert.equal(reveals.length,1);assert.equal(gestures.size,0);
 }
 doc.defaultView.innerHeight=40;date.dispatch('focus');frames.shift()();
 assert.deepEqual(reveals[1],{block:'start',inline:'nearest',behavior:'instant'});
 date.dispatch('focus');desk.signOut();frames.shift()();assert.equal(reveals.length,2);
 assert.equal(gestures.size,0);
});
