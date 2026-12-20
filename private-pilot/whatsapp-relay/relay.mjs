// Server-side routing only. Inputs must already have authenticated provenance.
// No provider SDK, command interpreter, agent trigger or runtime credentials.
const token = /^[a-zA-Z0-9._:-]{1,180}$/;
const isToken = (x) => typeof x === 'string' && token.test(x);
const eventId = (x) => typeof x === 'string' && /^[A-Za-z0-9._:+/=_-]{1,512}$/.test(x);
const repoName = /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/;
const routeName = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/;
const oneLine = (s) => typeof s === 'string' && s.length > 0 && s.length <= 120 &&
  s === s.trim() && !/[\x00-\x1f\x7f]/.test(s);
const state = new Set(['accepted', 'rejected', 'needs_reconciliation']);
const textOK = (x) => typeof x === 'string' && x.length <= 4096 &&
  x.trim().length > 0 && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(x);

function validate(c, p) {
  if (!c || !isToken(c.workspace) || !isToken(c.ownerId) ||
      !isToken(c.channelId) || !isToken(c.caActorId) ||
      typeof c.repository !== 'string' || !repoName.test(c.repository) ||
      !Number.isSafeInteger(c.issue) || c.issue < 1 ||
      typeof c.routeName !== 'string' || !routeName.test(c.routeName) ||
      !oneLine(c.inboundLabel) || !oneLine(c.outboundPrefix)) {
    throw new TypeError('Invalid relay configuration');
  }
  if (!p || ['postComment', 'sendMessage'].some((k) => typeof p[k] !== 'function') ||
      ['claim', 'record'].some((k) => typeof p.receipts?.[k] !== 'function')) {
    throw new TypeError('Missing relay port');
  }
}

/*
 * receipts.claim(key) must perform atomic create-if-absent before transport.
 * receipts.record(key, { status }) finalizes a receipt for this claim.
 * A claim without a terminal record is never automatically retried.
 */
export function createRelay(config, ports) {
  validate(config, ports);
  const c = Object.freeze({...config});

  function authorise(event) {
    if (!event || event.workspace !== c.workspace || !eventId(event.id) ||
        !textOK(event.text)) return null;
    if (event.kind === 'owner-text' && event.channelId === c.channelId &&
        event.senderId === c.ownerId && event.text.startsWith(c.routeName + ':') &&
        /^[ \t]*\S/.test(event.text.slice(c.routeName.length + 1))) {
      // Preserve the owner's message, including the routing prefix and newlines.
      return ['postComment', {repository: c.repository, issue: c.issue,
        text: c.inboundLabel + '\n' + event.text}];
    }
    if (event.kind === 'ca-comment-created' && event.repository === c.repository &&
        event.issue === c.issue && event.actorId === c.caActorId &&
        event.text.startsWith(c.outboundPrefix) &&
        /^[ \t·:]/u.test(event.text.slice(c.outboundPrefix.length)) &&
        event.text.slice(c.outboundPrefix.length).replace(/^[ \t·:]+/u, '').trim()) {
      return ['sendMessage', {channelId: c.channelId, recipientId: c.ownerId,
        text: event.text}];
    }
    return null;
  }
  return Object.freeze({
    async receive(event) {
      const authorized = authorise(event);
      if (!authorized) return {status: 'ignored'};
      const [port, message] = authorized;
      const key = JSON.stringify([c.workspace, event.kind,
        event.kind === 'owner-text' ? c.channelId : c.repository, event.id]);
      try {
        const result = await ports.receipts.claim(key);
        if (result === false) return {status: 'duplicate'};
        if (result !== true) return {status: 'storage_unavailable'};
      } catch { return {status: 'storage_unavailable'}; }

      let status = 'needs_reconciliation';
      try {
        const response = await ports[port](message);
        if (state.has(response?.status)) status = response.status;
      } catch { /* The provider might have accepted. Never retry automatically. */ }
      try {
        await ports.receipts.record(key, {status});
      } catch {
        // Transport may have happened. Preserve the atomic claim and report uncertainty.
        return {status: 'needs_reconciliation'};
      }
      return {status};
    },
  });
}
