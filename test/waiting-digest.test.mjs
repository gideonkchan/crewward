import test from 'node:test';
import assert from 'node:assert/strict';
import {waitingDigestRows,missingWaitingDetails,formatWaitingDigest,mountWaitingDigest} from '../site/waiting-digest.mjs';
import {mountAdminEntry} from '../site/admin-route.mjs';

const task=(id,status='blocked',extra={})=>({id,version:1,title:'Fixture '+id,owner:'Synthetic owner',
  status,nextAction:'Confirm fixture dependency',dueDate:'2026-12-25',handoff:null,doneWhen:'Private completion criteria',
  evidenceUrl:'https://private.invalid/evidence-secret',transcript:'Private transcript',...extra});
test('blocked and handoff projections are independent; digest includes selected exact versions only and no evidence or transcripts',()=>{
 const list=[task('A','blocked',{nextAction:"Check https://private.invalid/private'client-token and //fixture.test/other-token and www.sample.test/private'key and https://fixture.test/path?x=\"quote-token\" and //fixture.test/path<angle-token>",handoff:{to:'Recipient',note:'Private handoff note'}}),
  task('B','blocked',{nextAction:'',dueDate:''}),task('C','open',{handoff:{to:'Other'}}),task('D','done'),task('E','open')];
 const rows=waitingDigestRows(list);
 assert.deepEqual(rows.blocked.map(r=>r.id),['A','B']);
 assert.deepEqual(rows.handoffs.map(r=>[r.id,r.waiting]),[['A',true],['C',false]]);
 assert.deepEqual(missingWaitingDetails(rows.blocked[1]),['next action / unblock step','due date']);
 assert.deepEqual(missingWaitingDetails(rows.blocked[0]),[]);
 const digest=formatWaitingDigest(rows.blocked,new Map([['A',1],['B',2],['C',1],['D',1],['E',1]]));
 assert.match(digest,/Selected 1 blocked task\./);
 assert.match(digest,/Fixture A/);assert.match(digest,/Recorded owner: Synthetic owner/);
 assert.match(digest,/Check \[link omitted\] and \[link omitted\] and \[link omitted\] and \[link omitted\] and \[link omitted\]/);assert.match(digest,/2026-12-25 \(date only; no exact time recorded\)/);
 assert.match(digest,/Pending handoff to: Recipient\. Recorded owner is unchanged until acceptance is recorded\./);
 assert.doesNotMatch(digest,/Fixture [BCDE]|private\.invalid|client-token|other-token|sample\.test|private'key|quote-token|angle-token|Private (completion criteria|transcript|handoff note)/);
 assert.match(digest,/operator-recorded; activity and ownership are not live verified/);
 const missing=formatWaitingDigest(rows.blocked,new Map([['B',1]]));
 assert.match(missing,/Recorded next action \/ unblock step: Not recorded/);
 assert.match(missing,/Recorded due date: Not recorded/);
 assert.match(missing,/Missing details: next action \/ unblock step, due date/);
 assert.equal(formatWaitingDigest(rows.blocked,new Map()),'');
 assert.equal(formatWaitingDigest(rows.blocked,new Map([['A',2]])),'');
});
class Node{
 constructor(tag){this.tag=tag;this.children=[];this.handlers=new Map();this.style={};this.value='';this.checked=false;this.hidden=false;this.attrs={};this.firstChild=null;}
 set textContent(v){for(const c of this.children)c.parent=null;this.children=[];this.firstChild=v?{nodeType:3,data:String(v)}:null;}
 get textContent(){return (this.firstChild?.data??'')+this.children.map(c=>c.textContent).join('');}
 get childNodes(){return [...(this.firstChild?[this.firstChild]:[]),...this.children];}
 append(...nodes){for(const child of nodes){child.parent=this;this.children.push(child);}}
 prepend(child){child.parent=this;this.children.unshift(child);}
 replaceChildren(...nodes){for(const child of this.children)child.parent=null;this.children=[];this.firstChild=null;this.append(...nodes);}
 remove(){if(this.parent)this.parent.children=this.parent.children.filter(c=>c!==this);this.parent=null;}
 setAttribute(k,v){this.attrs[k]=v;this[k]=v;}
 addEventListener(k,f){const list=this.handlers.get(k)??[];list.push(f);this.handlers.set(k,list);}
 removeEventListener(k,f){const list=this.handlers.get(k)??[];this.handlers.set(k,list.filter(x=>x!==f));}
 dispatch(k){const results=[...(this.handlers.get(k)??[])].map(f=>f({preventDefault(){},detail:1}));return results.length===1?results[0]:Promise.all(results);}
 focus(){this.focused=true;}
 reset(){for(const n of walk(this))if(n.tag==='input'||n.tag==='textarea'){n.value='';n.checked=false;}}
 set innerHTML(_){throw Error('unsafe markup');}
}
const walk=n=>[n,...n.children.flatMap(walk)];
const button=(area,text)=>walk(area).find(n=>n.tag==='button'&&n.textContent===text);
const select=(area,title)=>walk(area).find(n=>n.tag==='label'&&n.textContent===' Include '+title).children[0];
const area=root=>walk(root).find(n=>n.tag==='summary'&&n.textContent==='Waiting and escalation digest').parent;
const preview=root=>walk(area(root)).find(n=>n.tag==='textarea');
const find=(r,k,v)=>walk(r).find(n=>n[k]===v);
const choose=(r,title)=>{const c=select(area(r),title);c.checked=true;c.dispatch('change');return c;};
const prepare=r=>button(area(r),'Prepare waiting digest').dispatch('click');
test('local waiting digest reserves 12px label/checkbox and 16px action spacing for focus rings',()=>{
 const root=new Node('main'),doc={createElement:t=>new Node(t)},view=mountWaitingDigest(root,doc);
 view.render([task('A'),task('B')]);
 const first=select(area(root),'Fixture A'),label=first.parent;
 assert.equal(label.style.display,'grid');assert.equal(label.style.columnGap,'12px');assert.equal(label.style.padding,'8px');
 assert.equal(first.style.margin,'0');assert.equal(first.style.scrollMarginBlockStart,'var(--cw-focus-scroll-start, 8px)');assert.equal(first.style.scrollMarginBlockEnd,'8px');assert.equal(first.style.scrollMarginInline,'8px');
 const p=button(root,'Prepare waiting digest'),c=button(root,'Clear selection and digest');
 assert.equal(p.parent,c.parent);assert.equal(p.parent.style.display,'flex');assert.equal(p.parent.style.flexWrap,'wrap');
 assert.equal(p.parent.style.gap,'16px');assert.equal(p.parent.style.padding,'8px');assert.equal(p.style.margin,'0');
 choose(root,'Fixture A');prepare(root);
 const note=preview(root),copyLabel=note.parent;
 assert.equal(copyLabel.style.display,'grid');assert.equal(copyLabel.style.gap,'12px');
 assert.equal(copyLabel.children[0].tag,'span');assert.equal(copyLabel.children[0].textContent,'Review and copy this waiting digest manually');
 assert.equal(note.style.display,'block');assert.equal(note.style.width,'100%');assert.equal(note.style.scrollMarginBlockStart,'var(--cw-focus-scroll-start, 8px)');assert.equal(note.style.scrollMarginBlockEnd,'8px');assert.equal(note.style.scrollMarginInline,'8px');
 view.dispose();
});
test('selection is explicit, filtering unchanged preserves review, deletion/edit/handoff invalidates stale preview and old handlers',()=>{
 const root=new Node('main'),doc={createElement:t=>new Node(t)};
 const view=mountWaitingDigest(root,doc),A=task('A'),B=task('B','blocked',{nextAction:'',dueDate:''}),C=task('C','open',{handoff:{to:'Receiver'}});
 view.render([A,B,C]);assert.equal(button(root,'Prepare waiting digest').disabled,true);
 assert.match(area(root).textContent,/2 blocked · 1 pending handoffs/);
 assert.match(area(root).textContent,/Fixture C · Not recorded as blocked/);
 const oldCheck=choose(root,'Fixture A'),oldLabel=oldCheck.parent.children[1].firstChild;
 assert.equal(oldCheck.attrs['aria-label'],'Include blocked task 1: Fixture A (recorded owner: Synthetic owner)');
 prepare(root);const box=preview(root);assert.match(box.value,/Fixture A/);assert.doesNotMatch(box.value,/Fixture [BC]/);
 assert.equal(box.focused,true);
 const before=box.value;view.render([A,B,C]);assert.equal(box.value,before);
 view.render([{...A,version:2,nextAction:'Updated'} ,B,C]);assert.equal(box.value,'');assert.equal(button(root,'Prepare waiting digest').disabled,true);
 assert.equal(oldCheck.checked,false);assert.equal(oldLabel.data,'');assert.equal(oldCheck.attrs['aria-label'],'');assert.equal(oldCheck.handlers.get('change').length,0);
 oldCheck.checked=true;oldCheck.dispatch('change');assert.equal(button(root,'Prepare waiting digest').disabled,true);
 choose(root,'Fixture A');prepare(root);assert.match(box.value,/Updated/);
 view.render([B,C]);assert.equal(box.value,'');assert.equal(button(root,'Prepare waiting digest').disabled,true);
 const current=choose(root,'Fixture B');prepare(root);assert.match(box.value,/Missing details/);
 button(root,'Clear selection and digest').dispatch('click');assert.equal(box.value,'');assert.equal(current.checked,false);
 choose(root,'Fixture B');prepare(root);const retained=preview(root);
 view.dispose();assert.equal(retained.value,'');assert.equal(current.checked,false);
 button(root,'Prepare waiting digest').dispatch('click');assert.equal(retained.value,'');
});
function fixture(check){
 const nodes=Object.fromEntries(Object.entries({back:'a',form:'form',code:'input',submit:'button',end:'button',status:'p'}).map(([k,v])=>[k,new Node(v)]));
 const desk=new Node('section');desk.hidden=true;
 const host=new Node('main');host.classList=new Set();host.classList.remove=host.classList.delete;
 host.querySelector=s=>s==='[data-private-desk]'?desk:nodes[s.match(/data-admin-(\w+)/)?.[1]];
 const doc=new Node('document');doc.defaultView=new Node('window');doc.defaultView.performance={now:()=>Date.now()};
 doc.createElement=t=>new Node(t);doc.getElementById=()=>null;doc.querySelector=()=>host;
 doc.querySelectorAll=()=>[{getAttribute:()=> 'https://www.midasapp.ai/api/site-data/fixture_key'}];
 mountAdminEntry(doc,new URL('https://fixture.midaslab.app/admin/'),check);
 return {nodes,desk,doc,signIn:()=>{nodes.code.value='synthetic';return nodes.form.dispatch('submit');}};
}
function add(desk,name,owner='Synthetic owner'){
 find(desk,'name','title').value=name;find(desk,'name','owner').value=owner;
 find(desk,'name','doneWhen').value='Private fixture completion';find(desk,'name','evidence').value='https://private.invalid/evidence';
 find(desk,'name','title').parent.parent.dispatch('submit');
}
const card=(desk,name)=>walk(desk).find(n=>n.tag==='h4'&&n.textContent===name).parent;
function record(desk,name,value){
 const row=card(desk,name);find(row,'name','work-status').value=value;button(row,'Record status').dispatch('click');
}
test('signed-in owner digest reflects task edits and handoff decisions without inferring work or dispatching',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});
 const f=fixture(async()=>({kind:'accepted',expiresInSeconds:600}));assert.equal(f.desk.hidden,true);
 await f.signIn();const desk=f.desk;
 button(desk,'Start from scratch').dispatch('click');
 for(const name of ['Blocked A','Blocked B','Ready C','Done D'])add(desk,name);
 record(desk,'Blocked A','waiting');record(desk,'Blocked B','waiting');
 button(card(desk,'Done D'),'Mark done').dispatch('click');
 const a=card(desk,'Blocked A');find(a,'name','edit-next').value='Check https://private.invalid/secret';
 find(a,'name','edit-due').value='2026-12-25';find(a,'name','edit-next').parent.parent.dispatch('submit');
 const c=card(desk,'Ready C');find(c,'name','next').value='Reviewer';button(c,'Propose handoff').dispatch('click');
 button(desk,'Overview').dispatch('click');
 const d=area(desk);assert.match(d.textContent,/2 blocked · 1 pending handoffs/);assert.match(d.textContent,/Ready C · Not recorded as blocked/);
 assert.match(d.textContent,/Missing details: next action \/ unblock step, due date/);
 choose(desk,'Blocked A');prepare(desk);
 assert.match(preview(desk).value,/Selected 1 blocked task/);assert.match(preview(desk).value,/Check \[link omitted\]/);
 assert.doesNotMatch(preview(desk).value,/Blocked B|Ready C|Done D|private\.invalid|Private fixture completion/);
 button(desk,'Work inbox').dispatch('click');
 assert.match(preview(desk).value,/Blocked A/);
 const oldA=card(desk,'Blocked A');find(oldA,'name','edit-next').value='Confirm dependency owner';
 find(oldA,'name','edit-next').parent.parent.dispatch('submit');
 assert.equal(preview(desk).value,'');assert.equal(button(d,'Prepare waiting digest').disabled,true);
 button(desk,'Overview').dispatch('click');choose(desk,'Blocked A');prepare(desk);
 assert.match(preview(desk).value,/Confirm dependency owner/);
 button(desk,'Work inbox').dispatch('click');
 const a2=card(desk,'Blocked A');find(a2,'name','next').value='Recipient';button(a2,'Propose handoff').dispatch('click');
 assert.equal(preview(desk).value,'');
 button(desk,'Overview').dispatch('click');choose(desk,'Blocked A');prepare(desk);
 assert.match(preview(desk).value,/Pending handoff to: Recipient/);assert.match(preview(desk).value,/Recorded owner: Synthetic owner/);
 button(desk,'Work inbox').dispatch('click');
 const a3=card(desk,'Blocked A');find(a3,'name','recipient').value='Recipient';button(a3,'Record acceptance').dispatch('click');
 assert.equal(preview(desk).value,'');
 button(desk,'Overview').dispatch('click');choose(desk,'Blocked A');prepare(desk);
 assert.match(preview(desk).value,/Recorded owner: Recipient/);assert.doesNotMatch(preview(desk).value,/Pending handoff to/);
 button(desk,'Work inbox').dispatch('click');record(desk,'Blocked A','ready');
 assert.equal(preview(desk).value,'');assert.equal(button(d,'Prepare waiting digest').disabled,true);
 f.nodes.end.dispatch('click');
});
for(const ending of ['signout','expiry','pagehide'])test('signed-in waiting note and retained row text scrub on '+ending,async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});
 const f=fixture(async()=>({kind:'accepted',expiresInSeconds:45}));await f.signIn();
 button(f.desk,'Start from scratch').dispatch('click');add(f.desk,'Blocked fixture');record(f.desk,'Blocked fixture','waiting');
 button(f.desk,'Overview').dispatch('click');
 const oldCheck=choose(f.desk,'Blocked fixture'),oldText=oldCheck.parent.children[1].firstChild;
 prepare(f.desk);const box=preview(f.desk),oldPrepare=button(area(f.desk),'Prepare waiting digest');
 assert.match(box.value,/Blocked fixture/);
 if(ending==='signout')f.nodes.end.dispatch('click');
 else if(ending==='expiry')t.mock.timers.tick(45000);
 else f.doc.defaultView.dispatch('pagehide');
 assert.equal(f.desk.children.length,0);assert.equal(box.value,'');assert.equal(oldText.data,'');assert.equal(oldCheck.checked,false);
 oldCheck.checked=true;oldCheck.dispatch('change');oldPrepare.dispatch('click');assert.equal(box.value,'');
 await f.signIn();const fresh=area(f.desk);assert.match(fresh.textContent,/0 blocked · 0 pending handoffs/);
 assert.equal(preview(f.desk).value,'');f.nodes.end.dispatch('click');
});

test('waiting digest scrub runs before a different private panel disposer can throw',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});
 const f=fixture(async()=>({kind:'accepted',expiresInSeconds:45}));await f.signIn();
 button(f.desk,'Start from scratch').dispatch('click');add(f.desk,'Blocked fixture');record(f.desk,'Blocked fixture','waiting');
 button(f.desk,'Overview').dispatch('click');const oldCheck=choose(f.desk,'Blocked fixture');
 const retained=oldCheck.parent.children[1].firstChild;prepare(f.desk);const note=preview(f.desk);
 assert.match(note.value,/Blocked fixture/);
 const usage=find(f.desk,'className','cw-usage-overhead');
 const fail=()=>{throw Error('synthetic cleanup failure');};
 if(usage)usage.remove=fail;else f.doc.removeEventListener=fail; // Supports the standalone desk without the usage panel.
 assert.throws(()=>f.nodes.end.dispatch('click'),/synthetic cleanup failure/);
 assert.equal(note.value,'');assert.equal(retained.data,'');assert.equal(oldCheck.checked,false);assert.equal(oldCheck.attrs['aria-label'],'');
 assert.equal(f.desk.children.length,0);
});
