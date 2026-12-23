import test from 'node:test';
import assert from 'node:assert/strict';
import {mountAdminEntry} from '../site/admin-route.mjs';
import {measureUsagePair,describeUsagePair} from '../site/usage-overhead-view.mjs';
import {analyze} from '../tools/usage-ledger.mjs';

// DOM stand-in tests the lifecycle entry point, including retained detached text.
class Node {
 constructor(tag){this.tag=tag;this.children=[];this.handlers=new Map();this.style={};this.value='';this.checked=false;this.hidden=false;this.attrs={};this.firstChild=null;}
 set textContent(v){for(const c of this.children)c.parent=null;this.children=[];this.firstChild=v?{nodeType:3,data:String(v)}:null;}
 get textContent(){return (this.firstChild?.data??'')+this.children.map(c=>c.textContent).join('');}
 append(...nodes){for(const child of nodes){child.parent=this;this.children.push(child);}}
 prepend(child){child.parent=this;this.children.unshift(child);}
 replaceChildren(...nodes){for(const child of this.children)child.parent=null;this.children=[];this.firstChild=null;this.append(...nodes);}
 remove(){if(this.parent)this.parent.children=this.parent.children.filter(c=>c!==this);this.parent=null;}
 setAttribute(k,v){this.attrs[k]=v;}
 addEventListener(k,f){const list=this.handlers.get(k)??[];list.push(f);this.handlers.set(k,list);}
 removeEventListener(k,f){const list=this.handlers.get(k)??[];this.handlers.set(k,list.filter(x=>x!==f));}
 dispatch(k){const results=[...(this.handlers.get(k)??[])].map(f=>f({preventDefault(){},detail:1}));return results.length===1?results[0]:Promise.all(results);}
 focus(){this.focused=true;}
 reset(){for(const n of walk(this))if(n.tag==='input'||n.tag==='textarea'){n.value='';n.checked=false;}}
 set innerHTML(_){throw Error('unsafe markup');}
}
const walk=n=>[n,...n.children.flatMap(walk)];
const locate=(root,key,val)=>walk(root).find(n=>n[key]===val);
const section=root=>locate(root,'className','cw-usage-overhead');
function fixture(check,pathname='/admin'){
 const nodes=Object.fromEntries(Object.entries({back:'a',form:'form',code:'input',submit:'button',end:'button',status:'p'}).map(([k,v])=>[k,new Node(v)]));
 const desk=new Node('section');desk.hidden=true;
 const host=new Node('main');host.classList=new Set();host.classList.remove=host.classList.delete;
 host.querySelector=s=>s==='[data-private-desk]'?desk:nodes[s.match(/data-admin-(\w+)/)?.[1]];
 const doc=new Node('document');doc.defaultView=new Node('window');doc.createElement=t=>new Node(t);
 doc.getElementById=()=>null;doc.querySelector=()=>host;
 doc.querySelectorAll=()=>[{getAttribute:()=> 'https://www.midasapp.ai/api/site-data/key_1234'}];
 const mounted=mountAdminEntry(doc,new URL('https://fixture.midaslab.app'+pathname),check);
 return {nodes,desk,doc,mounted,signIn:()=>{nodes.code.value='synthetic-only';return nodes.form.dispatch('submit');}};
}
function fill(panel){
 const form=locate(panel,'tag','form'), selects=walk(form).filter(n=>n.tag==='select'), inputs=walk(form).filter(n=>n.tag==='input');
 const live=walk(form).find(n=>n.attrs.role==='status');
 selects.forEach((n,i)=>n.value=i===0?'tokens':i===1?'1':'A');
 let ix=0;
 for(const values of [[0,10,100000,101000,10,10,0],[10,20,101000,102030,10,10,0]]){
   for(const v of values)inputs[ix++].value=String(v);
   for(let i=0;i<3;i++)inputs[ix++].checked=true;
 }
 const stale=form.handlers.get('submit')[0];form.dispatch('submit');
 assert.match(live.textContent,/about 3%/);assert.match(live.textContent,/Repeat with opposite order/);
 return {form,inputs,selects,live,stale,oldResult:live.firstChild};
}
test('manual usage view mounts only for signed-in desk, not rejected or public routes',async()=>{
 const rejected=fixture(async()=>({kind:'rejected'}));await rejected.signIn();
 assert.equal(rejected.desk.hidden,true);assert.equal(section(rejected.desk),undefined);
 const publicPage=fixture(()=>{throw Error('unexpected check');},'/');
 assert.equal(publicPage.mounted,false);assert.equal(section(publicPage.desk),undefined);
 const pending=fixture(async()=>({kind:'accepted',expiresInSeconds:45}));
 assert.equal(section(pending.desk),undefined);await pending.signIn();
 const p=section(pending.desk);assert.ok(p);assert.equal(p.parent.hidden,true);
 locate(pending.desk,'textContent','Usage measurement').dispatch('click');
 assert.equal(p.parent.hidden,false);assert.ok(locate(p,'textContent','Measure CrewWard usage overhead'));
 locate(pending.desk,'textContent','Owner overview').dispatch('click');
 assert.equal(p.parent.hidden,true);
 pending.nodes.end.dispatch('click');assert.equal(section(pending.desk),undefined);
});
for(const ending of ['sign-out','expiry','pagehide'])test('manual usage view scrubs retained fields and result text synchronously on '+ending,async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});
 const f=fixture(async()=>({kind:'accepted',expiresInSeconds:45}));await f.signIn();
 locate(f.desk,'textContent','Usage measurement').dispatch('click');
 const p=section(f.desk);const old=fill(p);
 if(ending==='sign-out')f.nodes.end.dispatch('click');
 else if(ending==='expiry')t.mock.timers.tick(45000);
 else f.doc.defaultView.dispatch('pagehide');
 assert.equal(f.desk.hidden,true);assert.equal(f.desk.children.length,0);
 assert.ok(old.inputs.every(n=>n.type==='checkbox'?!n.checked:n.value===''));
 assert.ok(old.selects.every(n=>n.value===''));assert.equal(old.live.textContent,'');
 assert.equal(old.oldResult.data,'');assert.equal(old.form.handlers.get('submit').length,0);
 old.stale({preventDefault(){}});assert.equal(old.live.textContent,'');
 await f.signIn();
 const fresh=section(f.desk);assert.ok(fresh);assert.notEqual(fresh,p);
 assert.ok(walk(fresh).filter(n=>n.tag==='input'||n.tag==='select').every(n=>n.type==='checkbox'?!n.checked:n.value===''));
 assert.match(fresh.textContent,/Enter a comparable pair to begin/);f.nodes.end.dispatch('click');
});

// Cross-check the manual pair's rounded meter math against the existing ledger.
// These are generated synthetic comparisons, not a measurement of a real account.
test('manual pair agrees with offline CLI math and keeps one-pair interpretation bounded',()=>{
 const base={scenario:'A',profile:'A',cycle:'A',sent:3,matched:3,resends:0,receipt:true,isolated:true,stable:true};
 const iso=m=>new Date(Date.UTC(2026,0,1,0,m)).toISOString();
 const cli=a=>({workload:'a'.repeat(16),profile:'b'.repeat(16),meter:'c'.repeat(16),startCycle:'d'.repeat(16),endCycle:'d'.repeat(16),
  start:iso(a.start),end:iso(a.end),startReading:a.before,endReading:a.after,latencyMs:[1,2,3],receiptVerified:a.receipt,isolated:a.isolated,meterStable:a.stable,
  sent:a.sent,matched:a.matched,resends:a.resends,polls:0,transportRequests:3,reviewRequests:0,otherProviderRequests:0});
 let checked=0;
 for(const metric of ['tokens','used-pp','remaining-pp'])for(const step of metric==='tokens'?[1,10,100]:[.01,.1,1]){
   const max=metric==='tokens'?1e9:100,scale=metric==='tokens'?1:100,remaining=metric==='remaining-pp';
   for(const reversed of [false,true])for(const [D,C] of [[1,1],[2,2],[10,11],[40,40],[41,41],[50,52],[50,55],[100,103],[100,108],[100,95],[1000,1045]]){
     if((D+C)*step>max)continue;
     const round=n=>Math.round(n*scale)/scale;
     const begin=remaining?max:0;
     const mid=round(begin+(remaining?-1:1)*(reversed?C:D)*step);
     const finish=round(mid+(remaining?-1:1)*(reversed?D:C)*step);
     const early={...base,start:0,end:10,before:begin,after:mid},late={...base,start:10,end:20,before:mid,after:finish};
     const direct=reversed?late:early,crew=reversed?early:late;
     const view=measureUsagePair({metric,step,direct,crew});
     const output=analyze({schema:1,provenance:'manual',metric:{unit:metric==='tokens'?'tokens':'usage-pp',direction:remaining?'remaining':'used',step},pairs:[{direct:cli(direct),crew:cli(crew)}]});
     if(!output.observed){assert.equal(view.state,'unknown');continue;}
     assert.equal(view.state,'measured');assert.equal(view.estimatePercent,Math.round(output.observed.estimatePercent));
     assert.ok(view.lowerPercent<=output.observed.quantizationOnlyLowerPercent+1e-6);
     assert.ok(view.upperPercent>=output.observed.quantizationOnlyUpperPercent-1e-6);
     assert.equal(view.relation,{'compatible-with-target':'compatible','above-target':'above',unresolved:'unresolved'}[output.observed.relation]);
     assert.equal(output.verdict,'needs-counterbalanced-repeat');
     assert.match(describeUsagePair(view),/Repeat with opposite order before drawing a conclusion/);checked++;
   }
 }
 assert.ok(checked>100);
});
