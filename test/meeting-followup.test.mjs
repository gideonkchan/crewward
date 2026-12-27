import test from 'node:test';
import assert from 'node:assert/strict';
import {mountPrivateDesk} from '../site/private-desk.mjs';
import {keepMeetingFocusVisible} from '../site/meeting-followup.mjs';

class Element {
 constructor(tag){this.tag=tag;this.children=[];this.events={};this.style={};this.value='';}
 append(...nodes){for(const node of nodes){node.parent=this;this.children.push(node);}}
 prepend(node){node.parent=this;this.children.unshift(node);}
 replaceChildren(...nodes){this.children=[];this.append(...nodes);}
 get childElementCount(){return this.children.length;}
 remove(){this.parent.children=this.parent.children.filter(node=>node!==this);}
 setAttribute(key,value){this[key]=value;}
 addEventListener(event,handler){this.events[event]=handler;}
 removeEventListener(event){delete this.events[event];}
 focus(){this.focused=true;}
 matches(selector){return selector===':focus-visible'&&this.keyboardFocused===true;}
 getBoundingClientRect(){return {height:this.height??100};}
 scrollIntoView(options){this.scrollCalls??=[];this.scrollCalls.push(options);}
 reset(){walk(this).filter(node=>node.tag==='input'||node.tag==='textarea').forEach(node=>node.value='');}
 dispatch(event,extra={}){return this.events[event]?.({preventDefault(){},...extra});}
}
const walk=node=>[node,...node.children.flatMap(walk)];
const find=(root,key,value)=>walk(root).find(node=>node[key]===value);
function fixture(t){
 const desk=new Element('main');
 const doc=new Element('document');
 doc.documentElement={clientHeight:844};
 desk.doc=doc;
 doc.createElement=tag=>new Element(tag);
 const dispose=mountPrivateDesk(desk,doc);let closed=false;
 desk.signOut=()=>{if(!closed){closed=true;dispose();}};t.after(desk.signOut);
 return desk;
}


test('recorded meeting decisions open the existing composer without copying notes or overwriting another draft',t=>{
 const desk=fixture(t);
 const nodes=()=>walk(desk);
 const field=name=>find(desk,'name',name);
 const open=label=>find(desk,'textContent',label).dispatch('click');
 const record=(title,decisions='')=>{
   const summary=field('summary'), form=summary.parent.parent.parent;
   find(form,'name','title').value=title;summary.value='Private executive summary';
   find(form,'name','decisions').value=decisions;
   find(form,'name','transcript').value='Private transcript <not copied>';
   form.dispatch('submit');
 };
 open('Start from scratch');
 field('title').value='Unrelated task draft';field('owner').value='Keep operator';
 open('Agents’ Meeting');record('No decision fixture');
 assert.equal(find(desk,'textContent','Prepare follow-up task'),undefined);
 record('Decision fixture','Private meeting decision <not copied>');
 const prepare=find(desk,'textContent','Prepare follow-up task');
 assert.ok(prepare,'recorded decisions offer a manual task link');
 prepare.dispatch('click');
 assert.ok(find(desk,'textContent','Finish or clear the existing task draft before opening this follow-up.'));
 assert.equal(field('title').value,'Unrelated task draft');
 assert.equal(field('owner').value,'Keep operator');
 open('Work inbox');field('title').value='';field('owner').value='';
 open('Agents’ Meeting');prepare.dispatch('click');
 assert.equal(field('title').value,'');assert.equal(field('owner').value,'');assert.equal(field('doneWhen').value,'');
 assert.equal(field('title').focused,true);
 assert.equal(nodes().filter(n=>n.className==='cw-desk-card').length,0);
 assert.ok(find(desk,'textContent','Follow-up from recorded meeting #2. Enter the task details yourself.'));
 assert.ok(find(desk,'textContent','Meeting links last only in this tab and are not included in task backups.'));
 const taskForm=field('title').parent.parent;
 taskForm.dispatch('submit');
 assert.equal(nodes().filter(n=>n.className==='cw-desk-card').length,0);
 field('title').value='Run an independent check';field('owner').value='Reviewer';field('doneWhen').value='Record a matching receipt';
 taskForm.dispatch('submit');
 const cards=nodes().filter(n=>n.className==='cw-desk-card');
 assert.equal(cards.length,1);
 assert.ok(find(cards[0],'textContent','Run an independent check'));
 assert.ok(find(cards[0],'textContent','Ready · work not reported in progress · Owner: Reviewer'));
 assert.ok(find(cards[0],'textContent','Done when: Record a matching receipt'));
 assert.equal(find(cards[0],'textContent','Private meeting decision <not copied>'),undefined);
 assert.equal(find(cards[0],'textContent','Private transcript <not copied>'),undefined);
 const source=find(cards[0],'textContent','Open source meeting #2');
 assert.ok(source);assert.equal(source.href,undefined);
 // This local block separates the ring from the next row of native controls.
 assert.notEqual(source.parent,cards[0]);
 assert.equal(source.parent.parent,cards[0]);
 assert.deepEqual(source.parent.children,[source]);
 assert.equal(source.parent.style.paddingBlockEnd,'8px');
 source.dispatch('click');
 assert.equal(nodes().find(n=>n.tag==='h3'&&n.textContent==='Decision fixture').focused,true);
 desk.signOut();
 assert.equal(desk.children.length,0);
 source.dispatch('click');prepare.dispatch('click');
 assert.equal(desk.children.length,0);
});

test('operator can remove meeting association before using the existing Add task control',t=>{
 const desk=fixture(t);
 const field=name=>find(desk,'name',name);
 const click=text=>find(desk,'textContent',text).dispatch('click');
 click('Agents’ Meeting');
 const summary=field('summary'), form=summary.parent.parent.parent;
 find(form,'name','title').value='Meeting';
 summary.value='Review report';find(form,'name','decisions').value='Run checks';
 form.dispatch('submit');click('Prepare follow-up task');
 field('title').value='Keep this draft';field('owner').value='Reviewer';field('doneWhen').value='Proof reviewed';
 click('Remove meeting link');
 assert.ok(find(desk,'textContent','Add a task'));
 assert.equal(field('title').value,'Keep this draft');
 assert.equal(field('owner').value,'Reviewer');
 field('title').parent.parent.dispatch('submit');
 assert.ok(find(desk,'textContent','Keep this draft'));
 assert.equal(find(desk,'textContent','Open source meeting #1'),undefined);
});

test('when backup is available, exported and restored plans omit the session-only meeting link',async t=>{
 const desk=fixture(t);
 if(!find(desk,'textContent','Prepare backup')) return t.skip('Backup is on the cumulative fixture only');
 const field=name=>find(desk,'name',name);
 const click=text=>find(desk,'textContent',text).dispatch('click');
 click('Agents’ Meeting');
 const summary=field('summary'), meeting=summary.parent.parent.parent;
 find(meeting,'name','title').value='Do not export meeting title';
 summary.value='Do not export meeting summary';
 find(meeting,'name','decisions').value='Do not export decisions';
 meeting.dispatch('submit');
 click('Prepare follow-up task');
 field('title').value='Export only this task';field('owner').value='Operator';field('doneWhen').value='Read the receipt';
 field('title').parent.parent.dispatch('submit');
 assert.ok(find(desk,'textContent','Open source meeting #1'));
 click('Prepare backup');
 const raw=find(desk,'textContent','Review and copy this backup ').children[0].value;
 assert.deepEqual(JSON.parse(raw),{schema:'crewward-task-plans/v1',tasks:[
   {title:'Export only this task',owner:'Operator',doneWhen:'Read the receipt',dueDate:'',nextAction:'',status:'open'},
 ]});
 assert.doesNotMatch(raw,/meeting|source|decisions/i);
 desk.signOut();
 const fresh=fixture(t);
 const picker=walk(fresh).find(n=>n.type==='file');
 picker.files=[{size:raw.length,text:async()=>raw}];await picker.dispatch('change');
 find(fresh,'textContent','Restore tasks into this session').dispatch('click');
 assert.ok(find(fresh,'textContent','Export only this task'));
 assert.equal(find(fresh,'textContent','Open source meeting #1'),undefined);
});

test('clipped enlarged keyboard outline is revealed once, unless pointer, wheel, focus move or disposal wins',()=>{
 const control=new Element('input'), next=[], events=new Map(), view={
   innerWidth:320,innerHeight:740,
   requestAnimationFrame:fn=>next.push(fn),
   addEventListener:(name,fn)=>events.set(name,fn),
   removeEventListener:name=>events.delete(name),
 };
 const doc={activeElement:control,defaultView:view};
 control.ownerDocument=doc;control.keyboardFocused=true;
 let ended=false;
 control.getBoundingClientRect=()=>({left:10,right:300,top:705,bottom:739.2});
 keepMeetingFocusVisible(control,()=>ended);
 assert.equal(control.style.scrollMarginBlockStart,'var(--cw-focus-scroll-start, 8px)');assert.equal(control.style.scrollMarginBlockEnd,'8px');assert.equal(control.style.scrollMarginInline,'8px');
 control.dispatch('focus');next.shift()();
 assert.deepEqual(control.scrollCalls,[{block:'nearest',inline:'nearest',behavior:'instant'}]);
 control.dispatch('pointerdown');control.dispatch('focus');assert.equal(next.length,0);
 control.dispatch('focus');events.get('wheel')();next.shift()();
 control.dispatch('focus');doc.activeElement=null;next.shift()();
 doc.activeElement=control;control.dispatch('focus');control.isConnected=false;next.shift()();
 control.isConnected=true;control.dispatch('focus');ended=true;next.shift()();
 assert.equal(control.scrollCalls.length,1);assert.equal(events.size,0);
});

test('removing a link restores keyboard focus to the existing task title only while its trigger held focus',t=>{
 const desk=fixture(t);
 const field=name=>find(desk,'name',name);
 const click=text=>find(desk,'textContent',text).dispatch('click');
 click('Agents’ Meeting');
 const summary=field('summary'),form=summary.parent.parent.parent;
 find(form,'name','title').value='Meeting';
 summary.value='Summary';find(form,'name','decisions').value='Decision';
 form.dispatch('submit');click('Prepare follow-up task');
 const trigger=find(desk,'textContent','Remove meeting link'), title=field('title');
 title.value='Preserve this draft';trigger.keyboardFocused=true;
 title.focused=false;desk.doc.activeElement=trigger;
 trigger.dispatch('click',{detail:0});
 assert.equal(title.focused,true);assert.equal(title.value,'Preserve this draft');
 for(const [detail,stillFocused] of [[1,true],[0,false]]){
   click('Agents’ Meeting');click('Prepare follow-up task');
   title.focused=false;desk.doc.activeElement=stillFocused?trigger:null;
   trigger.dispatch('click',{detail});
   assert.equal(title.focused,false);assert.equal(title.value,'Preserve this draft');
 }
 desk.signOut();
 title.focused=false;desk.doc.activeElement=trigger;trigger.dispatch('click',{detail:0});
 assert.equal(title.focused,false);
});
