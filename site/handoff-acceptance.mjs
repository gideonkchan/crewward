// Pure handoff acceptance decision; no storage, network, login or task mutation.
// TRUST BOUNDARY: pending/task/priorReceipt and actorContext must be supplied by
// the trusted host, never copied from a request body. This module cannot verify
// an identity. Only the host can authorize an actor or atomically consume a
// proposal; a browser label or provider name is not authentication.

const bindingKeys = ['schemaVersion','workspaceId','sessionId','taskId','taskVersion',
  'proposalId','fromId','recipientId','doneWhen','evidenceRef'];
const scopeKeys = ['workspaceId','sessionId','taskId'];
const exactKeys = (value, keys) => value !== null && typeof value === 'object' &&
  !Array.isArray(value) && Object.keys(value).length === keys.length &&
  keys.every(key => Object.hasOwn(value,key));
const id = value => typeof value === 'string' && /^[A-Za-z0-9._:-]{1,128}$/u.test(value);
const time = value => Number.isSafeInteger(value) && value >= 0;
const version = value => Number.isSafeInteger(value) && value >= 1;
export const isHandoffCriterion = value => typeof value === 'string' && value.length <= 1000 &&
  value.trim().length > 0 && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(value);
const match = (a,b,keys) => keys.every(key => a[key] === b[key]);
const failure = code => Object.freeze({ok:false,code});

// Preserve the approved URL exactly. Do not normalize or silently drop portions.
// Same conservative URL policy as the prepared packet (no query, fragment,
// credentials or whitespace). URL validity is not evidence verification.
export function isApprovedEvidenceReference(value) {
  if (typeof value !== 'string' || value.length > 2048 ||
      !/^https:\/\//u.test(value) || /[\s\\?#]/u.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname.includes('.') &&
      !url.username && !url.password && url.href === value;
  } catch { return false; }
}
function validBinding(binding) {
  return binding.schemaVersion === 1 &&
    ['workspaceId','sessionId','taskId','proposalId','fromId','recipientId'].every(key => id(binding[key])) &&
    version(binding.taskVersion) && binding.fromId !== binding.recipientId &&
    isHandoffCriterion(binding.doneWhen) && isApprovedEvidenceReference(binding.evidenceRef);
}

// request repeats the exact approved binding; nowMs and context are trusted.
// Both accepted and operator-reported results are *proposals* for host commit,
// not proof that a handoff was actually persisted or an outcome completed.
// Retain priorReceipt by workspaceId, sessionId and receiptId. Operator reports
// have a separate receiptId and must never consume the pending proposal.
// Host must compare-and-swap current task revision, pending proposal, and receipt
// uniqueness in one transaction; otherwise a concurrent call could win twice.
export function evaluateHandoffAcceptance(input={}) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return failure('invalid-request');
  const {task,pending,request,actorContext,priorReceipt=null,nowMs}=input;
  if (!exactKeys(request,bindingKeys) || !validBinding(request)) return failure('invalid-request');
  if (!time(nowMs)) return failure('invalid-clock');
  if (!exactKeys(actorContext,['kind','actorId','workspaceId','sessionId']) ||
      !id(actorContext.actorId) || !match(actorContext,request,['workspaceId','sessionId'])) return failure('invalid-actor-context');
  if (!['authenticated-human','operator-recorded'].includes(actorContext.kind)) return failure('unsupported-provenance');
  if (actorContext.kind === 'authenticated-human' && actorContext.actorId !== request.recipientId) return failure('wrong-recipient');
  // An operator report can only record the authenticated operator's assertion,
  // not impersonate the recipient, transfer ownership or verify evidence.
  const receiptId = JSON.stringify([request.proposalId,actorContext.kind,actorContext.actorId]);
  if (priorReceipt !== null) {
    if (!exactKeys(priorReceipt,[...bindingKeys,'receiptId','actorId','provenance','recordedAtMs','disposition']) ||
        !validBinding(priorReceipt) || !match(priorReceipt,request,bindingKeys) ||
        priorReceipt.receiptId !== receiptId || priorReceipt.actorId !== actorContext.actorId ||
        priorReceipt.provenance !== actorContext.kind || !time(priorReceipt.recordedAtMs) ||
        priorReceipt.disposition !== (actorContext.kind === 'authenticated-human'?'accept':'record-only'))
      return failure('receipt-conflict');
    return failure('duplicate-receipt');
  }
  if (!task || !match(task,request,scopeKeys)) return failure('scope-mismatch');
  if (task.taskVersion !== request.taskVersion) return failure('stale-version');
  if (!['open','blocked'].includes(task.status) || task.ownerId !== request.fromId ||
      task.doneWhen !== request.doneWhen || task.evidenceRef !== request.evidenceRef) return failure('task-mismatch');
  if (!pending) return failure('no-pending-handoff');
  if (!exactKeys(pending,[...bindingKeys,'state','createdAtMs','expiresAtMs']) ||
      !validBinding(pending) || !match(pending,request,bindingKeys)) return failure('proposal-mismatch');
  if (pending.state !== 'pending') return failure('no-pending-handoff');
  if (!time(pending.createdAtMs) || !time(pending.expiresAtMs) ||
      pending.createdAtMs >= pending.expiresAtMs || nowMs < pending.createdAtMs ||
      nowMs >= pending.expiresAtMs) return failure('proposal-expired');
  const disposition = actorContext.kind === 'authenticated-human'?'accept':'record-only';
  const receipt = Object.freeze({...request,receiptId,actorId:actorContext.actorId,
    provenance:actorContext.kind,recordedAtMs:nowMs,disposition});
  return Object.freeze({ok:true,disposition,receipt});
}
