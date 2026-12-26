import { randomUUID } from 'node:crypto';
import { evaluateHandoffAcceptance, isApprovedEvidenceReference, isHandoffCriterion } from '../site/handoff-acceptance.mjs';

export class StarterInputError extends Error {}

const actions = {
  create: ['action', 'title', 'doneCondition'],
  propose: ['action', 'taskId', 'version', 'recipientId', 'evidenceUrl'],
  accept: ['action', 'taskId', 'version'],
  return: ['action', 'taskId', 'version', 'reason'],
  withdraw: ['action', 'taskId', 'version'],
};
const validId = (id) => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id);
const fail = (message) => { throw new StarterInputError(message); };
const escape = (value) => String(value).replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char]));

function field(fields, key, limit) {
  const allowsLines = key === 'doneCondition' || key === 'reason';
  const value = fields.get(key)?.trim().replace(/\r\n/g, '\n');
  const invalid = allowsLines ? /[\x00-\x09\x0b-\x1f\x7f]/ : /[\x00-\x1f\x7f]/;
  if (!value || value.length > limit || invalid.test(value)) {
    fail('Enter a valid ' + ({ title: 'title', doneCondition: 'definition of done', reason: 'reason', evidenceUrl: 'evidence link' }[key] ?? key) + '.');
  }
  return value;
}

const receiptCap = 8;
const proposalLifetimeMs = 7 * 24 * 60 * 60 * 1000;
const bindingKeys = ['schemaVersion','workspaceId','sessionId','taskId','taskVersion',
  'proposalId','fromId','recipientId','doneWhen','evidenceRef'];
const pickBinding = proposal => Object.fromEntries(bindingKeys.map(key => [key,proposal?.[key]]));
const sameBinding = (a,b) => bindingKeys.every(key => a?.[key] === b?.[key]);

function parseEvidence(fields) {
  const raw = fields.get('evidenceUrl');
  if (!isApprovedEvidenceReference(raw)) fail('Enter an HTTPS evidence link in its exact canonical form, without credentials, query or fragment.');
  return raw;
}
function newId(mintId) {
  const id = mintId();
  if (!validId(id)) throw Error('Invalid generated handoff ID');
  return id;
}
function validScope(scope) {
  return scope && typeof scope === 'object' && !Array.isArray(scope) && Object.keys(scope).length === 2 &&
    Object.hasOwn(scope,'workspaceId') && Object.hasOwn(scope,'sessionId') &&
    validId(scope.workspaceId) && validId(scope.sessionId);
}
function scopeFor(task,mintId) {
  if (task.handoffScope === undefined) {
    // Nonsecret single-pilot scope, shared by both members, independent of logins.
    return {workspaceId:newId(mintId),sessionId:newId(mintId)};
  }
  if (!validScope(task.handoffScope))
    fail('The handoff scope is unavailable.');
  return {workspaceId:task.handoffScope.workspaceId,sessionId:task.handoffScope.sessionId};
}
function historyFor(task) {
  if (task.handoffReceipts === undefined) return [];
  if (!Array.isArray(task.handoffReceipts) || task.handoffReceipts.length > receiptCap)
    fail('The handoff receipt history is unavailable.');
  return task.handoffReceipts;
}
function currentReceipt(task) {
  const h = task?.handoff, p = h?.proposal;
  if (h?.status !== 'accepted' || !p || !validScope(task.handoffScope) || !Array.isArray(task.handoffReceipts)) return null;
  const id = JSON.stringify([p.proposalId,'authenticated-human',p.recipientId]);
  const matches = task.handoffReceipts.filter(r => r?.receiptId === id);
  if (matches.length !== 1) return null;
  const r = matches[0];
  if (r.provenance !== 'authenticated-human' || r.disposition !== 'accept' ||
      r.actorId !== h.recipientId || task.ownerId !== h.recipientId ||
      r.taskVersion !== task.version - 1 || r.fromId !== h.fromId ||
      r.evidenceRef !== h.evidenceUrl || r.doneWhen !== task.doneCondition ||
      r.taskId !== task.id || r.workspaceId !== task.handoffScope?.workspaceId ||
      r.sessionId !== task.handoffScope?.sessionId || !sameBinding(r,p) ||
      !isApprovedEvidenceReference(r.evidenceRef) || !Number.isSafeInteger(r.recordedAtMs) ||
      !Number.isSafeInteger(p.createdAtMs) || !Number.isSafeInteger(p.expiresAtMs) ||
      r.recordedAtMs < p.createdAtMs || r.recordedAtMs >= p.expiresAtMs ||
      new Date(r.recordedAtMs).getTime() !== r.recordedAtMs || new Date(r.recordedAtMs).toISOString() !== h.decidedAt)
    return null;
  return r;
}

export function applyStarterAction({ task = null, fields, actorId, recipients = [], now = () => new Date(), createId = randomUUID, mintId = randomUUID } = {}) {
  if (!validId(actorId) || !(fields instanceof URLSearchParams)) fail('Could not verify this request.');
  const action = fields.get('action');
  if (!Object.hasOwn(actions, action)) fail('Choose a valid task action.');
  const expected = actions[action];
  if ([...fields.keys()].some((k) => !expected.includes(k)) || expected.some((k) => fields.getAll(k).length !== 1)) {
    fail('This form was incomplete. Reload and try again.');
  }
  const nowMs = new Date(now()).getTime();
  if (!Number.isSafeInteger(nowMs) || nowMs < 0 ||
      !Number.isFinite(new Date(nowMs + proposalLifetimeMs).getTime())) fail('The current time is unavailable.');
  const when = new Date(nowMs).toISOString();
  if (action === 'create') {
    if (task) fail('A starter task already exists.');
    const id = createId();
    if (!validId(id)) throw Error('Invalid generated task ID');
    return {
      id, version: 1, title: field(fields, 'title', 120),
      doneCondition: field(fields, 'doneCondition', 400),
      ownerId: actorId, createdAt: when, updatedAt: when, handoff: null,
    };
  }
  if (!task || !Number.isSafeInteger(task.version) || task.version < 1 ||
      task.version >= Number.MAX_SAFE_INTEGER || fields.get('taskId') !== task.id ||
      fields.get('version') !== String(task.version)) {
    fail('The task changed. Reload before trying again.');
  }
  const next = { ...task, version: task.version + 1, updatedAt: when };
  const h = task.handoff;
  if (action === 'propose') {
    if (task.ownerId !== actorId || h?.status === 'pending') fail('Only the current owner can send a new handoff.');
    const recipientId = fields.get('recipientId');
    if (!validId(recipientId) || recipientId === actorId || !recipients.some((member) => member.id === recipientId)) {
      fail('Choose a different active workspace member.');
    }
    const history = historyFor(task);
    if (history.length >= receiptCap) fail('The receipt limit has been reached. No history was removed.');
    const evidenceUrl = parseEvidence(fields);
    if (!isHandoffCriterion(task.doneCondition)) fail('The definition of done cannot be bound to this handoff.');
    const scope = scopeFor(task,mintId);
    const proposalId = newId(mintId);
    if (proposalId === h?.proposal?.proposalId || history.some(r => r?.proposalId === proposalId))
      fail('Could not create a unique handoff proposal.');
    next.handoffScope = scope;
    next.handoffReceipts = history;
    next.handoff = {
      status:'pending',fromId:actorId,recipientId,evidenceUrl,
      proposedAt:when,decidedAt:null,reason:null,
      proposal:{schemaVersion:1,...scope,taskId:task.id,taskVersion:next.version,proposalId,fromId:actorId,
        recipientId,doneWhen:task.doneCondition,evidenceRef:evidenceUrl,state:'pending',
        createdAtMs:nowMs,expiresAtMs:nowMs+proposalLifetimeMs},
    };
    return next;
  }
  if (action === 'withdraw') {
    if (h?.status !== 'pending' || task.ownerId !== actorId || h.fromId !== actorId)
      fail('Only the current owner can withdraw this pending handoff.');
    next.handoff = {...h,status:'withdrawn',decidedAt:when,reason:null};
    return next;
  }
  if (h?.status !== 'pending' || h.recipientId !== actorId || !recipients.some(member => member.id === actorId)) {
    fail('Only the named active recipient can respond to this pending handoff.');
  }
  if (action === 'return') {
    next.handoff = {...h,status:'returned',decidedAt:when,reason:field(fields,'reason',400)};
    return next;
  }
  // Legacy pending proposals lack an exact binding. Return or withdraw and
  // propose again; never fabricate a receipt for a historical decision.
  if (!h.proposal || !task.handoffScope) fail('This older handoff has no revision-bound proposal. Return it or ask the owner to withdraw and propose again.');
  const history = historyFor(task);
  if (history.length >= receiptCap) fail('The receipt limit has been reached. No history was removed.');
  const request = pickBinding(h.proposal);
  const scope = scopeFor(task,mintId);
  if (h.fromId !== request.fromId || h.recipientId !== request.recipientId || h.evidenceUrl !== request.evidenceRef)
    fail('The handoff changed. Return it and ask the owner to propose again.');
  const result = evaluateHandoffAcceptance({
    task:{...scope,taskId:task.id,taskVersion:task.version,ownerId:task.ownerId,status:'open',
      doneWhen:task.doneCondition,evidenceRef:h.evidenceUrl},
    pending:h.proposal,request,
    actorContext:{workspaceId:scope.workspaceId,sessionId:scope.sessionId,kind:'authenticated-human',actorId},
    priorReceipt:history.find(r => r?.proposalId === request.proposalId) ?? null,nowMs,
  });
  if (!result.ok || result.disposition !== 'accept')
    fail(result.code === 'proposal-expired' ? 'This handoff expired. Return it or ask the owner to propose again.' :
      'The handoff changed or was already accepted. Reload before trying again.');
  // Caller is the existing single-process store.update transaction. Persist the
  // receipt and ownership in the same returned state; no multi-process claim.
  next.handoff = {...h,status:'accepted',decidedAt:when,reason:null};
  next.handoffReceipts = [...history,result.receipt];
  next.ownerId = actorId;
  return next;
}

export function renderStarter({ task = null, actorId, recipients = [], error = '' } = {}) {
  const label = (id) => id === actorId ? 'You' : (recipients.find((member) => member.id === id)?.label ?? 'Workspace member');
  const form = (action, content) => '<form method="post" action="/workspace/starter">' +
    '<input type="hidden" name="action" value="' + action + '">' +
    (task ? '<input type="hidden" name="taskId" value="' + escape(task.id) + '">' +
      '<input type="hidden" name="version" value="' + escape(task.version) + '">' : '') +
    content + '</form>';
  let body;
  if (!task) {
    body = '<h3>Your first real task</h3>' + form('create',
      '<p><label>Task title <input name="title" required maxlength="120"></label></p>' +
      '<p><label>Definition of done <textarea name="doneCondition" required maxlength="400"></textarea></label></p>' +
      '<button type="submit">Create task</button>');
  } else {
    const h = task.handoff;
    const receipt = currentReceipt(task);
    const states = { pending: 'Awaiting acceptance', accepted: receipt ? 'Accepted by signed-in human recipient' : 'Historical acceptance — no revision-bound receipt', returned: 'Returned to sender', withdrawn: 'Withdrawn by owner' };
    const href = h?.evidenceUrl;
    let evidence = '';
    if (href) {
      evidence = isApprovedEvidenceReference(href) ? '<p><a href="' + escape(href) +
        '" target="_blank" rel="noopener noreferrer">Open linked evidence</a> (not verified by CrewWard)</p>' : '<p>Evidence link unavailable.</p>';
    }
    const receiptDetail = receipt ? '<p>Accepted at ' + escape(new Date(receipt.recordedAtMs).toISOString()) +
      ' · task revision ' + escape(receipt.taskVersion) + '. This confirms the named human accepted the handoff, not that the task is complete or the evidence verified.</p>' : '';
    const expiry = h?.proposal?.expiresAtMs;
    const pendingDetail = h?.status === 'pending' && Number.isSafeInteger(expiry) && Number.isFinite(new Date(expiry).getTime()) ? '<p>Acceptance expires ' +
      escape(new Date(expiry).toISOString()) + '.</p>' : '';
    body = '<h3>Your first real task</h3><h3>' + escape(task.title) + '</h3>' +
      '<p><strong>Owner:</strong> ' + escape(label(task.ownerId)) + '</p>' +
      '<p><strong>Definition of done:</strong> ' + escape(task.doneCondition) + '</p>' +
      (h ? '<h3>Handoff</h3><p><strong>Status:</strong> ' + escape(states[h.status] ?? 'Unknown') +
        ' · <strong>To:</strong> ' + escape(label(h.recipientId)) + '</p>' + evidence + receiptDetail + pendingDetail +
        (h.reason ? '<p><strong>Return reason:</strong> ' + escape(h.reason) + '</p>' : '') : '');
    if (h?.status === 'pending' && h.recipientId === actorId && recipients.some(member => member.id === actorId)) {
      body += (h.proposal ? form('accept', '<button type="submit">Accept handoff</button>') : '<p>This older handoff has no revision-bound proposal. Return it so the owner can propose again.</p>') +
        form('return', '<p><label>Reason for returning <textarea name="reason" maxlength="400" required></textarea></label></p>' +
          '<button type="submit">Return handoff</button>');
    } else if (task.ownerId === actorId && h?.status === 'pending') {
      body += form('withdraw','<button type="submit">Withdraw pending handoff</button>');
    } else if (task.ownerId === actorId && h?.status !== 'pending') {
      const options = recipients.filter(({ id }) => validId(id) && id !== actorId).map(({ id, label }) =>
        '<option value="' + escape(id) + '">' + escape(label) + '</option>').join('');
      body += task.handoffReceipts?.length >= receiptCap ? '<p>The receipt limit has been reached. No history was removed.</p>' : options ? form('propose',
        '<p><label>Hand off to <select name="recipientId" required><option value="">Choose a member</option>' + options + '</select></label></p>' +
        '<p><label>Evidence link <input name="evidenceUrl" type="url" required maxlength="2048" placeholder="https://"></label></p>' +
        '<p>Use the exact HTTPS evidence link without query, fragment or credentials. It expires in 7 days.</p><button type="submit">Propose handoff</button>') :
        '<p>A second active member is needed for a real handoff. You can still create your task and define what done means.</p>';
    }
  }
  return '<section aria-label="Start from scratch"><h2>Start from scratch</h2>' +
    '<p>No AI account or repository needed. Role templates describe responsibilities; they don’t start agents.</p>' +
    '<details><summary>Starter role template</summary><dl>' +
    '<dt>Owner</dt><dd>Chooses the outcome and assigns the work.</dd>' +
    '<dt>Builder</dt><dd>Does the work and links the result.</dd>' +
    '<dt>Reviewer</dt><dd>Accepts or returns the handoff against the definition of done.</dd></dl></details>' +
    '<details><summary>See a sample handoff</summary><p><strong>Example only:</strong> Draft an FAQ. It is done when three questions have approved answers and all links work. The builder links the draft; the reviewer accepts or returns it with a reason. This example is not saved to your workspace.</p></details>' +
    (error ? '<p role="alert">' + escape(error) + '</p>' : '') + body + '</section>';
}

