import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyStarterAction, renderStarter, StarterInputError } from '../private-pilot/starter.mjs';

const recipients = [{ id: '11', label: 'Owner' }, { id: '12', label: 'Reviewer' }, { id: '13', label: 'Another member' }];
const mutate = (fields, task = null, actorId = '11', members = recipients) => applyStarterAction({
  task, fields: new URLSearchParams(fields), actorId, recipients: members, now: () => 0, createId: () => 'task-1',
});
const create = () => mutate({ action: 'create', title: 'Draft FAQ', doneCondition: 'Three approved answers.' });
const taskFields = (task) => ({ taskId: task.id, version: task.version });
const propose = (task, recipientId = '12') => mutate({
  action: 'propose', ...taskFields(task), recipientId, evidenceUrl: 'https://example.test/faq',
}, task);

test('fresh starter is useful without providers or fake task persistence', () => {
  const html = renderStarter({ actorId: '11', recipients });
  assert.match(html, /Example only/);
  assert.match(html, /not saved to your workspace/);
  assert.match(html, /method="post" action="\/workspace\/starter"/);
  assert.match(html, /<label>Definition of done/);
  const task = create();
  assert.deepEqual(task, {
    id: 'task-1', version: 1, title: 'Draft FAQ', doneCondition: 'Three approved answers.', ownerId: '11',
    createdAt: '1970-01-01T00:00:00.000Z', updatedAt: '1970-01-01T00:00:00.000Z', handoff: null,
  });
  assert.equal(mutate({ action: 'create', title: 'Draft', doneCondition: 'One.\r\nTwo.' }).doneCondition, 'One.\nTwo.');
  assert.doesNotMatch(renderStarter({ task, actorId: '11', recipients: [recipients[0]] }), /Propose handoff/);
  assert.match(renderStarter({ task, actorId: '11', recipients: [recipients[0]] }), /second active member/);
});

test('propose is pending and changes ownership only on explicit acceptance', () => {
  const current = create();
  const pending = propose(current);
  assert.equal(current.handoff, null);
  assert.equal(pending.version, 2);
  assert.equal(pending.ownerId, '11');
  assert.equal(pending.handoff.status, 'pending');
  assert.equal(pending.handoff.proposal.taskVersion,2);
  assert.equal(pending.handoff.proposal.evidenceRef,'https://example.test/faq');
  assert.equal(pending.handoff.proposal.doneWhen,current.doneCondition);
  assert.match(renderStarter({ task: pending, actorId: '12', recipients }), /Accept handoff/);
  assert.doesNotMatch(renderStarter({ task: pending, actorId: '13', recipients }), /Accept handoff/);
  assert.throws(() => mutate({ action: 'accept', ...taskFields(pending) }, pending, '13'), StarterInputError);
  const accepted = mutate({ action: 'accept', ...taskFields(pending) }, pending, '12');
  assert.equal(accepted.handoff.status, 'accepted');
  assert.equal(accepted.ownerId, '12');
  assert.equal(accepted.handoffReceipts.length,1);
  assert.equal(accepted.handoffReceipts[0].provenance,'authenticated-human');
  assert.equal(accepted.handoffReceipts[0].actorId,'12');
  assert.equal(accepted.handoffReceipts[0].evidenceRef,pending.handoff.proposal.evidenceRef);
  assert.match(renderStarter({task:accepted,actorId:'12',recipients}),/Accepted by signed-in human recipient/);
  assert.match(renderStarter({task:accepted,actorId:'12',recipients}),/not that the task is complete/);
  const tamperedScope={...accepted,handoffScope:{...accepted.handoffScope,actorId:'other'}};
  const tamperedPage=renderStarter({task:tamperedScope,actorId:'12',recipients});
  assert.match(tamperedPage,/Historical acceptance/);
  assert.doesNotMatch(tamperedPage,/Accepted by signed-in human recipient/);
  assert.equal(accepted.version, 3);
  assert.equal(pending.ownerId, '11');
  assert.throws(() => mutate({ action: 'accept', ...taskFields(pending) }, accepted, '12'), /task changed/);
});

test('the recipient can return with a reason; ownership stays with sender', () => {
  const pending = propose(create());
  assert.throws(() => mutate({ action: 'return', ...taskFields(pending), reason: '' }, pending, '12'), StarterInputError);
  const returned = mutate({ action: 'return', ...taskFields(pending), reason: 'No proof of the third answer.' }, pending, '12');
  assert.equal(returned.ownerId, '11');
  assert.equal(returned.handoff.status, 'returned');
  assert.equal(returned.handoff.reason, 'No proof of the third answer.');
  assert.equal(propose(returned).handoff.status, 'pending');
});

test('rejects stale task, unknown/duplicate fields, self/revoked recipient, and unsafe links', () => {
  const task = create();
  const payload = { action: 'propose', ...taskFields(task), recipientId: '12', evidenceUrl: 'https://example.test/faq' };
  assert.throws(() => mutate({ ...payload, taskId: 'other' }, task), /task changed/);
  assert.throws(() => mutate({ ...payload, ownerId: '12' }, task), /incomplete/);
  const ambiguous = new URLSearchParams({ ...payload });
  ambiguous.append('recipientId', '13');
  assert.throws(() => mutate(ambiguous, task), /incomplete/);
  assert.throws(() => propose(task, '11'), /different active/);
  assert.throws(() => mutate(payload, task, '11', [recipients[0]]), /different active/);
  assert.throws(() => mutate(payload, task, '13'), /current owner/);
  for (const evidenceUrl of ['javascript:alert(1)', 'https://name:password@example.test/faq', 'https:\\example.test', 'data:text/html,test']) {
    assert.throws(() => mutate({ ...payload, evidenceUrl }, task), /HTTPS evidence link/);
  }
});

test('renders untrusted input as text and evidence as a sanitized link', () => {
  const raw = mutate({ action: 'create', title: '<script>', doneCondition: '<b>use approved proof</b>' });
  const task = propose(raw);
  const html = renderStarter({ task, actorId: '12', recipients, error: '<b>text</b>' });
  assert.doesNotMatch(html, /<script>|<b>/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /href="https:\/\/example\.test\/faq"/);
  assert.match(html, /not verified by CrewWard/);
  assert.doesNotMatch(renderStarter({ task: { ...task, handoff: { ...task.handoff, evidenceUrl: 'javascript:alert(1)' } }, actorId: '12' }), /javascript:/);
});

test('legacy pending cannot create a receipt; owner withdraw or active recipient return permits a fresh binding',()=>{
  const pending=propose(create());
  const {proposal,...oldHandoff}=pending.handoff;
  const {handoffScope,handoffReceipts,...oldTask}=pending;
  const legacy={...oldTask,handoff:oldHandoff};
  assert.doesNotMatch(renderStarter({task:legacy,actorId:'12',recipients}),/Accept handoff/);
  assert.throws(()=>mutate({action:'accept',...taskFields(legacy)},legacy,'12'),/older handoff/);
  const historical={...legacy,ownerId:'12',handoff:{...oldHandoff,status:'accepted'}};
  assert.match(renderStarter({task:historical,actorId:'12',recipients}),/Historical acceptance/);
  const returned=mutate({action:'return',...taskFields(legacy),reason:'Please send again'},legacy,'12');
  assert.equal(returned.ownerId,'11'); assert.equal(returned.handoffReceipts,undefined);
  const refreshed=propose(returned);
  assert.equal(refreshed.handoff.proposal.taskVersion,refreshed.version);
  assert.throws(()=>mutate({action:'withdraw',...taskFields(legacy)},legacy,'12'),/Only the current owner/);
  const withdrawn=mutate({action:'withdraw',...taskFields(legacy)},legacy,'11');
  assert.equal(withdrawn.handoff.status,'withdrawn'); assert.equal(withdrawn.ownerId,'11');
  assert.equal(propose(withdrawn).handoff.status,'pending');
});

test('exact criterion, link, scope, membership and expiry must still match at acceptance',()=>{
  const pending=propose(create());
  const accept={action:'accept',...taskFields(pending)};
  for(const changed of [{...pending,doneCondition:'A changed outcome'},
    {...pending,handoff:{...pending.handoff,evidenceUrl:'https://example.test/other'}},
    {...pending,handoffScope:{...pending.handoffScope,sessionId:'wrong-epoch'}},
    {...pending,handoff:{...pending.handoff,proposal:{...pending.handoff.proposal,taskVersion:1}}}])
    assert.throws(()=>mutate(accept,changed,'12'),/handoff changed/i);
  assert.throws(()=>mutate(accept,pending,'12',[recipients[0]]),/active recipient/);
  for(const handoffScope of [{...pending.handoffScope,actorId:'12'}, {workspaceId:pending.handoffScope.workspaceId}])
    assert.throws(()=>mutate(accept,{...pending,handoffScope},'12'),/scope is unavailable/);
  assert.throws(()=>applyStarterAction({task:pending,fields:new URLSearchParams(accept),actorId:'12',
    recipients,now:()=>pending.handoff.proposal.expiresAtMs}),/expired/);
  assert.throws(()=>mutate({...accept,provenance:'authenticated-human'},pending,'12'),/incomplete/);
  for(const evidenceUrl of ['https://example.test/faq?private=sample','https://example.test/faq#part',
    'https://EXAMPLE.test/faq','https://example.test/faq '])
    assert.throws(()=>mutate({action:'propose',...taskFields(create()),recipientId:'12',evidenceUrl},create()),/exact canonical/);
});

test('receipt history survives reproposal and refuses cap without deleting proof',()=>{
  let task=create();
  for(let n=0;n<8;n++){
    const actorId=task.ownerId, recipientId=actorId==='11'?'12':'11';
    const proposed=mutate({action:'propose',...taskFields(task),recipientId,evidenceUrl:'https://example.test/faq'},task,actorId);
    const before=task.handoffReceipts??[];
    task=mutate({action:'accept',...taskFields(proposed)},proposed,recipientId);
    assert.deepEqual(task.handoffReceipts.slice(0,-1),before);
    assert.equal(task.handoffReceipts.length,n+1);
  }
  const snapshot=JSON.stringify(task);
  assert.throws(()=>mutate({action:'propose',...taskFields(task),recipientId:'12',evidenceUrl:'https://example.test/faq'},task,'11'),/receipt limit/);
  assert.equal(JSON.stringify(task),snapshot);
  assert.match(renderStarter({task,actorId:'11',recipients}),/No history was removed/);
});
