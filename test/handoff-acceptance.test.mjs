import assert from 'node:assert/strict';
import test from 'node:test';
import {evaluateHandoffAcceptance as evaluate,isApprovedEvidenceReference,isHandoffCriterion} from '../site/handoff-acceptance.mjs';
const binding = Object.freeze({schemaVersion:1,workspaceId:'work-1',sessionId:'session-1',
  taskId:'task-1',taskVersion:7,proposalId:'proposal-1',fromId:'human-a',recipientId:'human-b',
  doneWhen:'Peer signs off',evidenceRef:'https://example.test/approved/1'});
const pending = Object.freeze({...binding,state:'pending',createdAtMs:100,expiresAtMs:200});
const task = Object.freeze({workspaceId:binding.workspaceId,sessionId:binding.sessionId,
  taskId:binding.taskId,taskVersion:binding.taskVersion,ownerId:binding.fromId,status:'open',
  doneWhen:binding.doneWhen,evidenceRef:binding.evidenceRef});
const actorContext = Object.freeze({kind:'authenticated-human',actorId:binding.recipientId,
  workspaceId:binding.workspaceId,sessionId:binding.sessionId});
const input = Object.freeze({task,pending,request:binding,actorContext,nowMs:150});
const fail = (overrides,code) => assert.deepEqual(evaluate({...input,...overrides}),{ok:false,code});

test('matching authenticated human yields immutable receipt, exact approved evidence, no state mutation',()=>{
  const result=evaluate(input);
  assert.equal(result.ok,true); assert.equal(result.disposition,'accept');
  assert.deepEqual(result.receipt,{...binding,receiptId:JSON.stringify(['proposal-1','authenticated-human','human-b']),actorId:'human-b',
    provenance:'authenticated-human',recordedAtMs:150,disposition:'accept'});
  assert.ok(Object.isFrozen(result)); assert.ok(Object.isFrozen(result.receipt));
  assert.equal(task.ownerId,'human-a'); assert.equal(task.status,'open');
  assert.equal(pending.state,'pending'); assert.equal(Object.hasOwn(result,'completed'),false);
});
test('operator provenance produces record-only, not verified transfer',()=>{
  const result=evaluate({...input,actorContext:{...actorContext,kind:'operator-recorded',actorId:'operator-1'}});
  assert.equal(result.ok,true); assert.equal(result.disposition,'record-only');
  assert.equal(result.receipt.provenance,'operator-recorded'); assert.equal(result.receipt.actorId,'operator-1');
  assert.equal(task.ownerId,'human-a');
  const human=evaluate(input);
  assert.equal(human.disposition,'accept'); assert.notEqual(human.receipt.receiptId,result.receipt.receiptId);
  fail({priorReceipt:result.receipt},'receipt-conflict');
});
test('native providers and synthetic claims remain unsupported',()=>{
  for(const kind of ['verified-native-agent','synthetic-native-fixture','provider-label']){
    fail({actorContext:{...actorContext,kind}},'unsupported-provenance');
  }
});
test('wrong named human and request-supplied provenance are rejected',()=>{
  fail({actorContext:{...actorContext,actorId:'other'}},'wrong-recipient');
  fail({request:{...binding,provenance:'authenticated-human'}},'invalid-request');
  fail({actorContext:{...actorContext,verified:true}},'invalid-actor-context');
});
test('scope and session epoch are exact and not interchangeable',()=>{
  for(const key of ['workspaceId','sessionId','taskId']){
    fail({task:{...task,[key]:'other'}},'scope-mismatch');
    fail({pending:{...pending,[key]:'other'}},'proposal-mismatch');
  }
  fail({actorContext:{...actorContext,sessionId:'other'}},'invalid-actor-context');
});
test('version changes invalidate the pending acceptance even after unrelated edits',()=>{
  fail({task:{...task,taskVersion:8}},'stale-version');
  fail({pending:{...pending,taskVersion:6}},'proposal-mismatch');
  fail({request:{...binding,taskVersion:0}},'invalid-request');
});
test('changed exact binding rejects without normalizing evidence or criteria',()=>{
  for(const [key,value] of Object.entries({proposalId:'other',fromId:'other',recipientId:'other',
      evidenceRef:'https://example.test/approved/2',doneWhen:'Peer  signs off'})){
    fail({pending:{...pending,[key]:value}},'proposal-mismatch');
  }
  for(const [key,value] of Object.entries({ownerId:'other',evidenceRef:'https://example.test/approved/2',
      doneWhen:'Peer  signs off',status:'done'})){
    fail({task:{...task,[key]:value}},'task-mismatch');
  }
});
test('no query, fragment, credentials, missing or silently normalized URL',()=>{
  for(const evidenceRef of ['', 'https://example.test/a?secret=example','https://example.test/a#fragment',
    'https://user@example.test/a','http://example.test/a','https://EXAMPLE.test/a',
    'https://example.test/a/../b','https://example.test/a ','https://example.test','https://example.test\\a']){
    fail({request:{...binding,evidenceRef}},'invalid-request');
  }
});
test('strict schema and malformed ids/criteria rejected',()=>{
  for(const overrides of [{schemaVersion:2},{taskId:' '},{proposalId:''},{doneWhen:' '},
      {doneWhen:'hello\u0000world'},{recipientId:'human-a'},{taskVersion:1.2}]){
    fail({request:{...binding,...overrides}},'invalid-request');
  }
  fail({request:null},'invalid-request');
});
test('closed, missing, expired and malformed pending records fail closed',()=>{
  fail({pending:null},'no-pending-handoff');
  for(const state of ['returned','accepted','cancelled']) fail({pending:{...pending,state}},'no-pending-handoff');
  for(const nowMs of [99,200,300]) fail({nowMs},'proposal-expired');
  fail({nowMs:NaN},'invalid-clock');
  fail({pending:{...pending,expiresAtMs:99}},'proposal-expired');
  fail({pending:{...pending,extra:'unexpected'}},'proposal-mismatch');
});
test('duplicate receipt yields no new acceptance; conflicting reuse rejects',()=>{
  const first=evaluate(input);
  const committed={...task,ownerId:'human-b',taskVersion:8};
  fail({task:committed,pending:null,priorReceipt:first.receipt},'duplicate-receipt');
  fail({task:committed,pending:null},'stale-version');
  fail({priorReceipt:{...first.receipt,evidenceRef:'https://example.test/approved/2'}},'receipt-conflict');
  fail({priorReceipt:{...first.receipt,actorId:'other'}},'receipt-conflict');
  fail({priorReceipt:{...first.receipt,disposition:'record-only'}},'receipt-conflict');
});
test('blocked status is eligible without marking complete or changing status',()=>{
  const blocked={...task,status:'blocked'};
  assert.equal(evaluate({...input,task:blocked}).disposition,'accept');
  assert.equal(blocked.status,'blocked');
});
test('malformed top-level input rejects instead of throwing',()=>{
  for(const candidate of [null,[],'malformed'])assert.deepEqual(evaluate(candidate),{ok:false,code:'invalid-request'});
});

test('proposal creation shares the exact URL and criterion policy with acceptance',()=>{
  assert.equal(isApprovedEvidenceReference(binding.evidenceRef),true);
  assert.equal(isHandoffCriterion(binding.doneWhen),true);
  for(const value of ['https://example.test/a?x=1','https://example.test/a#part','https://EXAMPLE.test/a','https://example.test/a '])
    assert.equal(isApprovedEvidenceReference(value),false);
  assert.equal(isHandoffCriterion(' '),false);
});
