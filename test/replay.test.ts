import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {evaluate} from '../src/policy.ts';
import {parse} from '../src/validate.ts';
import {report,render,run} from '../src/replay.ts';
const fixture=()=>JSON.parse(readFileSync(new URL('../fixtures/demo.json',import.meta.url),'utf8'));
const at=(x:any,i=0)=>{const p=parse(x);return evaluate(p,p.jobs.find(j=>j.id===p.slots[i].workflow)!,p.slots[i]);};
test('demo matches all authored labels with no false done',()=>{const d=mkdtempSync(join(tmpdir(),'ops-test-'));try{run('fixtures/demo.json',d);const s=JSON.parse(readFileSync(join(d,'score.json'),'utf8'));assert.equal(s.correct,s.labeledCount);assert.equal(s.falseDone,0);}finally{rmSync(d,{recursive:true,force:true});}});
for(const [field,value] of Object.entries({sha:'a'.repeat(40),attempt:2,issuer:'lookalike',environment:'production',run:'other'})){
 test('rejects artifact with wrong '+field,()=>{const x=fixture();x.events[1][field]=value;assert.equal(at(x).reason,'MISSING_EXACT_PROOF');});
}
test('unhealthy proof is not absence; no false completion or alert',()=>{const x=fixture();x.feeds.artifacts.coverage='partial';const s=at(x);assert.equal(s.reason,'UNKNOWN_SOURCE');assert.equal(s.alert,false);assert.equal(s.coverage,'Degraded');});
test('a complete stale run feed is unknown, not a false miss',()=>{const x=fixture();x.events=x.events.filter((e:any)=>e.slot!==x.slots[0].at);x.feeds.actions.readAt='2026-12-15T11:44:59Z';assert.equal(at(x).execution,'Unobserved');assert.equal(at(x).alert,false);x.feeds.actions.readAt='2026-12-15T11:59:00Z';assert.equal(at(x).execution,'Missed');});
test('exact missing output is withheld during output grace',()=>{const x=fixture();x.asOf='2026-12-15T09:25:00Z';for(const f of Object.values(x.feeds) as any[])f.readAt='2026-12-15T09:24:00Z';assert.equal(at(x,2).reason,'OUTPUT_GRACE');});
test('as-of does not see late receipts',()=>{const x=fixture();x.events[1].observed='2026-12-15T12:01:00Z';assert.equal(at(x).reason,'MISSING_EXACT_PROOF');});
test('cannot use an expired artifact or expired decision',()=>{const x=fixture();x.events[1].expires='2026-12-15T11:00:00Z';x.events.find((e:any)=>e.id==='approval-c').expires='2026-12-15T11:59:59Z';assert.equal(at(x).reason,'MISSING_EXACT_PROOF');assert.equal(at(x,2).decision,null);});
test('different trusted run ids at one slot are ambiguous',()=>{const x=fixture();x.events.push({...x.events[0],id:'split',run:'split'});const s=at(x);assert.equal(s.coverage,'Ambiguous');assert.equal(s.alert,false);});
test('rerun supersedes old exact receipt and duplicate order is immaterial',()=>{const x=fixture();x.events.push({...x.events[0],id:'rerun',attempt:2,state:'running',at:'2026-12-15T11:50:00Z',observed:'2026-12-15T11:50:00Z'},{...x.events[1]});const a=at(x);x.events.reverse();assert.deepEqual(a,at(x));assert.equal(a.execution,'Running');assert.equal(a.delivery,'Unverified');assert.equal(a.attempt,2);});
test('conflicting terminal states cannot become Done',()=>{const x=fixture();x.events.push({...x.events[0],id:'conflict',state:'failed'});assert.equal(at(x).reason,'UNKNOWN_CONFLICTING_RECEIPTS');});
test('stale idle and mismatched revisions are not trusted',()=>{const x=fixture();x.events[2].revision='old';assert.equal(at(x,1).execution,'Missed');});
test('founder decision stays separate from delegated delivery exception',()=>{const x=fixture();const s=at(x,2);assert.equal(s.decision?.owner,'Founder');assert.equal(s.next,'On-duty lead');assert.equal(s.delivery,'Finished without proof');x.events.find((e:any)=>e.id==='approval-c').issuer='unauthorized';assert.equal(at(x,2).decision,null);});
test('output-only never implies a successful run',()=>{const s=at(fixture(),5);assert.equal(s.execution,'Run unobservable');assert.equal(s.delivery,'Output verified; run unobservable');});
test('duplicate slot at equivalent UTC timestamp fails validation',()=>{const x=fixture();x.slots.push({...x.slots[0],at:x.slots[0].at.replace('Z','.000Z')});assert.throws(()=>parse(x),/Duplicate/);});
test('bad or missing configuration fails rather than showing green',()=>{const x=fixture();x.jobs[0].rules=[];assert.throws(()=>parse(x),/exact evidence/);});
test('renderer escapes imported text and has no script or external links',()=>{const x=fixture();x.away.delegate='<img src=x onerror=alert(1)>';const html=render(report(parse(x)));assert.match(html,/&lt;img/);assert.doesNotMatch(html,/<img|<script|https?:\/\//);});
test('read-only replay does not invoke fetch',()=>{const prior=globalThis.fetch;globalThis.fetch=()=>{throw Error('network forbidden');};try{assert.equal(report(parse(fixture())).rows.length,7);}finally{globalThis.fetch=prior;}});
test('old policy output cannot prove completion after the policy revision changes',()=>{
 const x=fixture();x.events.find((e:any)=>e.id==='artifact-a').revision='retired-policy';
 assert.equal(at(x).delivery,'Finished without proof');
 const y=fixture(); y.events.find((e:any)=>e.id==='research-f').revision='retired-policy';
 assert.equal(at(y,5).delivery,'Unverified');
});
test('output-only multi-rule proof needs one exact shared provenance',()=>{
 const x=fixture(), j=x.jobs[1], proof=x.events.find((e:any)=>e.id==='research-f');
 j.rules.push({...j.rules[0],name:'Another exact output'});
 const other={...proof,id:'research-extra',name:'Another exact output'};
 x.events.push(other);
 assert.equal(at(x,5).coverage,'Ambiguous');
 proof.run='research-1'; proof.attempt=2;
 other.run='research-1'; other.attempt=3;
 assert.equal(at(x,5).delivery,'Unverified');
 other.attempt=2;
 assert.equal(at(x,5).delivery,'Output verified; run unobservable');
 const alternate={...proof,id:'research-conflict',attempt:3};
 x.events.push(alternate);
 assert.equal(at(x,5).delivery,'Unverified');
});
test('evidence provenance must be a complete run and attempt pair',()=>{
 const x=fixture();x.events.find((e:any)=>e.id==='research-f').attempt=3;
 assert.throws(()=>parse(x),/Incomplete evidence provenance/);
});
