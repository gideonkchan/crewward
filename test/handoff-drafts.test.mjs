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
 const dispose=mountPrivateDesk(desk,doc);
 t.after(dispose);
 return {desk,dispose};
}

function actions(t){
 const {desk,dispose}=fixture(t);
 const field=(name,within=desk)=>find(within,'name',name);
 const click=(label,within=desk)=>walk(within).find(n=>n.tag==='button'&&n.textContent===label).dispatch('click');
 const card=title=>walk(desk).find(n=>n.tag==='article'&&n.children.some(c=>c.textContent===title));
 const add=title=>{
  field('title').value=title;field('owner').value='Operator';field('doneWhen').value='Review synthetic proof';
  field('title').parent.parent.dispatch('submit');
 };
 const filter=find(desk,'tag','select');
 const choose=value=>{filter.value=value;filter.dispatch('change');};
 const proposal=task=>field('next',card(task)).parent.parent;
 const draft=(task,to,note)=>{
  field('next',card(task)).value=to;field('why',card(task)).value=note;proposal(task).open=true;
 };
 const values=task=>[field('next',card(task)).value,field('why',card(task)).value];
 click('Start from scratch');
 return {desk,dispose,field,click,card,add,choose,proposal,draft,values};
}
test('per-task handoff drafts survive filter roundtrips and old controls are blank',t=>{
 const h=actions(t);h.add('First');h.add('Second');
 h.draft('First','Reviewer A','Keep this draft');h.draft('Second','Reviewer B','Keep separate');
 const old=h.proposal('First'),to=h.field('next',old),note=h.field('why',old);
 h.choose('blocked');assert.equal(h.card('First'),undefined);h.choose('all');
 assert.deepEqual(h.values('First'),['Reviewer A','Keep this draft']);assert.equal(h.proposal('First').open,true);
 assert.deepEqual(h.values('Second'),['Reviewer B','Keep separate']);
 assert.deepEqual([to.value,note.value],['','']);
 to.value='Unattached recipient';h.click('Propose handoff',old);
 assert.equal(h.field('recipient',h.card('First')),undefined);
 assert.deepEqual(h.values('First'),['Reviewer A','Keep this draft']);
});
test('changes to task revision, completion or handoff clear only that task draft',t=>{
 const h=actions(t);h.add('First');h.add('Second');
 h.draft('First','Prior reviewer','Stale on revision');h.draft('Second','Keep reviewer','Unchanged task');
 h.field('edit-done',h.card('First')).value='Revised synthetic checklist';
 h.field('edit-done',h.card('First')).parent.parent.dispatch('submit');
 assert.deepEqual(h.values('First'),['','']);assert.deepEqual(h.values('Second'),['Keep reviewer','Unchanged task']);
 h.draft('First','Completion stale','Do not keep');h.click('Mark done',h.card('First'));h.click('Reopen work',h.card('First'));
 assert.deepEqual(h.values('First'),['','']);
 h.draft('First','Operator','Invalid self proposal');h.click('Propose handoff',h.proposal('First'));
 assert.deepEqual(h.values('First'),['Operator','Invalid self proposal']);
 h.draft('First','New owner','Submitted note');const old=h.proposal('First');h.click('Propose handoff',old);
 assert.deepEqual([h.field('next',old).value,h.field('why',old).value],['','']);
 h.field('recipient',h.card('First')).value='New owner';h.click('Record acceptance',h.card('First'));
 assert.deepEqual(h.values('First'),['','']);assert.deepEqual(h.values('Second'),['Keep reviewer','Unchanged task']);
});
test('sign-out blanks mounted and detached proposal fields; a new desk starts empty',t=>{
 const h=actions(t);h.add('Visible');h.add('Hidden');
 h.draft('Hidden','Person hidden','Note hidden');const old=h.proposal('Hidden');
 h.choose('blocked');assert.equal(h.field('why',old).value,'');h.choose('all');
 h.draft('Visible','Person visible','Note visible');const mounted=h.proposal('Visible');
 h.dispose();assert.deepEqual([h.field('next',mounted).value,h.field('why',mounted).value],['','']);
 assert.equal(h.desk.children.length,0);
 const next=actions(t);next.add('Visible');next.add('Hidden');
 assert.deepEqual(next.values('Visible'),['','']);assert.deepEqual(next.values('Hidden'),['','']);
});
