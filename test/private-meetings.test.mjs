import test from 'node:test';
import assert from 'node:assert/strict';
import {mountPrivateMeetings} from '../site/private-meetings.mjs';

class Node {
  constructor(tag) { this.tag = tag; this.children = []; this.value = ''; this.listeners = new Map(); this.style = {}; this.hidden = false; }
  get childElementCount() { return this.children.length; }
  append(...nodes) { nodes.forEach(n=>{n.parent=this; this.children.push(n);}); }
  prepend(node) { node.parent=this; this.children.unshift(node); }
  replaceChildren() { this.children.length=0; }
  remove() { this.parent.children=this.parent.children.filter(n=>n!==this); }
  setAttribute(key,value) { this[key]=value; }
  addEventListener(name,cb) { this.listeners.set(name,cb); }
  removeEventListener(name,cb) { if (this.listeners.get(name)===cb) this.listeners.delete(name); }
  focus() { this.focused=true; }
  reset() { walk(this).forEach(n=>{n.value='';}); }
  set innerHTML(_) { throw new Error('untrusted HTML was used'); }
  submit() { this.listeners.get('submit')?.({preventDefault() {}}); }
}
const walk = root => [root,...root.children.flatMap(walk)];
const node = (root, tag, check=()=>true) => walk(root).find(n=>n.tag===tag&&check(n));
function mount() {
  const root=new Node('main');
  const dispose=mountPrivateMeetings(root,{createElement:tag=>new Node(tag)});
  const form=node(root,'form');
  const field=key=>walk(form).find(n=>n.name===key);
  return {root, dispose, form, field};
}
test('requires a summary; saves text-safe notes with summary first and native closed details', () => {
  const {root,form,field,dispose}=mount();
  const status=node(root,'p',n=>n.role==='status');
  field('title').value='Literal <img src=x>';
  field('summary').value='   ';
  form.submit();
  assert.match(status.textContent,/Executive summary is required/);
  assert.equal(node(root,'article'),undefined);
  field('summary').value='The owner accepted the proposal';
  field('decisions').value='Tess owns the follow-up';
  field('recap').value='Detailed account';
  field('transcript').value='Speaker: line 1\nSpeaker: line 2';
  form.submit();
  const record=node(root,'article');
  assert.deepEqual(record.children.slice(0,3).map(n=>n.textContent),[
    'Literal <img src=x>','Executive summary','The owner accepted the proposal',
  ]);
  assert.equal(node(record,'img'),undefined);
  assert.equal(node(record,'p',n=>n.textContent==='Tess owns the follow-up').tag,'p');
  const details=record.children.filter(n=>n.tag==='details');
  assert.deepEqual(details.map(n=>n.children[0].textContent),['Detailed recap','Transcript']);
  assert.ok(details.every(n=>!n.open));
  assert.equal(details[1].children[1].textContent,'Speaker: line 1\nSpeaker: line 2');
  assert.equal(field('transcript').value,'');
  field('title').value='unsaved private draft';
  dispose();
  dispose();
  assert.equal(root.children.length,0);
  assert.equal(field('title').value,'');
  assert.equal(form.listeners.size,0);
});
test('bounds retained records, newest first, and starts a fresh session without old notes', () => {
  const {root,form,field,dispose}=mount();
  for(let idx=0;idx<21;idx++) {
    field('title').value='Meeting '+idx;
    field('summary').value='Summary';
    form.submit();
  }
  assert.equal(walk(root).filter(n=>n.tag==='article').length,20);
  assert.equal(node(root,'h3').textContent,'Meeting 19');
  assert.equal(node(form,'button').disabled,true);
  dispose();
  mountPrivateMeetings(root,{createElement:tag=>new Node(tag)});
  assert.equal(node(root,'article'),undefined);
});
