import assert from 'node:assert/strict';
import test from 'node:test';
import {reportedWorkState,summarizeWorkStatus,reportLifetimeMs,replaceStatusText} from '../site/work-status-now.mjs';

const NOW=1_800_000_000_000;
const task=(id,status='open',owner='Owner',handoff=null)=>({id,status,owner,handoff});
const report=(t,at=NOW,extra={})=>({owner:t.owner,monotonicAt:at,observation:{workId:t.id,occurrenceId:t.id,kind:'operator-report',result:'running',startedAt:at,observedAt:at,...extra}});
const state=(t,r,time=NOW)=>reportedWorkState(t,r,time,time);
test('only current, explicit, exact task and owner report counts as in progress; exclusive millisecond boundary',()=>{
 const t=task('task-1'),r=report(t);
 assert.deepEqual(state(t,r),{state:'current',expiresAt:NOW+300000});
 assert.equal(reportLifetimeMs,300000);
 assert.equal(state(t,r,NOW+299999).state,'current');
 assert.equal(state(t,r,NOW+300000).state,'unknown');
 assert.equal(state(t,r,NOW+300001).state,'unknown');
 assert.equal(state(t,r,NOW-1).state,'unknown');
 assert.equal(state(t,{...r,retired:true},NOW).state,'unknown');
 assert.equal(state(t,undefined).state,'ready');
 for(const invalid of [null,{...r,owner:'owner'},report(t,NOW,{workId:'task-2'}),report(t,NOW,{occurrenceId:'task-2'}),
  report(t,NOW,{kind:'run-receipt'}),report(t,NOW,{kind:'schedule'}),report(t,NOW,{kind:'assignment'}),
  report(t,NOW,{result:'done'}),report(t,NOW,{startedAt:NOW+1}),report(t,NOW,{observedAt:NaN})])
   assert.equal(state(t,invalid).state,'unknown');
 assert.equal(state({...t,status:'blocked'},r).state,'waiting');
 assert.equal(state({...t,status:'done'},r).state,'done');
 assert.equal(state({...t,status:'fake'},r).state,'unknown');
});
test('partition all tasks exactly once and count pending handoffs independently; earliest fresh deadline only',()=>{
 const rows=[task('task-1','open','A',{to:'Other'}),task('task-2','blocked','B',{to:'C'}),
  task('task-3'),task('task-4'),task('task-5','done'),task('task-6')];
 const reports=new Map([[rows[0].id,report(rows[0],NOW-10)],[rows[1].id,report(rows[1])],
  [rows[3].id,report(rows[3],NOW-300000)],[rows[4].id,report(rows[4])],[rows[5].id,report(rows[5])]]);
 const first=summarizeWorkStatus(rows,reports,NOW,NOW);
 assert.deepEqual(first.counts,{current:2,waiting:1,ready:1,unknown:1,done:1,pendingHandoffs:2});
 assert.deepEqual([...first.states.values()],['current','waiting','ready','unknown','done','current']);
 assert.equal(first.nextExpiry,NOW+299990);
 const next=summarizeWorkStatus(rows,reports,NOW+299990,NOW+299990);
 assert.deepEqual(next.counts,{current:1,waiting:1,ready:1,unknown:2,done:1,pendingHandoffs:2});
 assert.equal(next.nextExpiry,NOW+300000);
 const expired=summarizeWorkStatus(rows,reports,NOW+300000,NOW+300000);
 assert.deepEqual(expired.counts,{current:0,waiting:1,ready:1,unknown:3,done:1,pendingHandoffs:2});
 assert.equal(expired.nextExpiry,null);
 assert.deepEqual(summarizeWorkStatus([],new Map(),NOW,NOW).counts,{current:0,waiting:0,ready:0,unknown:0,done:0,pendingHandoffs:0});
});
test('private status replacement blanks retained old Text nodes before detaching',()=>{
 const textNode={nodeType:3,data:'42 private tasks'};
 const parent={textContent:'42 private tasks',childNodes:[textNode]};
 replaceStatusText(parent,'0');
 assert.equal(textNode.data,'');assert.equal(parent.textContent,'0');
});

test('elapsed clock caps wall-clock rollback, handles suspension, and fails closed when invalid',()=>{
 const t=task('task-1'),r=report(t);
 assert.equal(reportedWorkState(t,r,NOW+1000,NOW+299999).expiresAt,NOW+1001);
 assert.equal(reportedWorkState(t,r,NOW+1000,NOW+300000).state,'unknown');
 assert.equal(reportedWorkState(t,r,NOW+300000,NOW+1000).state,'unknown');
 for(const invalid of [undefined,null,-1,Infinity,NaN,NOW-1])
  assert.equal(reportedWorkState(t,r,NOW,invalid).state,'unknown');
 assert.equal(reportedWorkState(t,{...r,monotonicAt:undefined},NOW,NOW).state,'unknown');
});

test('counts-only work brief partitions totals and never copies labels or evidence',async()=>{
 const {countsOnlyWorkBrief}=await import('../site/work-status-now.mjs');
 const counts={current:1,waiting:2,ready:3,unknown:4,done:5,pendingHandoffs:2,owner:'private',evidence:'secret'};
 const brief=countsOnlyWorkBrief(counts);assert.match(brief,/Total: 15/);assert.match(brief,/Unfinished: 10/);assert.match(brief,/Pending handoffs: 2/);assert.doesNotMatch(brief,/private|secret/);
 for(const bad of [{...counts,current:-1},{...counts,current:1.5},{...counts,done:201},{...counts,pendingHandoffs:11},{...counts,current:'1'},null])assert.equal(countsOnlyWorkBrief(bad),null);
});

test('view refuses malformed count projection without rendering arbitrary strings or throwing',async()=>{
 const {mountWorkStatusNow}=await import('../site/work-status-now.mjs');
 class N{constructor(tag){this.tag=tag;this.children=[];this.textContent='';this.value='';this.events={};}setAttribute(){}append(...nodes){this.children.push(...nodes);}addEventListener(k,f){this.events[k]=f;}removeEventListener(k){delete this.events[k];}focus(){}}
 const host=new N('section'),doc={createElement:t=>new N(t)};
 const view=mountWorkStatusNow(host,doc),nodes=n=>[n,...n.children.flatMap(nodes)];
 view.render({current:0,waiting:0,ready:1,unknown:0,done:0,pendingHandoffs:0});
 const all=nodes(host),prepare=all.find(n=>n.textContent==='Prepare counts-only status brief');prepare.events.click();
 assert.ok(all.find(n=>n.tag==='textarea').value);
 for(const counts of [null,{current:'private text',waiting:0,ready:1,unknown:0,done:0,pendingHandoffs:0}]){
  assert.doesNotThrow(()=>view.render(counts));assert.equal(prepare.disabled,true);assert.equal(all.find(n=>n.tag==='textarea').value,'');assert.ok(all.some(n=>n.textContent==='Work status unavailable.'));assert.ok(!all.some(n=>n.textContent.includes('private text')));
 }
 view.dispose();
});
