import test from 'node:test';
import assert from 'node:assert/strict';
import {parseRoleImport,mountRoleImport,MAX_IMPORT_CHARS,MAX_IMPORT_LINES} from '../site/role-import.mjs';
import {MAX_ROLES} from '../site/role-labels.mjs';
import {mountAdminEntry} from '../site/admin-route.mjs';

const oversized=' '.repeat(MAX_IMPORT_CHARS-'Fixture,Codex'.length)+'Fixture,Codex\nOther,Other';
const batch=(count,start=1)=>Array.from({length:count},(_,i)=>'Fixture role '+(start+i)+'\t'+['Codex','Claude','Other'][i%3]).join('\n');
test('bounded exact TSV/comma parsing supports 50 established roles and 100 total, no writes or aliases',()=>{
 assert.equal(MAX_ROLES,100);
 const text='Role name\tProvider\r\n'+batch(50)+'\n\n';
 const r=parseRoleImport(text);
 assert.equal(r.ready,true);assert.equal(r.valid.length,50);assert.equal(r.valid[0].line,2);assert.equal(r.remaining,100);assert.equal(r.overflow,0);
 assert.deepEqual(parseRoleImport('Role name,Provider\n[Team] Reviewer, Claude\n顧問\tOther').valid.map(({name,provider})=>({name,provider})),[
 {name:'[Team] Reviewer',provider:'Claude'},{name:'顧問',provider:'Other'}]);
 assert.equal(parseRoleImport('Research/Exploration,Codex\nQA / Review,Claude\nQA.Review,Other\nDev.Ops,Codex').ready,true);
 assert.equal(parseRoleImport(batch(100)).ready,true);assert.equal(parseRoleImport(batch(101)).overflow,1);
 assert.equal(parseRoleImport(batch(101)).ready,false);
 const hasOne=parseRoleImport(batch(100),['Existing']);assert.equal(hasOne.remaining,99);assert.equal(hasOne.overflow,1);assert.equal(hasOne.ready,false);
 assert.equal(parseRoleImport(batch(99),['Existing']).ready,true);
 assert.equal(parseRoleImport('',[]).issues[0].kind,'invalid-empty');
 assert.equal(parseRoleImport('Role name,Provider').issues[0].kind,'invalid-empty');
 assert.equal(parseRoleImport('X'.repeat(MAX_IMPORT_CHARS+1)).issues[0].kind,'invalid-size');
 assert.equal(parseRoleImport(oversized.slice(0,MAX_IMPORT_CHARS)).ready,true); // A silently truncated prefix would otherwise be valid.
 assert.equal(parseRoleImport(oversized).issues[0].kind,'invalid-size');assert.equal(parseRoleImport(oversized).valid.length,0);
 assert.equal(parseRoleImport('\n'.repeat(MAX_IMPORT_LINES)+'A,Codex').issues[0].kind,'invalid-lines');
});
test('duplicates, invalid provider/columns and credential/link-like rows block whole import; errors never echo raw rejected data',()=>{
 const existing=['[Team] Reviewer'];
 const s=['[team]  reviewer,Codex','Fixture A,Claude','Ｆｉｘｔｕｒｅ A,Other','example.test,Codex','https://private.invalid/path,Claude',
  'user@example.test,Other','gho_syntheticToken,Codex','AKIASYNTHETICABCDEFGH,Codex','sk-synthetic,Other','Task key coordinator,Other',
  'Third Column,Codex,extra','Damaged\tCodex,Other','Wrong provider,codex','Missing delimiter'].join('\n');
 const r=parseRoleImport(s,existing);
 assert.equal(r.ready,false);assert.deepEqual(r.valid.map(x=>x.name),['Fixture A','Task key coordinator']);
 assert.deepEqual(r.issues.map(i=>i.kind),['duplicate-existing','duplicate-input','invalid-label','invalid-label','invalid-label','invalid-label',
  'invalid-label','invalid-label','invalid-columns','invalid-columns','invalid-provider','invalid-columns']);
 assert.doesNotMatch(JSON.stringify(r),/private\.invalid|example\.test|gho_syntheticToken|AKIA|sk-synthetic|Wrong provider|Missing delimiter/);
 assert.equal(parseRoleImport('Fixture,Other\nfixture,Codex').ready,false);
 assert.equal(parseRoleImport('Fixture,Codex\nOther,External').ready,false);
 assert.equal(parseRoleImport('Fixture,Claude', ['Ｆｉｘｔｕｒｅ']).issues[0].kind,'duplicate-existing');
 assert.equal(parseRoleImport('Research / Exploration,Codex',['Research/Exploration']).issues[0].kind,'duplicate-existing');
 for(const label of ['ｓｋ-synthetic','ｅｘａｍｐｌｅ.test','Bearer synthetic-token','//example.test','Research//Exploration','/Research','Research/','../role','Research/../Other','Role/sk-synthetic','example.xyz','EXAMPLE.XYZ','example.foo/path']){
  const screened=parseRoleImport(label+',Other');assert.equal(screened.issues[0].kind,'invalid-label');assert.equal(screened.ready,false);assert.ok(!JSON.stringify(screened).includes(label));
 }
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
const button=(r,text)=>walk(r).find(n=>n.tag==='button'&&n.textContent===text);
const input=r=>find(r,'name','roster-bulk-input');
const area=r=>walk(r).find(n=>n.tag==='summary'&&n.textContent==='Import existing roles in bulk').parent;
const preview=r=>input(r).parent.parent.dispatch('submit');
const confirm=r=>button(area(r),'Confirm import');
const paste=(r,text)=>{input(r).value=text;input(r).dispatch('input');};
const line=(r,text)=>walk(r).find(n=>n.tag==='li'&&n.textContent===text);
const row=(r,label)=>walk(r).find(n=>n.tag==='h4'&&n.textContent===label)?.parent;
const field=(r,key)=>find(r,'name','roster-'+key);
const roleCount=r=>walk(r).filter(n=>n.className==='cw-role-row').length;
const addManual=(r,label,provider='Codex')=>{field(r,'name').value=label;field(r,'provider').value=provider;field(r,'name').parent.parent.dispatch('submit');};
test('review-only view blocks invalid rows and stale source/roster; no partial commit, retained review text scrubbed',()=>{
 const root=new Node('main'),doc={createElement:t=>new Node(t)},names=['Existing'],commits=[];
 const view=mountRoleImport(root,doc,{existingNames:()=>names.slice(),commit:entries=>{commits.push(entries);names.push(...entries.map(x=>x.name));return true;}});
 assert.equal(input(root).maxLength,undefined);paste(root,oversized);assert.equal(input(root).value,oversized);
 assert.match(area(root).textContent,/exceeds 16000 characters/);preview(root);assert.equal(confirm(root).disabled,true);confirm(root).dispatch('click');assert.equal(commits.length,0);
 paste(root,'Fixture A,Codex\nhttps://private.invalid/secret,Other\nExisting,Claude');preview(root);
 assert.match(area(root).textContent,/1 valid new roles · 1 invalid · 1 duplicate · 99 places left of 100/);
 assert.doesNotMatch(area(root).textContent,/private\.invalid/);assert.equal(confirm(root).disabled,true);
 confirm(root).dispatch('click');assert.equal(commits.length,0);
 const oldLabel=line(root,'Row 1: Fixture A — Codex').firstChild;
 paste(root,'Fixture A,Codex\nFixture B,Other');assert.equal(oldLabel.data,'');assert.equal(confirm(root).disabled,true);
 preview(root);assert.equal(commits.length,0);assert.equal(confirm(root).disabled,false);
 input(root).value='Fixture C,Codex';confirm(root).dispatch('click');assert.equal(commits.length,0);assert.match(area(root).textContent,/List or roster changed/);
 paste(root,'Fixture A,Codex');preview(root);names.push('Unrelated');confirm(root).dispatch('click');assert.equal(commits.length,0);
 paste(root,'Fixture A,Codex\nFixture B,Claude');preview(root);
 const finalText=line(root,'Row 2: Fixture B — Claude').firstChild;
 confirm(root).dispatch('click');assert.equal(commits.length,1);assert.deepEqual(commits[0].map(x=>x.name),['Fixture A','Fixture B']);
 assert.equal(input(root).value,'');assert.equal(finalText.data,'');assert.equal(confirm(root).disabled,true);
 paste(root,'Fixture C,Other');preview(root);view.invalidate();assert.equal(confirm(root).disabled,true);
 button(area(root),'Clear role import').dispatch('click');assert.equal(input(root).value,'');
 const stale=confirm(root).handlers.get('click')[0];view.dispose();stale({preventDefault(){}});assert.equal(commits.length,1);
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
test('actual signed-in roster imports 50 only after confirmation, preserves existing roles and unknown metadata, reaches cap100 without rollover',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});
 const f=fixture(async()=>({kind:'accepted',expiresInSeconds:600}));await f.signIn();
 const desk=f.desk;button(desk,'Connections').dispatch('click');addManual(desk,'Existing','Other');
 paste(desk,batch(50));preview(desk);assert.equal(roleCount(desk),1);assert.match(area(desk).textContent,/50 valid new roles · 0 invalid · 0 duplicate · 99 places left/);
 confirm(desk).dispatch('click');assert.equal(roleCount(desk),51);assert.equal(input(desk).value,'');
 assert.match(row(desk,'Existing').textContent,/Other — Manual only \/ not connected/);
 assert.match(row(desk,'Fixture role 1').textContent,/Recorded manager: Not recorded \/ unknown/);
 assert.match(row(desk,'Fixture role 1').textContent,/Recorded provider session availability: Not recorded \/ unknown \(not live verified\)/);
 button(row(desk,'Fixture role 1'),'Edit recorded details').dispatch('click');const manager=field(desk,'manager');
 assert.ok(walk(manager).some(n=>n.tag==='option'&&n.textContent==='Existing'));
 button(desk,'Cancel role details').dispatch('click');
 paste(desk,'Existing,Codex\nNever added,Claude');preview(desk);confirm(desk).dispatch('click');assert.equal(roleCount(desk),51);
 assert.match(row(desk,'Existing').textContent,/Other — Manual only \/ not connected/);assert.equal(row(desk,'Never added'),undefined);
 paste(desk,batch(49,51));preview(desk);confirm(desk).dispatch('click');assert.equal(roleCount(desk),100);assert.equal(button(desk,'Add manual role').disabled,true);
 paste(desk,'Extra,Other');preview(desk);assert.match(area(desk).textContent,/0 places left of 100 · 1 above capacity/);confirm(desk).dispatch('click');assert.equal(roleCount(desk),100);
 button(desk,'Start from scratch').dispatch('click');
 find(desk,'name','title').value='Fixture task';find(desk,'name','owner').value='Task owner';find(desk,'name','doneWhen').value='Proof';
 find(desk,'name','title').parent.parent.dispatch('submit');button(desk,'Prepare backup').dispatch('click');
 const backup=walk(desk).find(n=>n.tag==='textarea'&&n.value.includes('Fixture task'));
 assert.ok(backup);assert.doesNotMatch(backup.value,/Fixture role|Existing|roster-bulk/i);
 f.nodes.end.dispatch('click');
});
test('actual roster mutation invalidates eligible review; explicit re-review required, no overwrite',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});
 const f=fixture(async()=>({kind:'accepted',expiresInSeconds:45}));await f.signIn();button(f.desk,'Connections').dispatch('click');
 paste(f.desk,'Fixture A,Codex');preview(f.desk);assert.equal(confirm(f.desk).disabled,false);
 const old=line(f.desk,'Row 1: Fixture A — Codex').firstChild;
 addManual(f.desk,'Fixture A','Other');assert.equal(old.data,'');assert.equal(confirm(f.desk).disabled,true);
 confirm(f.desk).dispatch('click');assert.equal(roleCount(f.desk),1);assert.match(row(f.desk,'Fixture A').textContent,/Other — Manual only/);
 preview(f.desk);assert.match(area(f.desk).textContent,/duplicate/);confirm(f.desk).dispatch('click');assert.equal(roleCount(f.desk),1);
 f.nodes.end.dispatch('click');
});
for(const ending of ['signout','expiry','pagehide','other-disposer-failure'])test('signed-in bulk draft and retained review text scrub on '+ending,async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});
 const f=fixture(async()=>({kind:'accepted',expiresInSeconds:45}));await f.signIn();button(f.desk,'Connections').dispatch('click');
 paste(f.desk,'Fixture A,Codex\nhttps://fixture.invalid/secret,Other');preview(f.desk);
 const oldText=line(f.desk,'Row 1: Fixture A — Codex').firstChild,oldInput=input(f.desk),oldConfirm=confirm(f.desk),stale=oldConfirm.handlers.get('click')[0];
 assert.equal(roleCount(f.desk),0);assert.equal(oldConfirm.disabled,true);
 if(ending==='signout')f.nodes.end.dispatch('click');else if(ending==='expiry')t.mock.timers.tick(45000);else if(ending==='pagehide')f.doc.defaultView.dispatch('pagehide');
 else {find(f.desk,'className','cw-usage-overhead').remove=()=>{throw Error('synthetic cleanup failure');};assert.throws(()=>f.nodes.end.dispatch('click'),/synthetic cleanup failure/);}
 assert.equal(f.desk.children.length,0);assert.equal(oldText.data,'');assert.equal(oldInput.value,'');assert.equal(oldConfirm.disabled,true);
 stale({preventDefault(){}});assert.equal(f.desk.children.length,0);
});
