import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzeUsageSeries,describeUsageSeries,mountUsageOverheadView} from '../site/usage-overhead-view.mjs';
import {MAX_USAGE_SERIES_PAIRS,inspectUsagePair,usageSeriesCohort} from '../site/usage-measurement.mjs';
import {analyze} from '../tools/usage-ledger.mjs';

const defaults={scenario:'A',profile:'A',cycle:'A',sent:10,matched:10,resends:0,receipt:true,isolated:true,stable:true};
function pair({minute=0,reading=100000,D=1000,C=1030,reverse=false,metric='tokens',step=1,d={},c={}}={}){
 const sign=metric==='remaining-pp'?-1:1;
 const n=v=>Math.round(v*100)/100;
 const first=reverse?C:D,second=reverse?D:C;
 const middle=n(reading+sign*first),finish=n(middle+sign*second);
 const early={...defaults,start:minute,end:minute+10,before:reading,after:middle};
 const late={...defaults,start:minute+10,end:minute+20,before:middle,after:finish};
 return {metric,step,direct:{...(reverse?late:early),...d},crew:{...(reverse?early:late),...c}};
}
const a=pair(),b=pair({minute:20,reading:102030,reverse:true});
test('one order never gives a series target verdict; a matched opposite-order repeat uses exact aggregate bounds',()=>{
 const one=analyzeUsageSeries([a]);assert.equal(one.verdict,'needs-counterbalance');
 assert.match(describeUsageSeries(one),/No target verdict/);
 const same=analyzeUsageSeries([a,pair({minute:20,reading:102030})]);assert.equal(same.verdict,'needs-counterbalance');
 const series=analyzeUsageSeries([a,b]);assert.equal(series.state,'measured');assert.equal(series.verdict,'compatible');
 assert.equal(series.directTotal,2000);assert.equal(series.crewTotal,2060);assert.equal(series.errorPerRoute,2);
 assert.equal(series.eligiblePairs,2);assert.equal(series.matchedPerRoute,20);
 assert.equal(series.estimatePercent,3);assert.equal(series.lowerPercent,2);assert.equal(series.upperPercent,4);
 assert.match(describeUsageSeries(series),/direct 2000 tokens, CrewWard 2060 tokens/);
 assert.match(describeUsageSeries(series),/Manua[l] attestations only/);
 assert.equal(analyzeUsageSeries([b,a]).verdict,'compatible','record order need not match wall order');
});
test('threshold uses conservative bounds rather than rounded 5%; coarse weekly percentage meter remains unresolved with precision warning',()=>{
 const x=pair({C:1050}),y=pair({minute:20,reading:102050,C:1050,reverse:true});
 const at=analyzeUsageSeries([x,y]);assert.equal(at.estimatePercent,5);assert.equal(at.verdict,'unresolved');
 const over=analyzeUsageSeries([pair({C:1070}),pair({minute:20,reading:102070,C:1070,reverse:true})]);
 assert.equal(over.verdict,'above');
 const p=pair({reading:100,D:10,C:10,metric:'remaining-pp',step:1});
 const q=pair({reading:80,D:10,C:10,metric:'remaining-pp',step:1,minute:20,reverse:true});
 const coarse=analyzeUsageSeries([p,q]);assert.equal(coarse.verdict,'unresolved');
 assert.equal(coarse.directTotal,20);assert.equal(coarse.errorPerRoute,2);
 assert.equal(coarse.directNeededAtZeroDifference,82);assert.equal(coarse.zeroDifferenceCannotFit,true);
 assert.match(describeUsageSeries(coarse),/would exceed one 100-point cycle/);
 assert.match(describeUsageSeries(coarse),/do not spend allowance/);
});
test('keeps excluded trials, including zero direct and failed receipts, and never treats them as eligible',()=>{
 const failed=pair({minute:40,reading:104060,reverse:true,c:{receipt:false}});
 const zero=pair({minute:60,reading:106090,D:0,C:0});
 const r=analyzeUsageSeries([a,b,failed,zero]);
 assert.equal(r.recordedPairs,4);assert.equal(r.eligiblePairs,2);
 assert.equal(r.rows[2].eligible,false);assert.match(r.rows[2].exclusions.join(' '),/receipts checked/);
 assert.equal(r.rows[3].eligible,false);assert.match(r.rows[3].exclusions.join(' '),/zero/);
 for(const c of [{matched:9},{resends:1},{isolated:false},{stable:false},{scenario:'B'},{profile:'B'},{cycle:'B'}]){
   const p=pair({c});assert.equal(inspectUsagePair(p).valid,true);
   assert.equal(analyzeUsageSeries([p]).rows[0].eligible,false);
 }
 assert.equal(analyzeUsageSeries([a,{...b,step:10}]).state,'unknown');
 assert.equal(analyzeUsageSeries([a,{...b,direct:{...b.direct,secret:'must never echo'}}]).recordedPairs,0);
 assert.doesNotMatch(describeUsageSeries(analyzeUsageSeries([a,{...b,direct:{...b.direct,secret:'must never echo'}}])),/must never echo/);
});
test('overlap and reversal invalidate both implicated pairs even if a window itself had failed receipts',()=>{
 const overlap=pair({minute:15,reading:101500,reverse:true,c:{receipt:false}});
 const collided=analyzeUsageSeries([a,overlap]);
 assert.equal(collided.eligiblePairs,0);
 assert.ok(collided.rows.every(r=>r.exclusions.some(x=>x.includes('Overlapping windows across recorded pairs'))));
 const reverse=pair({minute:20,reading:101900,reverse:true});
 const reversed=analyzeUsageSeries([a,reverse]);
 assert.equal(reversed.eligiblePairs,0);
 assert.ok(reversed.rows.every(r=>r.exclusions.some(x=>x.includes('Meter reversal between recorded pairs'))));
 const duplicates=analyzeUsageSeries([a,a]);assert.equal(duplicates.eligiblePairs,0);
 const other=pair({minute:40,reading:104060,d:{scenario:'B'},c:{scenario:'B'}});
 assert.notEqual(usageSeriesCohort(a),usageSeriesCohort(other));
 const mixed=analyzeUsageSeries([a,b,other]);assert.equal(mixed.eligiblePairs,2);assert.match(mixed.rows[2].exclusions.join(' '),/Not the same scenario/);
});
test('pure analysis refuses invalid entries, oversized series, zero direct and empty cases without leaking unknown fields',()=>{
 assert.equal(analyzeUsageSeries([]).state,'empty');
 assert.equal(analyzeUsageSeries([null]).state,'unknown');
 assert.equal(analyzeUsageSeries(Array(MAX_USAGE_SERIES_PAIRS+1).fill(a)).state,'unknown');
 assert.equal(analyzeUsageSeries([pair({D:0,C:0,metric:'tokens'})]).state,'unknown');
 const small=pair({D:1,C:1});assert.equal(analyzeUsageSeries([small]).state,'unknown');
});
// Cross-check repeated matching series against the independent existing offline ledger.
test('aggregated arithmetic and target verdict agree with the offline CLI across directions, increments and route orders',()=>{
 const iso=m=>new Date(Date.UTC(2026,0,1,0,m)).toISOString();
 const cli=a=>({workload:'a'.repeat(16),profile:'b'.repeat(16),meter:'c'.repeat(16),startCycle:'d'.repeat(16),endCycle:'d'.repeat(16),
  start:iso(a.start),end:iso(a.end),startReading:a.before,endReading:a.after,latencyMs:Array(a.matched).fill(1),
  receiptVerified:a.receipt,isolated:a.isolated,meterStable:a.stable,sent:a.sent,matched:a.matched,resends:a.resends,
  polls:0,transportRequests:a.sent,reviewRequests:0,otherProviderRequests:0});
 let checked=0;
 for(const metric of ['tokens','used-pp','remaining-pp'])for(const step of metric==='tokens'?[1,10,100]:[.01,.1,1]){
  const max=metric==='tokens'?1e9:100,sign=metric==='remaining-pp'?-1:1;
  for(const [unitsD,unitsC] of [[2,2],[10,11],[40,40],[41,41],[50,52],[50,55],[100,103],[100,108],[100,95],[1000,1045]]){
   const D=unitsD*step,C=unitsC*step;
   if(2*(D+C)>max)continue;
   const reading=sign<0?max:0;
   const p=pair({reading,D,C,metric,step}),q=pair({reading:Math.round((reading+sign*(D+C))*100)/100,D,C,metric,step,minute:20,reverse:true});
   const ui=analyzeUsageSeries([p,q]);
   const ref=analyze({schema:1,provenance:'manual',metric:{unit:metric==='tokens'?'tokens':'usage-pp',direction:sign<0?'remaining':'used',step},pairs:[p,q].map(({direct,crew})=>({direct:cli(direct),crew:cli(crew)}))});
   assert.equal(ui.eligiblePairs,2);assert.ok(ref.observed);
   assert.equal(ui.estimatePercent,Math.round(ref.observed.estimatePercent));
   assert.ok(ui.lowerPercent<=ref.observed.quantizationOnlyLowerPercent+1e-6);
   assert.ok(ui.upperPercent>=ref.observed.quantizationOnlyUpperPercent-1e-6);
   assert.equal(ui.verdict,{'compatible-with-target':'compatible','above-target':'above',unresolved:'unresolved'}[ref.verdict]);
   checked++;
  }
 }
 assert.ok(checked>50);
});

import {mountAdminEntry} from '../site/admin-route.mjs';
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

const findText=(r,value)=>walk(r).find(n=>n.textContent===value&&n.tag==='button');
const click=(r,value)=>{const n=findText(r,value);assert.ok(n,value);n.dispatch('click');return n;};
const ledgerSection=panel=>locate(panel,'className','cw-usage-series');
const ledgerRows=panel=>locate(panel,'className','cw-usage-series-rows');
const aggregate=panel=>walk(ledgerSection(panel)).find(n=>n.attrs.role==='status'&&n.textContent.includes('eligible'));
function fillPair(panel,p){
 const form=locate(panel,'tag','form'),selects=walk(form).filter(n=>n.tag==='select'),inputs=walk(form).filter(n=>n.tag==='input');
 form.dispatch('input');selects[0].value=p.metric;selects[1].value=String(p.step);
 let si=2,ix=0;
 for(const arm of [p.direct,p.crew]){
  for(const k of ['scenario','profile','cycle'])selects[si++].value=arm[k];
  for(const k of ['start','end','before','after','sent','matched','resends'])inputs[ix++].value=String(arm[k]);
  for(const k of ['receipt','isolated','stable'])inputs[ix++].checked=arm[k];
 }
 form.dispatch('submit');
 return {form,inputs,selects};
}
test('actual signed-in screen records only reviewed explicit pairs, preserves failures, rejects duplicate and stale form, and clears independently',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});
 const f=fixture(async()=>({kind:'accepted',expiresInSeconds:45}));await f.signIn();
 click(f.desk,'Usage measurement');const panel=section(f.desk),record=findText(panel,'Record reviewed pair');
 assert.equal(record.disabled,true);record.dispatch('click');
 assert.equal(ledgerRows(panel).textContent,'');
 const first=fillPair(panel,a);assert.equal(record.disabled,false);
 assert.equal(ledgerRows(panel).textContent,'','compare alone does not record');
 // A changed field without an event invalidates the exact reviewed entry.
 first.inputs[0].value='1';record.dispatch('click');
 assert.equal(ledgerRows(panel).textContent,'');
 fillPair(panel,a);record.dispatch('click');assert.match(ledgerRows(panel).textContent,/Pair 1 · Direct first · Eligible/);record.dispatch('click');
 assert.doesNotMatch(ledgerRows(panel).textContent,/Pair 2/);
 fillPair(panel,a);assert.equal(record.disabled,true);assert.match(ledgerSection(panel).textContent,/already recorded/);
 const next=click(panel,'Prepare next pair (same setup)');assert.equal(next.disabled,false);
 const prepared=walk(first.form).filter(n=>n.tag==='select');assert.deepEqual(prepared.map(n=>n.value),['tokens','1','A','A','A','A','A','A']);
 const resetFields=walk(first.form).filter(n=>n.tag==='input');assert.ok(resetFields.every(n=>n.type==='checkbox'?!n.checked:n.value===''));
 assert.equal(resetFields[0].focused,true);assert.match(ledgerRows(panel).textContent,/Pair 1/);
 click(panel,'Clear measurements');assert.match(ledgerRows(panel).textContent,/Pair 1/);
 fillPair(panel,b);record.dispatch('click');assert.match(aggregate(panel).textContent,/2 of 2 recorded pairs eligible/);
 assert.match(aggregate(panel).textContent,/compatible with the 5% target/);
 const failed=pair({minute:40,reading:104060,c:{receipt:false}});
 fillPair(panel,failed);record.dispatch('click');assert.match(ledgerRows(panel).textContent,/Pair 3 · Direct first · Excluded/);
 assert.match(aggregate(panel).textContent,/2 of 3 recorded pairs eligible/);
 const other=pair({minute:60,reading:106090,d:{scenario:'B'},c:{scenario:'B'}});
 fillPair(panel,other);assert.equal(record.disabled,true);assert.match(ledgerSection(panel).textContent,/same scenario/);
 const rows=ledgerRows(panel),previous=rows.firstChild;
 click(panel,'Clear recorded pairs');assert.equal(rows.textContent,'');assert.equal(previous.data,'');
 assert.match(ledgerSection(panel).textContent,/Recorded pairs cleared/);assert.equal(record.disabled,true);
 // Clear recorded pairs does not erase the currently displayed form values.
 const form=locate(panel,'tag','form');assert.ok(walk(form).filter(n=>n.tag==='input').some(n=>n.value!==''));
 f.nodes.end.dispatch('click');
});
for(const ending of ['sign-out','expiry','pagehide'])test('recorded pair data, result text and stale handlers are scrubbed on '+ending,async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});
 const f=fixture(async()=>({kind:'accepted',expiresInSeconds:45}));await f.signIn();
 const panel=section(f.desk);fillPair(panel,a);const btn=click(panel,'Record reviewed pair');
 fillPair(panel,b);btn.dispatch('click');const rows=ledgerRows(panel),oldRows=rows.firstChild;
 const status=aggregate(panel),oldStatus=status.firstChild;
 const stale=btn.handlers.get('click')[0];
 if(ending==='sign-out')f.nodes.end.dispatch('click');
 else if(ending==='expiry')t.mock.timers.tick(45000);
 else f.doc.defaultView.dispatch('pagehide');
 assert.equal(rows.textContent,'');assert.equal(oldRows.data,'');
 assert.equal(status.textContent,'');assert.equal(oldStatus.data,'');assert.equal(btn.disabled,true);
 stale({preventDefault(){}});assert.equal(rows.textContent,'');assert.equal(status.textContent,'');
 await f.signIn();const fresh=section(f.desk);assert.equal(ledgerRows(fresh).textContent,'');assert.match(ledgerSection(fresh).textContent,/No recorded pairs yet/);
 f.nodes.end.dispatch('click');
});
