import test from 'node:test';
import assert from 'node:assert/strict';
import {encodeRosterBackup,decodeRosterBackup,validateRosterSnapshot,maxRosterBackupBytes} from '../site/role-backup.mjs';
import {mountRoleBackup} from '../site/role-backup-view.mjs';
import {mountAdminEntry} from '../site/admin-route.mjs';

const row=(name,extra={})=>({name,provider:'Codex',team:'',manager:null,backup:null,capability:'unknown',availability:'unknown',...extra});
const snapshot=(roles)=>({schema:1,kind:'crewward-role-roster',roles});
const read=roles=>decodeRosterBackup(JSON.stringify(snapshot(roles)));
const records=[
 row('Fictional Lead',{provider:'Claude',team:'Ops'}),
 row('Research/Exploration',{team:'Fictional Ops',manager:'Fictional Lead',backup:'QA.Review',capability:'research',availability:'manual-available'}),
 row('QA.Review',{provider:'Other',backup:'Research/Exploration',capability:'review',availability:'setup-needed'})];
const encoded=JSON.stringify(snapshot(records));
function internal(){
 return new Map([[101,{...records[0],managerId:null,backupId:null,providerUserId:'PRIVATE_ID',guide:'PRIVATE_GUIDE',task:'PRIVATE_TASK'}],
 [205,{...records[1],managerId:101,backupId:309,message:'PRIVATE_MESSAGE',evidenceUrl:'https://private.invalid/evidence'}],
 [309,{...records[2],managerId:null,backupId:205,credential:'PRIVATE_CREDENTIAL'}]]);
}
test('exact versioned allowlist exports only role metadata and stable exact label references, never internal ids or extra private fields',()=>{
 const result=encodeRosterBackup(internal());assert.equal(result.ok,true);assert.equal(result.count,3);
 assert.deepEqual(JSON.parse(result.text),snapshot(records));assert.deepEqual(decodeRosterBackup(result.text),{ok:true,roles:records});
 assert.doesNotMatch(result.text,/PRIVATE_|https:\/\/|managerId|backupId|providerUserId|"id"/);
 assert.equal(encodeRosterBackup(new Map()).ok,false);
 assert.equal(decodeRosterBackup('garbage').code,'invalid-json');
 assert.equal(read([]).code,'invalid-count');
 assert.equal(decodeRosterBackup(JSON.stringify({...snapshot(records),messages:[]})).code,'invalid-schema');
 for(const extra of ['id','userId','providerId','credential','guide','message','task','evidence','extra'])
  assert.equal(read([{...records[0],[extra]:'PRIVATE_RAW'}]).code,'invalid-role');
 assert.equal(decodeRosterBackup(JSON.stringify({...snapshot(records),schema:2})).code,'invalid-schema');
 assert.equal(decodeRosterBackup(JSON.stringify({...snapshot(records),kind:'crewward-task-backup'})).code,'invalid-schema');
 assert.equal(decodeRosterBackup('{"schema":1,"schema":1,"kind":"crewward-role-roster","roles":[]}').code,'duplicate-key');
 assert.equal(decodeRosterBackup('{"schema":1,"kind":"crewward-role-roster","roles":[{"name":"PRIVATE_RAW","\\u006eame":"Fixture"}]}').code,'duplicate-key');
 assert.equal(decodeRosterBackup(' '.repeat(maxRosterBackupBytes)+encoded).code,'oversize');
});
test('strict labels/categories/relations, duplicate normalized roles, forward exact refs, no self/cyclic manager; mutual backups are nominations only',()=>{
 assert.equal(read(records).ok,true); // Mutual backups are explicit nominations, not a reporting chain.
 for(const bad of [row('https://fixture.invalid/x'),row('ｓｋ-synthetic'),row('Fixture',{team:'example.test'}),
  row('Fixture',{provider:'Fake'}),row('Fixture',{capability:'root'}),row('Fixture',{availability:'connected'}),
  row('Fixture',{capability:{toString:1}}),row(' Fixture '),row('Fixture',{team:' Ops '})])
  assert.equal(read([bad]).code,'invalid-role');
 assert.equal(read([row('Research/Exploration'),row('Research / Exploration')]).code,'duplicate-label');
 assert.equal(read([row('Fixture'),row('Ｆｉｘｔｕｒｅ')]).code,'duplicate-label');
 assert.equal(read([row('A',{manager:'a'}),row('B')]).code,'invalid-reference');
 assert.equal(read([row('A',{manager:'B'}),row('B',{manager:'Missing'})]).code,'invalid-reference');
 assert.equal(read([row('A',{backup:'A'})]).code,'invalid-reference');
 assert.equal(read([row('A',{manager:'A'})]).code,'invalid-reference');
 assert.equal(read([row('A',{manager:'B'}),row('B',{manager:'C'}),row('C',{manager:'A'})]).code,'manager-cycle');
 assert.equal(read([row('A',{manager:'B'}),row('B')]).ok,true);
 const bad=internal();bad.get(205).managerId=999;assert.equal(encodeRosterBackup(bad).code,'invalid-reference');
});
test('bounded 100-role snapshot round-trips long multibyte role/team/relationship labels and rejects 101',()=>{
 const names=Array.from({length:100},(_,i)=>'顧'.repeat(76)+String(i).padStart(3,'0'));
 const roles=new Map(names.map((name,i)=>[i+1,{name,provider:'Codex',team:'團'.repeat(80),
  managerId:i?i:null,backupId:i===99?1:i+2,capability:'unknown',availability:'unknown'}]));
 const result=encodeRosterBackup(roles);assert.equal(result.ok,true);assert.equal(result.count,100);
 assert.ok(new TextEncoder().encode(result.text).length<maxRosterBackupBytes);
 assert.equal(decodeRosterBackup(result.text).roles.length,100);
 assert.equal(read([...names.map(name=>row(name)),row('Overflow')]).code,'invalid-count');
});
class Node{
 constructor(tag){this.tag=tag;this.children=[];this.handlers=new Map();this.style={};this._value='';this.checked=false;this.hidden=false;this.attrs={};this.firstChild=null;this.files=[];}
 set value(v){this._value=v;if(this.type==='file'&&v==='')this.files=[];}
 get value(){return this._value;}
 set textContent(v){for(const c of this.children)c.parent=null;this.children=[];this.firstChild=v?{nodeType:3,data:String(v)}:null;}
 get textContent(){return (this.firstChild?.data??'')+this.children.map(c=>c.textContent).join('');}
 get childNodes(){return [...(this.firstChild?[this.firstChild]:[]),...this.children];}
 append(...nodes){for(const child of nodes){child.parent=this;this.children.push(child);}}
 prepend(child){child.parent=this;this.children.unshift(child);}
 replaceChildren(...nodes){for(const child of this.children)child.parent=null;this.children=[];this.firstChild=null;this.append(...nodes);}
 remove(){if(this.parent)this.parent.children=this.parent.children.filter(c=>c!==this);this.parent=null;}
 setAttribute(k,v){this.attrs[k]=v;this[k]=v;}
 removeAttribute(k){delete this.attrs[k];delete this[k];}
 addEventListener(k,f){const list=this.handlers.get(k)??[];list.push(f);this.handlers.set(k,list);}
 removeEventListener(k,f){const list=this.handlers.get(k)??[];this.handlers.set(k,list.filter(x=>x!==f));}
 dispatch(k){const results=[...(this.handlers.get(k)??[])].map(f=>f({preventDefault(){},detail:1}));return results.length===1?results[0]:Promise.all(results);}
 focus(){this.focused=true;}
 reset(){for(const n of walk(this))if(n.tag==='input'||n.tag==='textarea')n.value='';}
 set innerHTML(_){throw Error('unsafe markup');}
}
const walk=n=>[n,...n.children.flatMap(walk)];
const find=(r,k,v)=>walk(r).find(n=>n[k]===v);
const button=(r,text)=>walk(r).find(n=>n.tag==='button'&&n.textContent===text);
const field=(r,name)=>find(r,'name','roster-'+name);
const panel=r=>walk(r).find(n=>n.tag==='summary'&&n.textContent==='Back up and restore recorded role roster').parent;
const confirm=r=>button(panel(r),'Confirm roster restore');
const raw=r=>field(r,'backup-paste');
const paste=(r,text)=>{raw(r).value=text;raw(r).dispatch('input');};
const review=r=>raw(r).parent.parent.dispatch('submit');
const roleRow=(r,name)=>walk(r).find(n=>n.tag==='h4'&&n.textContent===name)?.parent;
const countRoles=r=>walk(r).filter(n=>n.className==='cw-role-row').length;
const add=(r,name,provider='Codex')=>{field(r,'name').value=name;field(r,'provider').value=provider;field(r,'name').parent.parent.dispatch('submit');};
test('manual backup prepares explicit unencrypted local file, stale export revoke/clear, empty-only review and atomic confirmation',async()=>{
 const root=new Node('root'),doc={createElement:t=>new Node(t)};
 let current=internal(),restores=0;
 const view=mountRoleBackup(root,doc,{roles:()=>current,restore:list=>{restores++;return list.length===3;}});
 button(root,'Prepare roster backup').dispatch('click');
 const output=field(root,'backup-output'),link=find(root,'textContent','Download role roster backup');
 assert.deepEqual(JSON.parse(output.value),snapshot(records));assert.match(link.href,/^blob:/);const blobLink=link.href;
 assert.match(root.textContent,/Not encrypted: keep it private/);
 paste(root,encoded);review(root);assert.equal(confirm(root).disabled,true);confirm(root).dispatch('click');assert.equal(restores,0);
 // Even valid file is not read when the roster isn't empty.
 let reads=0;const file=field(root,'backup-file');file.value='fixture.json';file.files=[{size:encoded.length,text:async()=>{reads++;return encoded;}}];
 await file.dispatch('change');assert.equal(reads,0);assert.match(root.textContent,/Restore requires an empty role roster/);
 current=new Map();view.invalidate();assert.equal(output.value,'');assert.equal(link.href,undefined);
 await assert.rejects(fetch(blobLink)); // Local revoked blob URL, no web or service request.
 paste(root,'{"schema":1,"kind":"crewward-role-roster","roles":[{"PRIVATE_RAW":"PRIVATE_TOKEN_VALUE"}]}');
 review(root);assert.equal(confirm(root).disabled,true);assert.doesNotMatch(root.textContent,/PRIVATE_RAW|PRIVATE_TOKEN_VALUE/);
 paste(root,encoded);review(root);assert.equal(restores,0);assert.equal(confirm(root).disabled,false);
 const old=walk(root).find(n=>n.tag==='h4'&&n.textContent==='Research/Exploration — Codex').firstChild;
 raw(root).value=encoded+' ';confirm(root).dispatch('click');assert.equal(restores,0);assert.equal(old.data,'');
 paste(root,encoded);review(root);current.set(1,{name:'Unexpected'});confirm(root).dispatch('click');assert.equal(restores,0);
 current=new Map();view.invalidate();paste(root,encoded);review(root);confirm(root).dispatch('click');
 assert.equal(restores,1);assert.equal(raw(root).value,'');assert.equal(confirm(root).disabled,true);view.dispose();
});
test('local file selection validates whole file before preview; oversized/invalid not echoed, late file reads cannot overwrite newer paste or disposed view',async()=>{
 const root=new Node('root'),doc={createElement:t=>new Node(t)},view=mountRoleBackup(root,doc,{roles:()=>new Map(),restore:()=>true}),file=field(root,'backup-file');
 let reads=0;
 const select=(text,size=text.length)=>{file.value='fixture.json';file.files=[{size,text:async()=>{reads++;return text;}}];return file.dispatch('change');};
 await select(encoded,maxRosterBackupBytes+1);assert.equal(reads,0);assert.match(root.textContent,/exceeds the 128 KiB/);
 await select('{"PRIVATE_RAW":"SECRET_VALUE"}');assert.equal(reads,1);assert.doesNotMatch(root.textContent,/PRIVATE_RAW|SECRET_VALUE/);
 await select(encoded);assert.equal(raw(root).value,'');assert.equal(confirm(root).disabled,true);assert.match(root.textContent,/Valid roster file loaded locally/);
 review(root);assert.equal(confirm(root).disabled,false);assert.match(root.textContent,/3 valid recorded roles/);
 file.files=[{size:encoded.length,text:async()=>encoded}];confirm(root).dispatch('click');assert.equal(confirm(root).disabled,true);assert.match(root.textContent,/Backup changed/);
 let resolve;file.value='slow.json';file.files=[{size:encoded.length,text:()=>new Promise(r=>{resolve=r;})}];
 const stale=file.dispatch('change');paste(root,encoded);resolve('{"PRIVATE_RAW":"late"}');await stale;
 assert.equal(raw(root).value,encoded);review(root);assert.equal(confirm(root).disabled,false);
 let later;file.value='slow.json';file.files=[{size:encoded.length,text:()=>new Promise(r=>{later=r;})}];
 const late=file.dispatch('change');view.dispose();later(encoded);await late;
 assert.equal(raw(root).value,'');assert.equal(file.value,'');assert.equal(confirm(root).disabled,true);assert.doesNotMatch(root.textContent,/Fictional Lead —/);
});
function fixture(verify){
 const nodes=Object.fromEntries(Object.entries({back:'a',form:'form',code:'input',submit:'button',end:'button',status:'p'}).map(([k,v])=>[k,new Node(v)]));
 const desk=new Node('section');desk.hidden=true;
 const host=new Node('main');host.classList=new Set();host.classList.remove=host.classList.delete;
 host.querySelector=s=>s==='[data-private-desk]'?desk:nodes[s.match(/data-admin-(\w+)/)?.[1]];
 const doc=new Node('document');doc.defaultView=new Node('window');doc.defaultView.performance={now:()=>Date.now()};
 doc.createElement=t=>new Node(t);doc.getElementById=()=>null;doc.querySelector=()=>host;
 doc.querySelectorAll=()=>[{getAttribute:()=> 'https://www.midasapp.ai/api/site-data/fixture_key'}];
 mountAdminEntry(doc,new URL('https://fixture.midaslab.app/admin/'),verify);
 return {nodes,desk,doc,signIn:()=>{nodes.code.value='synthetic';return nodes.form.dispatch('submit');}};
}
test('signed-in role backup round-trip restores recorded details only, exact refs, no guidance/tasks/verified status; remove target clears references',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});
 const f=fixture(async()=>({kind:'accepted',expiresInSeconds:600}));await f.signIn();
 button(f.desk,'Connections').dispatch('click');paste(f.desk,encoded);review(f.desk);assert.equal(countRoles(f.desk),0);
 confirm(f.desk).dispatch('click');assert.equal(countRoles(f.desk),3);
 const r=roleRow(f.desk,'Research/Exploration');assert.match(r.textContent,/Recorded manager: Fictional Lead/);
 assert.match(r.textContent,/Recorded backup: QA.Review/);assert.match(r.textContent,/Research \/ exploration/);assert.match(r.textContent,/not live verified/);
 assert.match(r.textContent,/Manual only \/ not connected/);
 button(r,'Prepare manual guidance').dispatch('click');assert.match(field(f.desk,'guide').value,/Research\/Exploration/);
 button(f.desk,'Start from scratch').dispatch('click');find(f.desk,'name','title').value='Private fixture task';find(f.desk,'name','owner').value='Private task owner';
 find(f.desk,'name','doneWhen').value='Proof';find(f.desk,'name','title').parent.parent.dispatch('submit');
 button(f.desk,'Connections').dispatch('click');button(f.desk,'Prepare roster backup').dispatch('click');
 const output=field(f.desk,'backup-output'),backupText=output.value;
 assert.deepEqual(JSON.parse(backupText),snapshot(records));assert.doesNotMatch(backupText,/Private fixture task|Private task owner|MANUAL ROLE SETUP/);
 f.nodes.end.dispatch('click');assert.equal(output.value,'');await f.signIn();assert.equal(countRoles(f.desk),0);
 button(f.desk,'Connections').dispatch('click');paste(f.desk,backupText);review(f.desk);assert.equal(countRoles(f.desk),0);confirm(f.desk).dispatch('click');
 assert.equal(countRoles(f.desk),3);assert.equal(field(f.desk,'guide').value,'');
 assert.equal(walk(f.desk).some(n=>n.tag==='h4'&&n.textContent==='Private fixture task'),false);
 button(roleRow(f.desk,'Fictional Lead'),'Remove role').dispatch('click');
 assert.match(roleRow(f.desk,'Research/Exploration').textContent,/Recorded manager: Not recorded \/ unknown/);
 f.nodes.end.dispatch('click');
});
for(const ending of ['signout','expiry','pagehide','other-disposer-failure'])test('signed-in reviewed restore raw Text/inputs and prepared export scrub on '+ending,async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});
 for(const exporting of [false,true]){
  const f=fixture(async()=>({kind:'accepted',expiresInSeconds:45}));await f.signIn();button(f.desk,'Connections').dispatch('click');
  if(exporting){add(f.desk,'Fictional role');button(f.desk,'Prepare roster backup').dispatch('click');}
  else{paste(f.desk,encoded);review(f.desk);}
  const oldRaw=raw(f.desk),oldOutput=field(f.desk,'backup-output'),oldFile=field(f.desk,'backup-file'),oldConfirm=confirm(f.desk);
  const oldLink=find(f.desk,'textContent','Download role roster backup'),url=oldLink.href;
  const retained=exporting?null:walk(panel(f.desk)).find(n=>n.tag==='h4'&&n.textContent==='Research/Exploration — Codex').firstChild;
  const late=oldConfirm.handlers.get('click')[0];
  if(ending==='signout')f.nodes.end.dispatch('click');else if(ending==='expiry')t.mock.timers.tick(45000);else if(ending==='pagehide')f.doc.defaultView.dispatch('pagehide');
  else {find(f.desk,'className','cw-usage-overhead').remove=()=>{throw Error('synthetic cleanup failure');};assert.throws(()=>f.nodes.end.dispatch('click'),/synthetic cleanup failure/);}
  assert.equal(f.desk.children.length,0);assert.equal(oldRaw.value,'');assert.equal(oldOutput.value,'');assert.equal(oldFile.value,'');assert.equal(oldConfirm.disabled,true);
  if(retained)assert.equal(retained.data,'');if(url)await assert.rejects(fetch(url));
  late({preventDefault(){}});assert.equal(f.desk.children.length,0);
 }
});
