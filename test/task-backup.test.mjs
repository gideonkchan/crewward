import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorkInbox} from '../site/work-inbox.mjs';
import {decodeTaskBackup,encodeTaskBackup,maxBackupBytes} from '../site/task-backup.mjs';
const waiting={title:'Review a receipt',owner:'Test owner',doneWhen:'紙本已核對',dueDate:'2026-12-25',nextAction:'Ask QA',status:'blocked'};
const ready={...waiting,title:'Check a second task',status:'open',dueDate:''};
const encode=tasks=>JSON.stringify({schema:'crewward-task-plans/v1',tasks});
test('round-trips task plans only without evidence or operational activity',()=>{
  const backup=encodeTaskBackup([{...waiting,key:'hidden-id',evidenceUrl:'https://example.org/private',
    handoff:{to:'candidate'},history:['Private decision'],running:true},{...ready,status:'done',title:'skip-me'},ready]);
  assert.doesNotMatch(backup,/hidden-id|example.org|candidate|Private decision|skip-me|running/);
  const plans=decodeTaskBackup(backup);
  assert.deepEqual(plans,[waiting,ready]);
  const inbox=createWorkInbox();
  assert.deepEqual(inbox.restorePlans(plans),{ok:true,count:2});
  assert.deepEqual(inbox.list().map(t=>[t.status,t.owner,t.dueDate,t.evidenceUrl,t.handoff,t.history]),[
    ['blocked',waiting.owner,waiting.dueDate,'',null,[]],['open',ready.owner,'','',null,[]]]);
  assert.equal(inbox.add(ready).task.id,'task-3');
});
test('rejects unknown versions, foreign fields, non-planning statuses and oversized backups',()=>{
  for(const raw of [null,'{bad','[]','{"schema":"v0","tasks":[]}',encode([]),encode([{...waiting,handoff:null}]),
    encode([{...waiting,status:'done'}]),encode([{...waiting,nextAction:null}]),encode(Array(201).fill(ready)),
    '中'.repeat(maxBackupBytes/2),encode([waiting]).replace('"status"','"__proto__"')])assert.equal(decodeTaskBackup(raw),null);
});
test('restore is all-or-nothing, never overwrites and fails after sign-out',()=>{
  const inbox=createWorkInbox();
  for(const invalid of [{...waiting,dueDate:'2026-02-30'},{...waiting,owner:'\u0000control'},{...waiting,title:'a'.repeat(161)}]){
    assert.equal(inbox.restorePlans(decodeTaskBackup(encode([ready,invalid]))).code,'invalid-task-backup');
    assert.deepEqual(inbox.list(),[]);
  }
  assert.equal(inbox.add(ready).task.id,'task-1');
  assert.equal(inbox.restorePlans([waiting]).code,'nonempty-inbox');
  assert.equal(inbox.list()[0].title,ready.title);
  inbox.dispose();
  assert.equal(inbox.restorePlans([waiting]).code,'disposed');
});

test('export refuses row and UTF-8 byte overflows before offering a non-restorable file',()=>{
  assert.equal(encodeTaskBackup(Array(201).fill(ready)),null);
  const maxRows=encodeTaskBackup(Array(200).fill(ready));
  assert.equal(decodeTaskBackup(maxRows).length,200);
  const utf8Heavy={...ready,doneWhen:'繁'.repeat(Math.floor(maxBackupBytes/2))};
  const raw=encode([utf8Heavy]);
  assert.ok(raw.length<maxBackupBytes);
  assert.ok(new TextEncoder().encode(raw).length>maxBackupBytes);
  assert.equal(encodeTaskBackup([utf8Heavy]),null);
  assert.equal(encodeTaskBackup([{...ready,status:'done'}]),null);
  assert.equal(decodeTaskBackup(encodeTaskBackup([waiting]))[0].doneWhen,waiting.doneWhen);
});
