import test from 'node:test';
import assert from 'node:assert/strict';
import {mountPrivateDesk} from '../site/private-desk.mjs';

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
 doc.createElement=tag=>new Element(tag);
 t.after(mountPrivateDesk(desk,doc));
 return desk;
}

test('meeting saves update the summary without replacing unfinished task handoff inputs',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});
 const desk=fixture(t);
 const click=text=>find(desk,'textContent',text).dispatch('click');
 const field=name=>find(desk,'name',name);
 click('Start from scratch');
 field('title').value='Synthetic work';field('owner').value='Operator';field('doneWhen').value='Check receipt';
 field('title').parent.parent.dispatch('submit');
 const recipient=field('next'), note=field('why');
 recipient.value='Reviewer';note.value='Unsubmitted handoff draft';
 click('Agents’ Meeting');
 const meeting=field('summary').parent.parent.parent;
 find(meeting,'name','title').value='Private fixture meeting';
 field('summary').value='Synthetic executive summary';
 field('transcript').value='Nonpublic fixture text';
 meeting.dispatch('submit');
 click('Work inbox');
 assert.equal(field('next'),recipient); assert.equal(field('why'),note);
 assert.equal(recipient.value,'Reviewer'); assert.equal(note.value,'Unsubmitted handoff draft');
 click('Owner overview');
 assert.ok(find(desk,'textContent','Synthetic executive summary'));
 assert.equal(find(find(desk,'textContent','Latest recorded meeting').parent,'textContent','Nonpublic fixture text'),undefined);
});

test('full-inbox shortcut resets only the shortcut filter and exposes the overdue work',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:new Date(2026,11,17,12).getTime()});
 const desk=fixture(t);
 const click=text=>find(desk,'textContent',text).dispatch('click');
 const field=name=>find(desk,'name',name);
 click('Start from scratch');
 for(let i=0;i<6;i++){
   field('title').value='Synthetic task '+i;field('owner').value='Operator';field('doneWhen').value='Check receipt';
   field('dueDate').value=i===0?'2026-12-16':'';
   field('title').parent.parent.dispatch('submit');
 }
 const filter=find(desk,'tag','select');
 filter.value='blocked';filter.dispatch('change');
 click('Owner overview');click('Work inbox');
 assert.equal(filter.value,'blocked');
 assert.equal(find(desk,'textContent','Overdue: 2026-12-16'),undefined);
 click('Owner overview');click('Open full work inbox');
 assert.equal(filter.value,'all');
 assert.ok(find(desk,'textContent','Overdue: 2026-12-16'));
});

test('mistyped handoff decision shows adjacent accessible feedback and correction clears it',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});
 const desk=fixture(t);
 const field=name=>find(desk,'name',name);
 find(desk,'textContent','Start from scratch').dispatch('click');
 field('title').value='Synthetic task';field('owner').value='Operator';field('doneWhen').value='Check receipt';
 field('title').parent.parent.dispatch('submit');
 field('next').value='Reviewer';
 find(desk,'textContent','Propose handoff').parent.children.find(n=>n.tag==='button').dispatch('click');
 const recipient=field('recipient'), accept=find(desk,'textContent','Record acceptance');
 recipient.value='Typo';accept.dispatch('click');
 const inline=find(desk,'textContent','Enter the named recipient exactly as shown.');
 assert.equal(inline.parent,accept.parent);
 assert.equal(inline.role,'status');
 assert.equal(recipient['aria-describedby'],inline.id);
 assert.equal(recipient['aria-invalid'],'true');
 assert.equal(recipient.value,'Typo');
 assert.equal(recipient.focused,undefined);
 assert.equal(accept.parent.scrollCalls,undefined);
 assert.equal(inline.scrollCalls,undefined);
 recipient.value='Reviewer';accept.dispatch('click');
 assert.equal(inline.textContent,'');
 assert.equal(recipient['aria-invalid'],'false');
 assert.ok(find(desk,'textContent','Acceptance recorded by the operator.'));
});

test('Enter on either keyboard-focused decision reveals feedback and focused control as one group',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});
 const desk=fixture(t);
 const doc=desk.doc;
 const field=name=>find(desk,'name',name);
 find(desk,'textContent','Start from scratch').dispatch('click');
 field('title').value='Synthetic task';field('owner').value='Operator';field('doneWhen').value='Check receipt';
 field('title').parent.parent.dispatch('submit');
 field('next').value='Reviewer';
 find(desk,'textContent','Propose handoff').parent.children.find(n=>n.tag==='button').dispatch('click');
 const recipient=field('recipient');
 const accept=find(desk,'textContent','Record acceptance');
 const giveBack=find(desk,'textContent','Record return');
 const group=accept.parent;
 recipient.value='Typo';
 // Browser keyboard activation dispatches click on the focused button; no simulated focus change.
 for(const trigger of [accept,giveBack]){
   doc.activeElement=trigger;
   trigger.keyboardFocused=true;
   trigger.dispatch('click');
   assert.equal(doc.activeElement,trigger);
   assert.equal(trigger.focused,undefined);
   assert.equal(trigger.style.scrollMarginBlock,'8px');
 }
 const error=find(group,'textContent','Enter the named recipient exactly as shown.');
 assert.ok(error);assert.equal(error.scrollCalls,undefined);
 assert.equal(group.style.scrollMarginBlock,'8px');
 assert.deepEqual(group.scrollCalls,[{block:'nearest',inline:'nearest'},{block:'nearest',inline:'nearest'}]);
 doc.activeElement=recipient;
 giveBack.dispatch('click');
 assert.equal(group.scrollCalls.length,2);
 doc.activeElement=accept;
 doc.documentElement.clientHeight=100;
 accept.dispatch('click');
 assert.equal(group.scrollCalls.length,2);
 assert.deepEqual(accept.scrollCalls,[{block:'nearest',inline:'nearest'}]);
 assert.equal(recipient.value,'Typo');
});
