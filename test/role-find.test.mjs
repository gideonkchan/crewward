import test from 'node:test';
import assert from 'node:assert/strict';
import {projectRoleFinder} from '../site/role-find.mjs';
import {mountRoleRoster} from '../site/role-roster.mjs';
const roles=new Map([[1,{name:'[Lab] Build / Code',team:'Core Ops',provider:'Codex',capability:'build',availability:'manual-available'}],
 [2,{name:'Review Lead',team:'Core Ops',provider:'Claude',capability:'review',availability:'unknown'}],
 [3,{name:'顧問',team:'Other Team',provider:'Other',capability:'research',availability:'setup-needed'}],
 [4,{name:'Other Reviewer',team:'',provider:'Codex',capability:'review',availability:'unavailable'}]]);
const ids=filters=>projectRoleFinder(roles,filters).rows.map(([id])=>id);
test('role/team query uses normalized labels and intersects explicit provider, capability, availability',()=>{
 assert.deepEqual(ids({query:'ＬＡＢ'}),[1]);assert.deepEqual(ids({query:'build / code'}),[1]);assert.deepEqual(ids({query:'  CORE   OPS '}),[1,2]);
 assert.deepEqual(ids({query:'顧問'}),[3]);assert.deepEqual(ids({query:'core ops',provider:'Claude',capability:'review',availability:'unknown'}),[2]);
 assert.deepEqual(ids({provider:'Codex',availability:'unavailable'}),[4]);assert.deepEqual(ids({query:'core',provider:'Other'}),[]);
 for(const filters of [{provider:'Fake'},{availability:'connected'},{capability:'__proto__'}])assert.deepEqual(ids(filters),[]);
 assert.deepEqual(projectRoleFinder(roles,{query:'no match'}).totals,{unknown:1,'manual-available':1,'setup-needed':1,unavailable:1});
});
class E{
 constructor(tag){this.tag=tag;this.children=[];this.events={};this.style={};this.value='';this.hidden=false;this.firstChild=null;}
 set textContent(v){this.children=[];this.firstChild=v?{nodeType:3,data:String(v)}:null;}
 get textContent(){return (this.firstChild?.data??'')+this.children.map(c=>c.textContent).join('');}
 get childNodes(){return [...(this.firstChild?[this.firstChild]:[]),...this.children];}
 append(...xs){for(const x of xs){x.parent=this;this.children.push(x);}}
 prepend(x){x.parent=this;this.children.unshift(x);}
 replaceChildren(...xs){this.children=[];this.firstChild=null;this.append(...xs);}
 remove(){if(this.parent)this.parent.children=this.parent.children.filter(n=>n!==this);}
 setAttribute(k,v){this[k]=v;}
 addEventListener(k,f){(this.events[k]??=[]).push(f);}
 removeEventListener(k,f){this.events[k]=(this.events[k]??[]).filter(x=>x!==f);}
 focus(){this.focused=true;}
 dispatch(k,event={}){for(const f of this.events[k]??[])f({preventDefault(){},...event});}
}
const walk=n=>[n,...n.children.flatMap(walk)],field=(r,name)=>walk(r).find(n=>n.name==='roster-'+name),button=(r,label)=>walk(r).find(n=>n.tag==='button'&&n.textContent===label),row=(r,label)=>walk(r).find(n=>n.tag==='h4'&&n.textContent===label)?.parent;
const add=(r,label,provider)=>{field(r,'name').value=label;field(r,'provider').value=provider;field(r,'name').parent.parent.dispatch('submit');};
const set=(r,name,value,event='change')=>{field(r,name).value=value;field(r,name).dispatch(event);};
const setup=()=>{const r=new E('main'),dispose=mountRoleRoster(r,{createElement:t=>new E(t)});return {r,dispose};};
test('filters preserve full roster, pending guidance and editor; stale hidden rows scrub and cannot act',()=>{
 const {r,dispose}=setup();add(r,'Builder','Codex');add(r,'Reviewer','Claude');add(r,'Coordinator','Other');
 const old=row(r,'Builder');button(old,'Prepare manual guidance').dispatch('click');const draft=field(r,'guide').value;
 button(old,'Edit recorded details').dispatch('click');field(r,'team').value='Core Ops';field(r,'availability').value='setup-needed';
 const oldHeading=old.children[0].firstChild,stale=button(old,'Remove role');
 set(r,'find-provider','Claude');assert.equal(oldHeading.data,'');stale.dispatch('click');assert.ok(row(r,'Reviewer'));assert.equal(row(r,'Builder'),undefined);
 assert.equal(field(r,'team').value,'Core Ops');assert.equal(field(r,'guide').value,draft);
 field(r,'team').parent.parent.dispatch('submit');assert.ok(field(r,'find').focused);assert.match(r.textContent,/1 setup needed/);
 button(r,'Clear role filters').dispatch('click');assert.ok(row(r,'Builder'));assert.match(r.textContent,/Showing 3 of 3 recorded roles/);
 set(r,'find','core','input');assert.ok(row(r,'Builder'));assert.equal(row(r,'Reviewer'),undefined);
 set(r,'find-availability','unavailable');assert.match(r.textContent,/No matches/);assert.match(r.textContent,/Entire roster \(from your notes, not live verified\): 0 session available; 1 setup needed; 0 unavailable; 2 unknown/);
 const query=field(r,'find'),staleQuery=query.events.input[0],retainedSummary=walk(r).find(n=>n.textContent.startsWith('Entire roster (')).firstChild;
 dispose();assert.equal(query.value,'');assert.equal(retainedSummary.data,'');staleQuery();assert.equal(field(r,'guide').value,'');
});
