import assert from 'node:assert/strict';
import test from 'node:test';
import {createWorkInbox} from '../site/work-inbox.mjs';
const input={title:' Write report ',owner:'Editor',doneWhen:'Peer signs off',dueDate:'2028-02-29',evidenceUrl:'https://github.com/example/project/pull/1',key:'REPORT   1'};
const add=(inbox,overrides={})=>inbox.add({...input,...overrides}).task;

test('validates required fields, real calendar dates and safe absolute evidence links',()=>{
  const inbox=createWorkInbox();
  for(const x of [{title:''},{owner:' '},{doneWhen:null},{title:'x\u0000y'}]) assert.equal(inbox.add({...input,...x}).code,'invalid-task');
  for(const dueDate of ['2026-02-29','2027-02-31','2026-13-02','2026-1-01','0000-01-01']) assert.equal(inbox.add({...input,dueDate}).code,'invalid-due-date');
  for(const evidenceUrl of ['javascript:alert(1)','//a.test','http://a.test','https:evil.test','https://user@safe.test','https://@safe.test','https://good.test\\@evil.test','https://bad.test\n']) assert.equal(inbox.add({...input,evidenceUrl}).code,'invalid-evidence-url');
  const task=add(inbox);
  assert.equal(task.title,'Write report'); assert.equal(task.key,'report 1'); assert.equal(task.dueDate,'2028-02-29');
  assert.equal(task.evidenceUrl,input.evidenceUrl);
});

test('warns on active duplicate normalized keys, and ignores completed tasks',()=>{
  const inbox=createWorkInbox();
  const a=add(inbox);
  assert.deepEqual(inbox.add({...input,key:'ＲＥＰＯＲＴ 1'}).warnings,['duplicate-active-key']);
  const b=inbox.list()[1];
  assert.equal(inbox.updateStatus(a.id,1,'done').ok,true);
  assert.equal(inbox.updateStatus(b.id,1,'done').ok,true);
  assert.deepEqual(inbox.add(input).warnings,[]);
});

test('return preserves the current owner, acceptance transfers state without asserting identity',()=>{
  const inbox=createWorkInbox();
  const {id}=add(inbox);
  assert.equal(inbox.propose(id,1,{to:'EDITOR'}).code,'invalid-recipient');
  const proposed=inbox.propose(id,1,{to:'Reviewer'}).task;
  assert.equal(proposed.owner,'Editor');
  assert.equal(inbox.propose(id,2,{to:'Someone else'}).code,'handoff-pending');
  assert.equal(inbox.updateStatus(id,2,'done').code,'handoff-pending');
  assert.equal(inbox.accept(id,2,{by:'Editor'}).code,'recipient-mismatch');
  assert.equal(inbox.accept(id,1,{by:'Reviewer'}).code,'stale-version');
  const returned=inbox.returnHandoff(id,2,{by:'Reviewer',note:'Needs proof'}).task;
  assert.equal(returned.owner,'Editor');
  assert.equal(returned.handoff,null);
  assert.equal(returned.history.at(-1).source,'operator-recorded');
  assert.equal(inbox.propose(id,3,{to:'Reviewer'}).ok,true);
  const accepted=inbox.accept(id,4,{by:'reviewer'}).task;
  assert.equal(accepted.owner,'Reviewer');
  assert.equal(accepted.history.at(-1).operatorRecorded,true);
  assert.equal(accepted.handoff,null);
  assert.equal(inbox.accept(id,4,{by:'Reviewer'}).code,'stale-version');
  assert.equal(inbox.updateStatus(id,5,'done').task.status,'done');
  assert.equal(inbox.propose(id,6,{to:'Another'}).code,'task-done');
});

test('copies exposed state and disposal erases and disables the session model',()=>{
  const inbox=createWorkInbox();
  const {id}=add(inbox);
  const proposed=inbox.propose(id,1,{to:'Reviewer'}).task;
  proposed.handoff.to='altered';
  proposed.history[0].to='altered';
  assert.equal(inbox.list()[0].handoff.to,'Reviewer');
  assert.equal(inbox.list()[0].history[0].to,'Reviewer');
  inbox.dispose();
  assert.deepEqual(inbox.list(),[]);
  assert.equal(inbox.add(input).code,'disposed');
  assert.equal(inbox.accept(id,2,{by:'Reviewer'}).code,'disposed');
  assert.deepEqual(createWorkInbox().list(),[]);
});

test('edits useful task details atomically without changing ownership or a pending handoff',()=>{
  const inbox=createWorkInbox();
  const {task}=inbox.add({title:'Finish proof',owner:'Writer',doneWhen:'Old criteria'});
  const revised=inbox.revise(task.id,task.version,{doneWhen:'New criteria',nextAction:'Get approval',dueDate:'2026-12-22',evidenceUrl:'https://example.test/proof',owner:'Other'});
  assert.equal(revised.ok,true);
  assert.equal(revised.task.owner,'Writer');
  assert.equal(revised.task.nextAction,'Get approval');
  assert.equal(inbox.revise(task.id,task.version,{doneWhen:'Stale'}).code,'stale-version');
  assert.equal(inbox.revise(task.id,revised.task.version,{doneWhen:'Invalid',dueDate:'2026-02-29'}).code,'invalid-due-date');
  assert.equal(inbox.list()[0].doneWhen,'New criteria');
  const pending=inbox.propose(task.id,revised.task.version,{to:'Reviewer'});
  assert.equal(inbox.revise(task.id,pending.task.version,{doneWhen:'Different terms'}).code,'handoff-pending');
  assert.equal(inbox.list()[0].handoff.to,'Reviewer');
});


test('fill-once completion evidence keeps done, owner, history and outcome receipts unchanged; stale or unsafe links fail',()=>{
 const i=createWorkInbox();let t=add(i,{evidenceUrl:''});
 assert.equal(i.fillCompletionEvidence(t.id,t.version,'https://example.invalid/proof').code,'not-completed');
 t=i.propose(t.id,t.version,{to:'Reviewer'}).task;t=i.recordOutcome(t.id,t.version,{kind:'review',url:'https://example.invalid/review'}).task;
 t=i.accept(t.id,t.version,{by:'Reviewer'}).task;t=i.updateStatus(t.id,t.version,'done').task;
 for(const bad of ['',null,'http://example.invalid/proof','https://u:p@example.invalid/proof','https://example.invalid/?secret=token','https://example.invalid/#x',' https://example.invalid/proof','https://example.invalid/a\\b','https://example.invalid/'+ 'x'.repeat(2048)]){
  assert.equal(i.fillCompletionEvidence(t.id,t.version,bad).code,'invalid-evidence-url');assert.deepEqual(i.list()[0],t);
 }
 assert.equal(i.fillCompletionEvidence(t.id,t.version-1,'https://example.invalid/proof').code,'stale-version');
 const next=i.fillCompletionEvidence(t.id,t.version,'https://example.invalid/proof').task;
 assert.deepEqual(next,{...t,version:t.version+1,evidenceUrl:'https://example.invalid/proof'});
 assert.equal(i.fillCompletionEvidence(t.id,next.version,'https://example.invalid/new').code,'evidence-already-recorded');
 i.dispose();assert.equal(i.fillCompletionEvidence(next.id,next.version,'https://example.invalid/proof').code,'disposed');
});

test('completion-link fill is only an evidence-presence difference for workload, and completed work is excluded from backup',async()=>{
 const {captureWorkloadBaseline,compareWorkloadBaseline}=await import('../site/workload-baseline.mjs');
 const {encodeTaskBackup}=await import('../site/task-backup.mjs');
 const i=createWorkInbox(),task=add(i,{evidenceUrl:''});i.updateStatus(task.id,task.version,'done');
 const project=()=>i.list().map(t=>({...t,hasEvidenceLink:Boolean(t.evidenceUrl)}));
 const baseline=captureWorkloadBaseline(project(),1000).baseline;
 assert.equal(encodeTaskBackup(i.list()),null);
 assert.ok(i.fillCompletionEvidence(task.id,2,'https://example.invalid/private-proof').ok);
 const report=compareWorkloadBaseline(baseline,project(),2000);assert.ok(report.ok);
 assert.equal(report.changes.hasEvidenceLink,1);assert.equal(report.changes.newlyDoneWithLink,0);assert.equal(report.changes.reopened,0);assert.equal(report.after.doneWithLink,1);
 assert.doesNotMatch(JSON.stringify(report),/private-proof|example.invalid/);assert.equal(encodeTaskBackup(i.list()),null);
});
