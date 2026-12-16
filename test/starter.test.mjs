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
  assert.match(renderStarter({ task: pending, actorId: '12', recipients }), /Accept handoff/);
  assert.doesNotMatch(renderStarter({ task: pending, actorId: '13', recipients }), /Accept handoff/);
  assert.throws(() => mutate({ action: 'accept', ...taskFields(pending) }, pending, '13'), StarterInputError);
  const accepted = mutate({ action: 'accept', ...taskFields(pending) }, pending, '12');
  assert.equal(accepted.handoff.status, 'accepted');
  assert.equal(accepted.ownerId, '12');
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
