import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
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

test('owner can isolate completed tasks missing a link without mistaking a link or handoff for verification',t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:new Date(2026,11,17,12).getTime()});
 const desk=fixture(t);
 const field=name=>find(desk,'name',name);
 const click=text=>find(desk,'textContent',text).dispatch('click');
 const card=title=>walk(desk).find(n=>n.tag==='article'&&n.children.some(c=>c.textContent===title));
 const add=(title,link='')=>{
   field('title').value=title;field('owner').value='Operator';
   field('doneWhen').value='Check fixture receipt';field('evidence').value=link;
   field('title').parent.parent.dispatch('submit');
 };
 click('Start from scratch');
 add('No reference');
 find(card('No reference'),'textContent','Mark done').dispatch('click');
 add('Has a reference','https://example.test/receipt');
 find(card('Has a reference'),'textContent','Mark done').dispatch('click');
 add('Waiting work');
 const waiting=card('Waiting work');find(waiting,'name','work-status').value='waiting';
 find(waiting,'textContent','Record status').dispatch('click');
 add('Accepted handoff');
 find(card('Accepted handoff'),'name','next').value='Reviewer';
 find(card('Accepted handoff'),'textContent','Propose handoff').parent.children.find(n=>n.tag==='button').dispatch('click');
 find(card('Accepted handoff'),'name','recipient').value='Reviewer';
 find(card('Accepted handoff'),'textContent','Record acceptance').dispatch('click');

 assert.ok(find(desk,'textContent','1 completed without an evidence link'));
 assert.ok(find(card('No reference'),'textContent','Completion recorded · no evidence link'));
 assert.ok(find(card('Has a reference'),'textContent','Completion recorded · link unverified'));
 const link=find(card('Has a reference'),'textContent','Open unverified evidence at example.test');
 assert.equal(link.href,'https://example.test/receipt');
 assert.equal(link.rel,'noopener noreferrer');
 assert.equal(link.referrerPolicy,'no-referrer');
 assert.equal(find(card('Accepted handoff'),'textContent','Completion recorded · no evidence link'),undefined);

 const filter=find(desk,'tag','select');
 assert.ok(find(filter,'textContent','Done: no link'));
 const explanation=find(desk,'id',filter['aria-describedby']);
 assert.equal(explanation.textContent,'1 completed without an evidence link');
 assert.equal(explanation['aria-live'],'polite');
 assert.equal(find(card('No reference'),'textContent','Reopen work')['data-reopen-no-evidence'],'');
 assert.equal(find(card('Has a reference'),'textContent','Reopen work')['data-reopen-no-evidence'],undefined);
 filter.value='completion-no-evidence';filter.dispatch('change');
 assert.ok(card('No reference'));
 for(const title of ['Has a reference','Waiting work','Accepted handoff']) assert.equal(card(title),undefined);
 find(card('No reference'),'textContent','Reopen work').dispatch('click');
 assert.equal(card('No reference'),undefined);
 assert.ok(find(desk,'textContent','0 completed without an evidence link'));
 assert.ok(find(desk,'textContent','No completed tasks are missing an evidence link.'));
 filter.value='all';filter.dispatch('change');
 const reopened=card('No reference');
 const evidence=find(reopened,'name','edit-evidence');evidence.value='https://example.test/another-receipt';
 evidence.parent.parent.dispatch('submit');
 find(card('No reference'),'textContent','Mark done').dispatch('click');
 assert.ok(find(card('No reference'),'textContent','Completion recorded · link unverified'));
 filter.value='completion-no-evidence';filter.dispatch('change');
 assert.ok(find(desk,'textContent','No completed tasks are missing an evidence link.'));
});

test('only the missing-link reopen button gets a narrow, inset focus ring',()=>{
 const css=readFileSync(new URL('../site/admin.css',import.meta.url),'utf8');
 assert.match(css,/@media\(max-width:420px\)\{\s*\.cw-desk button\[data-reopen-no-evidence\]:focus-visible\s*\{outline-color:#15243b;outline-offset:-5px;scroll-margin-block:8px\}\s*\}/);
});
