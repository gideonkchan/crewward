import test from 'node:test';
import assert from 'node:assert/strict';
import {mountRoleRoster,manualRoleGuide} from '../site/role-roster.mjs';
import {mountPrivateDesk} from '../site/private-desk.mjs';
class E {
 constructor(tag){this.tag=tag;this.children=[];this.events={};this.style={};this.value='';this.hidden=false;this.textContent='';}
 append(...xs){for(const x of xs){x.parent=this;this.children.push(x);}}
 prepend(x){x.parent=this;this.children.unshift(x);}
 replaceChildren(...xs){this.children=[];this.append(...xs);}
 remove(){if(this.parent)this.parent.children=this.parent.children.filter(n=>n!==this);}
 setAttribute(k,v){this[k]=v;}
 addEventListener(k,f){(this.events[k]??=[]).push(f);}
 removeEventListener(k,f){this.events[k]=(this.events[k]??[]).filter(x=>x!==f);}
 focus(){this.focused=true;}
 select(){this.selected=true;}
 reset(){for(const n of walk(this))if(n.tag==='input'||n.tag==='textarea')n.value='';}
 dispatch(k,event={}){for(const f of this.events[k]??[])f({preventDefault(){},...event});}
}
const walk=n=>[n,...n.children.flatMap(walk)];
const find=(r,k,v)=>walk(r).find(n=>n[k]===v);
const doc=()=>{const d=new E('doc');d.createElement=t=>new E(t);return d;};
const control=(r,s)=>find(r,'textContent',s);
function fixture(){
 const root=new E('main'),end=mountRoleRoster(root,doc());
 return {root,end,name:find(root,'name','roster-name'),provider:find(root,'name','roster-provider'),out:find(root,'name','roster-guide')};
}
function add(q,label,p='Codex'){
 q.name.value=label;q.provider.value=p;q.name.parent.parent.dispatch('submit');
}
function role(q,label){
 return control(q.root,label)?.parent;
}
test('manual provider labels and exact role guidance only after explicit choice',()=>{
 const q=fixture();
 assert.equal(q.out.value,'');assert.ok(control(q.root,'0 of 100 manual roles recorded.'));
 add(q,'[Lab] Codex Manager','Codex');add(q,'[Lab] CA','Claude');add(q,'Muse','Other');
 assert.ok(control(q.root,'3 of 100 manual roles recorded.'));
 assert.equal(q.name.value,'');assert.equal(q.provider.value,'');assert.equal(q.out.value,'');
 for(const [label,provider] of [['[Lab] Codex Manager','Codex'],['[Lab] CA','Claude'],['Muse','Other']]){
  const row=role(q,label),btn=control(row,'Prepare manual guidance');
  assert.equal(btn['aria-describedby'],control(row,label).id);
  assert.ok(control(row,provider+' — Manual only / not connected'));
  btn.dispatch('click');assert.equal(q.out.value,manualRoleGuide(label,provider));
  assert.match(q.out.value,/NOT CONNECTED OR SENT/);
  for(const other of ['[Lab] Codex Manager','[Lab] CA','Muse'])if(other!==label)assert.ok(!q.out.value.includes(other));
 }
 control(q.root,'Select guidance text').dispatch('click');assert.ok(q.out.selected);
 control(q.root,'Clear guidance').dispatch('click',{detail:0});assert.equal(q.out.value,'');
 assert.ok(q.name.focused);
});
test('duplicate labels are refused, invalid providers/addresses/URLs/token-like labels are not recorded',()=>{
 const q=fixture();
 add(q,'[Lab] Codex Manager');
 for(const v of ['[lab] codex manager','  [Lab]  Codex Manager  ','https://evil.test','example.com','user@example.test','ghp_123abc','sk-abc','www.site.test','<script>'])add(q,v);
 add(q,'Different','External URL');
 assert.ok(control(q.root,'1 of 100 manual roles recorded.'));
 assert.equal(q.out.value,'');
 add(q,'顧問','Other');assert.ok(role(q,'顧問'));
 add(q,'Research/Exploration','Codex');assert.ok(role(q,'Research/Exploration'));
 add(q,'QA.Review','Claude');assert.ok(role(q,'QA.Review'));
 for(const invalid of ['//example.test','Research//Exploration','/Research','Research/','../role','example.foo/path']){add(q,invalid);assert.equal(role(q,invalid),undefined);}
});
test('limit, remove invalidates only relevant guide, stale row handlers and retained fields are scrubbed',()=>{
 const q=fixture();
 for(let i=1;i<=100;i++)add(q,'Role '+i);
 add(q,'Role 101');assert.ok(control(q.root,'100 of 100 manual roles recorded.'));assert.equal(role(q,'Role 101'),undefined);
 const old=role(q,'Role 2'),oldButton=control(old,'Prepare manual guidance'),oldHeading=control(old,'Role 2');
 control(role(q,'Role 1'),'Prepare manual guidance').dispatch('click');const draft=q.out.value;
 control(role(q,'Role 3'),'Remove role').dispatch('click');
 assert.equal(q.out.value,draft);assert.equal(oldHeading.textContent,'');oldButton.dispatch('click');assert.equal(q.out.value,draft);
 control(role(q,'Role 1'),'Remove role').dispatch('click',{detail:0});assert.equal(q.out.value,'');assert.ok(q.name.focused);
 const currentHeading=control(q.root,'Role 2'),staleBtn=control(currentHeading.parent,'Prepare manual guidance');
 q.name.value='Unsubmitted label';q.provider.value='Other';
 q.end();assert.equal(currentHeading.textContent,'');assert.equal(q.name.value,'');assert.equal(q.provider.value,'');assert.equal(q.out.value,'');
 staleBtn.dispatch('click');assert.equal(q.out.value,'');
});
test('signed-in roster is distinct from task and meeting flows and scrubs on end',()=>{
 const root=new E('main'),end=mountPrivateDesk(root,doc());
 control(root,'Bring your team').dispatch('click');const get=n=>find(root,'name',n);
 get('title').value='Private Task';get('owner').value='Private Owner';get('doneWhen').value='Private Condition';get('title').parent.parent.dispatch('submit');
 control(root,'Connections').dispatch('click');
 const q={root,name:get('roster-name'),provider:get('roster-provider'),out:get('roster-guide')};
 add(q,'[Lab] Manager');control(role(q,'[Lab] Manager'),'Prepare manual guidance').dispatch('click');
 assert.match(q.out.value,/\[Lab\] Manager/);assert.doesNotMatch(q.out.value,/Private Task|Private Owner|Private Condition/);
 assert.ok(control(root,'Codex Manager: not connected here yet.'));
 end();assert.equal(q.out.value,'');assert.equal(root.children.length,0);
});
