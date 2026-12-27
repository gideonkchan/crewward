import test from 'node:test';
import assert from 'node:assert/strict';
import {mountRoleRoster,validateRoleDetails} from '../site/role-roster.mjs';
import {mountAdminEntry} from '../site/admin-route.mjs';

const valid={team:'Fictional Ops',manager:'1',backup:'3',capability:'build',availability:'manual-available'};
test('role details use exact existing role references, known categories, optional unknown, and prohibit cycles/self',()=>{
 const roles=new Map([[1,{managerId:null}],[2,{managerId:1}],[3,{managerId:2}]]);
 assert.deepEqual(validateRoleDetails(roles,2,valid),{ok:true,details:{team:'Fictional Ops',managerId:1,backupId:3,capability:'build',availability:'manual-available'}});
 assert.deepEqual(validateRoleDetails(roles,2,{team:'  ',manager:'',backup:'',capability:'unknown',availability:'unknown'}).details,
  {team:'',managerId:null,backupId:null,capability:'unknown',availability:'unknown'});
 for(const value of ['02','99','2','-1','3.0','manager@example.test']){
  assert.equal(validateRoleDetails(roles,2,{...valid,manager:value}).code,'invalid-reference');
  assert.equal(validateRoleDetails(roles,2,{...valid,backup:value}).code,'invalid-reference');
 }
 assert.equal(validateRoleDetails(roles,1,{...valid,manager:'3',backup:''}).code,'manager-cycle');
 for(const team of ['https://example.test','user@example.test','sk-secret','ghp_token','<script>'])
  assert.equal(validateRoleDetails(roles,2,{...valid,team}).code,'invalid-team');
 for(const capability of ['root','__proto__','deploy-live'])
  assert.equal(validateRoleDetails(roles,2,{...valid,capability}).code,'invalid-category');
 for(const availability of ['connected','verified','heartbeat','__proto__'])
  assert.equal(validateRoleDetails(roles,2,{...valid,availability}).code,'invalid-category');
 assert.equal(validateRoleDetails(roles,9,valid).code,'invalid-details');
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
 reset(){for(const n of walk(this))if(n.tag==='input'||n.tag==='textarea')n.value='';}
 set innerHTML(_){throw Error('unsafe markup');}
}
const walk=n=>[n,...n.children.flatMap(walk)];
const find=(r,k,v)=>walk(r).find(n=>n[k]===v);
const button=(area,text)=>walk(area).find(n=>n.tag==='button'&&n.textContent===text);
const row=(root,label)=>walk(root).find(n=>n.tag==='h4'&&n.textContent===label).parent;
const field=(r,name)=>find(r,'name','roster-'+name);
const add=(r,label,provider='Codex')=>{field(r,'name').value=label;field(r,'provider').value=provider;field(r,'name').parent.parent.dispatch('submit');};
const open=(r,label)=>button(row(r,label),'Edit recorded details').dispatch('click');
const save=r=>field(r,'team').parent.parent.dispatch('submit');
const option=(control,label)=>walk(control).find(n=>n.tag==='option'&&n.textContent===label);
const pick=(r,key,label)=>{const control=field(r,key);control.value=option(control,label)?.value??'';};
const editor=r=>field(r,'team').parent.parent.parent;
function fill(r){
 field(r,'team').value='Fictional Ops';pick(r,'manager','Fictional Lead');pick(r,'backup','Fictional Backup');
 field(r,'capability').value='build';field(r,'availability').value='manual-available';
}
function rosterFixture(){
 const root=new Node('main'),doc={createElement:t=>new Node(t)},dispose=mountRoleRoster(root,doc);
 return {root,doc,dispose};
}
test('existing roster records editable team, exact manager/backup and explicit categories without claiming provider connection or changing guidance',()=>{
 const {root,dispose}=rosterFixture();
 add(root,'Fictional Lead','Claude');add(root,'Fictional Builder');add(root,'Fictional Backup','Other');
 const builder=row(root,'Fictional Builder');
 for(const text of ['Recorded team: Not recorded / unknown','Recorded manager: Not recorded / unknown','Recorded backup: Not recorded / unknown',
  'Recorded primary capability: Not recorded / unknown','Recorded provider session availability: Not recorded / unknown (not live verified)'])
   assert.ok(find(builder,'textContent',text),text);
 open(root,'Fictional Builder');assert.equal(editor(root).hidden,false);assert.equal(option(field(root,'manager'),'Fictional Builder'),undefined);
 assert.ok(field(root,'team').focused);
 assert.equal(field(root,'capability').value,'unknown');assert.equal(field(root,'availability').value,'unknown');
 fill(root);save(root);
 assert.equal(editor(root).hidden,true);assert.equal(field(root,'team').value,'');
 const revised=row(root,'Fictional Builder');
 for(const text of ['Recorded team: Fictional Ops','Recorded manager: Fictional Lead','Recorded backup: Fictional Backup',
  'Recorded primary capability: Build / code','Recorded provider session availability: Your notes say an existing provider session is available (not live verified)',
  'Codex — Manual only / not connected'])assert.ok(find(revised,'textContent',text),text);
 button(revised,'Prepare manual guidance').dispatch('click');
 assert.match(field(root,'guide').value,/Recorded role: Fictional Builder/);
 assert.doesNotMatch(field(root,'guide').value,/Fictional Ops|Fictional Lead|Fictional Backup|Build \/ code|session available/);
 open(root,'Fictional Lead');pick(root,'manager','Fictional Builder');save(root);
 assert.match(root.textContent,/reporting line would create a cycle/);assert.equal(editor(root).hidden,false);
 button(root,'Cancel role details').dispatch('click');assert.equal(editor(root).hidden,true);
 dispose();
});
test('unsaved detail draft survives another added role, removed references clear without replacement, stale row handlers cannot edit',()=>{
 const {root,dispose}=rosterFixture();
 add(root,'Fictional Lead');add(root,'Fictional Builder');add(root,'Fictional Backup');
 open(root,'Fictional Builder');fill(root);save(root);
 const old=row(root,'Fictional Builder'),stale=button(old,'Edit recorded details');
 open(root,'Fictional Builder');field(root,'team').value='Unsubmitted team';pick(root,'manager','Fictional Lead');
 const oldOption=option(field(root,'manager'),'Fictional Lead'),oldText=oldOption.firstChild;
 add(root,'Fictional New Role');
 assert.equal(field(root,'team').value,'Unsubmitted team');assert.equal(field(root,'manager').value,'1');
 assert.ok(option(field(root,'manager'),'Fictional New Role'));assert.equal(oldText.data,'');assert.equal(oldOption.value,'');
 stale.dispatch('click');assert.equal(field(root,'team').value,'Unsubmitted team');
 open(root,'Fictional New Role');assert.match(root.textContent,/Save or cancel the current role details/);assert.equal(field(root,'team').value,'Unsubmitted team');
 button(row(root,'Fictional Lead'),'Remove role').dispatch('click');
 assert.equal(field(root,'manager').value,'');assert.equal(option(field(root,'manager'),'Fictional Lead'),undefined);
 assert.ok(find(row(root,'Fictional Builder'),'textContent','Recorded manager: Not recorded / unknown'));
 assert.ok(find(row(root,'Fictional Builder'),'textContent','Recorded backup: Fictional Backup'));
 button(root,'Cancel role details').dispatch('click');
 assert.equal(field(root,'team').value,'');assert.equal(editor(root).hidden,true);
 button(row(root,'Fictional Backup'),'Remove role').dispatch('click');
 assert.ok(find(row(root,'Fictional Builder'),'textContent','Recorded backup: Not recorded / unknown'));
 add(root,'Fictional Lead');assert.ok(find(row(root,'Fictional Builder'),'textContent','Recorded manager: Not recorded / unknown'));
 open(root,'Fictional Builder');field(root,'team').value='Unsubmitted';button(row(root,'Fictional Builder'),'Remove role').dispatch('click');
 assert.equal(editor(root).hidden,true);assert.equal(field(root,'team').value,'');assert.equal(field(root,'manager').children.length,0);
 dispose();
});
function fixture(verify){
 const keys={back:'a',form:'form',code:'input',submit:'button',end:'button',status:'p'};
 const nodes=Object.fromEntries(Object.entries(keys).map(([k,v])=>[k,new Node(v)]));
 const desk=new Node('section');desk.hidden=true;
 const host=new Node('main');host.classList=new Set();host.classList.remove=host.classList.delete;
 host.querySelector=s=>s==='[data-private-desk]'?desk:nodes[s.match(/data-admin-(\w+)/)?.[1]];
 const doc=new Node('document');doc.defaultView=new Node('window');doc.defaultView.performance={now:()=>Date.now()};
 doc.createElement=t=>new Node(t);doc.getElementById=()=>null;doc.querySelector=()=>host;
 doc.querySelectorAll=()=>[{getAttribute:()=> 'https://www.midasapp.ai/api/site-data/fixture_key'}];
 mountAdminEntry(doc,new URL('https://fixture.midaslab.app/admin/'),verify);
 return {nodes,desk,doc,signIn:()=>{nodes.code.value='synthetic';return nodes.form.dispatch('submit');}};
}
function prepareRoster(desk){
 button(desk,'Connections').dispatch('click');
 add(desk,'Fictional Lead','Claude');add(desk,'Fictional Builder');add(desk,'Fictional Backup');
 open(desk,'Fictional Builder');fill(desk);save(desk);
 button(row(desk,'Fictional Builder'),'Prepare manual guidance').dispatch('click');
}
test('signed-in role/team/capability data is not included in task planning backups',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});
 const f=fixture(async()=>({kind:'accepted',expiresInSeconds:45}));await f.signIn();
 prepareRoster(f.desk);button(f.desk,'Start from scratch').dispatch('click');
 find(f.desk,'name','title').value='Fictional task';find(f.desk,'name','owner').value='Task owner';
 find(f.desk,'name','doneWhen').value='Receipt accepted';find(f.desk,'name','title').parent.parent.dispatch('submit');
 button(f.desk,'Prepare backup').dispatch('click');
 const backup=walk(f.desk).find(n=>n.tag==='textarea'&&n.value.includes('Fictional task'));
 assert.ok(backup);assert.doesNotMatch(backup.value,/Fictional Lead|Fictional Builder|Fictional Backup|Fictional Ops|manual-available|capability|roster/i);
 f.nodes.end.dispatch('click');assert.equal(backup.value,'');
});
for(const ending of ['signout','expiry','pagehide','other-disposer-failure'])test('signed-in role metadata and retained editing values scrub on '+ending,async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});
 const f=fixture(async()=>({kind:'accepted',expiresInSeconds:45}));await f.signIn();
 prepareRoster(f.desk);open(f.desk,'Fictional Builder');field(f.desk,'team').value='Unsubmitted fictional team';
 const fieldText=find(row(f.desk,'Fictional Builder'),'textContent','Recorded team: Fictional Ops').firstChild;
 const retainedOption=option(field(f.desk,'manager'),'Fictional Lead'),optionText=retainedOption.firstChild;
 const retainedHeading=find(editor(f.desk),'textContent','Edit recorded details for Fictional Builder').firstChild;
 const team=field(f.desk,'team'),manager=field(f.desk,'manager'),backup=field(f.desk,'backup'),capability=field(f.desk,'capability'),availability=field(f.desk,'availability'),guide=field(f.desk,'guide');
 const editForm=team.parent.parent,stale=editForm.handlers.get('submit')[0];
 assert.match(guide.value,/Fictional Builder/);assert.equal(manager.value,'1');
 if(ending==='signout')f.nodes.end.dispatch('click');
 else if(ending==='pagehide')f.doc.defaultView.dispatch('pagehide');
 else if(ending==='expiry')t.mock.timers.tick(45000);
 else{
  find(f.desk,'className','cw-usage-overhead').remove=()=>{throw Error('synthetic cleanup failure');};
  assert.throws(()=>f.nodes.end.dispatch('click'),/synthetic cleanup failure/);
 }
 assert.equal(f.desk.children.length,0);
 for(const value of [team,manager,backup,capability,availability,guide,retainedOption])assert.equal(value.value,'');
 for(const text of [fieldText,optionText,retainedHeading])assert.equal(text.data,'');
 assert.equal(editForm.handlers.get('submit').length,0);stale({preventDefault(){}});assert.equal(guide.value,'');
});
