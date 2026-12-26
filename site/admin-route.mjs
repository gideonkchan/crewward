import {checkAdminCode, staffSessionUrl} from './midas-admin.mjs';
import {mountMailboxView} from './mailbox-view.mjs';
import {mountPrivateDesk} from './private-desk.mjs';
import {PairingAccessError} from './owner-pairing-prototype.mjs';
import {buildOwnerMailboxAdapters} from './midas-owner-wiring.mjs';

export function isAdminPath(pathname) {
  return /\/(?:admin|sign-in)\/?$/.test(pathname);
}

const message = {
  rejected: 'That administrator password was not accepted.',
  limited: 'Too many attempts. Wait and try again later.',
  blocked: 'Midas could not accept sign-in right now. Try again later or contact the site owner.',
  unavailable: 'Could not reach Midas sign-in. Try again shortly.',
};

export function mountAdminEntry(doc, page, check = checkAdminCode, {pairOwner, connectMailbox} = {}) {
  if (!isAdminPath(page.pathname)) return false;
  const entry = doc.getElementById('cw-admin-entry');
  if (entry) {
    doc.documentElement.classList.add('cw-admin-page');
    doc.title = 'CrewWard | Sign in';
    doc.body.replaceChildren(entry.content.cloneNode(true));
  }
  const panel = doc.querySelector('[data-admin-panel]');
  if (!panel) return false;
  panel.querySelector('[data-admin-back]').href = new URL(page.pathname.replace(/(?:admin|sign-in)\/?$/, ''), page.origin).href;
  const form = panel.querySelector('[data-admin-form]');
  const code = panel.querySelector('[data-admin-code]');
  const submit = panel.querySelector('[data-admin-submit]');
  const end = panel.querySelector('[data-admin-end]');
  const status = panel.querySelector('[data-admin-status]');
  const desk = panel.querySelector('[data-private-desk]');
  const meta = doc.querySelectorAll('meta[name="midas-site-data"]');
  const endpoint = meta.length === 1 ? meta[0].getAttribute('content') : null;
  if (!staffSessionUrl(endpoint)) return true;
  const pair = panel.querySelector('[data-admin-pair]');
  const cancelPair = panel.querySelector('[data-admin-pair-cancel]');
  const requestCode = panel.querySelector('[data-admin-request-code]');
  const pairStatus = panel.querySelector('[data-admin-pair-status]');
  function setPairStatus(text='') {
    if(pairStatus){pairStatus.textContent=text;pairStatus.hidden=!text;}
  }
  // No implicit connection, even when the shared Midas password is accepted.
  // The host must supply both a reviewed owner-pairing adapter and transport.
  const mailbox = pair && typeof pairOwner === 'function' && typeof connectMailbox === 'function'
    ? mountMailboxView(panel, doc, connectMailbox, {onExpiry:expireOwner,onAccessLost:expireAccess}) : null;
  const signInOnly = 'Midas accepted your administrator sign-in. Live agent connections are not set up yet.';
  let bearer, pairing;
  let busy = false, timer, proofTimer, generation = 0, deadline = 0, proofDeadline = 0, proofEpoch = 0, disposeDesk;
  let confirmedBefore = false;
  const MAX_PRESENTATION = 120_000;
  let requestCodeDeadline = 0;
  function clearRequestCode() {
    requestCodeDeadline = 0;
    if (requestCode) {
      if (requestCode.firstChild?.nodeType === 3) requestCode.firstChild.data = '';
      requestCode.textContent = '';
      requestCode.hidden = true;
    }
  }
  function stopPairing() {
    const pending = pairing;
    pairing = undefined;
    clearRequestCode();
    pending?.abort();
    if (cancelPair) cancelPair.hidden = true;
    if (pair) pair.disabled = false;
  }
  function endProof() {
    proofEpoch++;
    proofDeadline = 0;
    clearTimeout(proofTimer);
    mailbox?.end();
  }
  function reset(text) {
    generation++;
    busy = false;
    bearer = undefined;
    stopPairing();
    endProof();
    confirmedBefore = false;
    if (pair) { pair.hidden = true; pair.disabled = false; pair.textContent = 'Connect Codex Manager'; }
    deadline = 0;
    clearTimeout(timer);
    try { disposeDesk?.(); } finally {
      if (desk) { desk.replaceChildren(); desk.hidden = true; }
    }
    disposeDesk = undefined;
    panel.classList?.remove('cw-signed-in');
    form.hidden = false;
    code.value = '';
    code.disabled = submit.disabled = false;
    end.hidden = true;
    status.textContent = text;
    setPairStatus();
  }
  end.addEventListener('click', () => { reset('Signed out of this page.'); code.focus(); });
  const expire = () => {
    reset('This administrator sign-in expired. Enter your password again.');
    if (!doc.hidden) code.focus();
  };
  function reopenOwner(text) {
    if (!deadline || Date.now() >= deadline) return expire();
    stopPairing();
    endProof();
    if (pair) {
      pair.hidden = !bearer;
      pair.textContent = confirmedBefore ? 'Re-confirm owner access' : 'Connect Codex Manager';
    }
    status.textContent = text;
    setPairStatus(text);
  }
  function expireOwner() {
    const active = doc.activeElement;
    const focusWasMailbox = panel.querySelector('[data-mailbox]')?.contains?.(active) || active === cancelPair;
    reopenOwner('Owner confirmation expired. Re-confirm owner access to recover the current inbox. No question will be resent.');
    if (focusWasMailbox && !doc.hidden && !pair?.hidden) pair?.focus();
  }
  function expireAccess(kind) {
    if (kind === 'disabled') {
      // 404 can mean unconfigured/disabled. Mailbox view has already ended;
      // retain only the ordinary signed-in operations desk, not the bearer.
      stopPairing();
      proofEpoch++;
      proofDeadline = 0;
      clearTimeout(proofTimer);
      bearer = undefined;
      if (pair) pair.hidden = true;
      status.textContent = signInOnly;
      setPairStatus('The live inbox is not configured yet. Your administrator session is still active. No question was sent.');
      return;
    }
    // A server refusal cannot distinguish a revoked bearer from an expired
    // owner proof here. Fail closed; do not reuse a potentially revoked bearer.
    reset('Mailbox access was not verified. Sign in again to retry.');
    if (!doc.hidden) code.focus();
  }
  cancelPair?.addEventListener('click', () => {
    if (!pairing) return;
    reopenOwner('Owner confirmation cancelled. No question was sent. You can explicitly try again.');
    if (!pair?.hidden) pair?.focus();
  });
  pair?.addEventListener('click', async () => {
    if (!mailbox || !bearer || pairing || !deadline || pair.hidden || proofDeadline) return;
    if (Date.now() >= deadline) return expire();
    const ticket = generation;
    const request = new AbortController();
    const stillCurrent = () => ticket === generation && pairing === request && !request.signal.aborted;
    pairing = request;
    clearRequestCode();
    pair.disabled = true;
    if (cancelPair) cancelPair.hidden = false;
    status.textContent = 'Confirm workspace owner access in the separate window, or cancel here.';
    setPairStatus(status.textContent);
    let waitingForConfirmation = true;
    try {
      let confirmation = await pairOwner({endpoint, bearer, signal:request.signal, deadline,
        onRequestCode: (tag, validUntil) => {
          if (!waitingForConfirmation || !stillCurrent()) return;
          const now = Date.now();
          if (typeof tag !== 'string' || !/^[A-F0-9]{6}$/.test(tag) ||
              !Number.isFinite(validUntil) || validUntil <= now ||
              validUntil > deadline || validUntil - now > MAX_PRESENTATION) {
            clearRequestCode();
            return;
          }
          if (requestCode) {
            requestCodeDeadline = validUntil;
            requestCode.textContent = 'Request code: ' + tag + '. Compare with the code in Midas.';
            requestCode.hidden = false;
          }
        }});
      waitingForConfirmation = false;
      if (!stillCurrent()) return;
      clearRequestCode();
      if (Date.now() >= deadline) return expire();
      const now = Date.now();
      if (typeof confirmation?.proof !== 'string' || !confirmation.proof ||
          !Number.isSafeInteger(confirmation.expiresAt) || confirmation.expiresAt <= now ||
          confirmation.expiresAt - now > 300_000) throw new Error('Owner confirmation missing');
      // Local owner visibility is separate from administrator lifetime, and
      // cannot outlast the bounded server proof or the original admin deadline.
      proofDeadline = Math.min(deadline, confirmation.expiresAt, now + MAX_PRESENTATION);
      const proofTicket = ++proofEpoch;
      proofTimer = setTimeout(() => {if(ticket===generation&&proofTicket===proofEpoch)expireOwner();}, proofDeadline - now);
      const validUntil = proofDeadline;
      confirmedBefore = true;
      const initialRead = mailbox.start(endpoint, bearer, confirmation.proof,
        () => ticket === generation && proofTicket === proofEpoch && proofDeadline === validUntil &&
          Date.now() < validUntil && Date.now() < deadline);
      confirmation = undefined;
      await initialRead;
      if (!stillCurrent()) return;
      if (Date.now() >= deadline) return expire();
      if (Date.now() >= proofDeadline) return expireOwner();
      pair.hidden = true;
      status.textContent = 'Midas accepted your administrator sign-in. See the inbox below for the current connection status. No previous question was resent.';
      setPairStatus(status.textContent);
    } catch (error) {
      if (!stillCurrent()) return;
      if (Date.now() >= deadline) return expire();
      if (error instanceof PairingAccessError) return expireAccess(error.kind);
      reopenOwner('Workspace owner access was not verified. No question was sent. You can explicitly try again or sign out.');
    } finally {
      waitingForConfirmation = false;
      if (stillCurrent()) { pairing = undefined; clearRequestCode(); pair.disabled = false; if (cancelPair) cancelPair.hidden = true; }
    }
  });
  doc.defaultView?.addEventListener('pagehide', () => reset('Sign in again to continue.'));
  doc.addEventListener?.('visibilitychange', () => {
    if (!doc.hidden && deadline) {
      if (requestCodeDeadline && Date.now() >= requestCodeDeadline) clearRequestCode();
      if (Date.now() >= deadline) expire();
      else if (proofDeadline && Date.now() >= proofDeadline) expireOwner();
    }
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || form.hidden || !code.value) return;
    const ticket = generation;
    busy = true;
    code.disabled = submit.disabled = true;
    status.textContent = 'Checking with Midas…';
    let verifying, candidate, receiving = true;
    const receive = mailbox ? value => { if (receiving && ticket === generation) candidate = value; } : undefined;
    try { verifying = check(endpoint, code.value, undefined, receive); } catch { /* sign-in unavailable */ }
    code.value = '';
    const answer = await Promise.resolve(verifying).catch(() => ({kind:'unavailable'}));
    receiving = false;
    if (ticket !== generation) {candidate=undefined;return;}
    busy = false;
    if (answer?.kind !== 'accepted' || !Number.isFinite(answer.expiresInSeconds) || answer.expiresInSeconds <= 0) {
      candidate=undefined;
      reset(message[answer?.kind] ?? message.unavailable);
      code.focus();
      return;
    }
    form.hidden = true;
    end.hidden = false;
    status.textContent = signInOnly;
    if (mailbox && typeof candidate === 'string' && candidate) {
      bearer = candidate;
      pair.hidden = false;
      status.textContent = 'Midas accepted your administrator sign-in. Confirm workspace owner access to open the inbox.';
    }
    candidate=undefined;
    const adminLifetime = Math.min(answer.expiresInSeconds, 1800) * 1000;
    deadline = Date.now() + adminLifetime;
    timer = setTimeout(() => {if(ticket===generation)expire();}, adminLifetime);
    if (desk) {
      try {
        desk.hidden = false;
        panel.classList?.add('cw-signed-in');
        disposeDesk = mountPrivateDesk(desk,doc,{canUseSession:()=>ticket===generation&&deadline>0&&Date.now()<deadline});
      } catch {
        desk.replaceChildren();
        reset('The operations desk could not open. Sign in to retry.');
        code.focus();
      }
    } else end.focus();
  });
  reset('This password is checked by Midas and is not stored by CrewWard.');
  return true;
}

// Deliberately enable the existing, server-authorized mailbox only on the
// owner's exact published pilot hostname. Staging remains opt-in under the
// existing exact-origin and site-key build policy. This is not server approval.
export function ownerMailboxBuildSettings(pageOrigin, env = {}) {
  if (env.VITE_CREWWARD_MIDAS_ORIGIN === 'https://staging.midasapp.ai')
    return {enabled:env.VITE_CREWWARD_OWNER_MAILBOX,origin:env.VITE_CREWWARD_MIDAS_ORIGIN};
  if (pageOrigin !== 'https://crewward-c4ba92.midaslab.app') return {};
  if (env.VITE_CREWWARD_OWNER_MAILBOX === 'false' || (env.VITE_CREWWARD_MIDAS_ORIGIN && env.VITE_CREWWARD_MIDAS_ORIGIN !== 'https://www.midasapp.ai')) return {};
  return pageOrigin === 'https://crewward-c4ba92.midaslab.app'
    ? {enabled:'true',origin:'https://www.midasapp.ai'} : {};
}

if (typeof document !== 'undefined') mountAdminEntry(document, location, checkAdminCode,
  buildOwnerMailboxAdapters(ownerMailboxBuildSettings(location.origin, {
    VITE_CREWWARD_OWNER_MAILBOX: import.meta.env?.VITE_CREWWARD_OWNER_MAILBOX,
    VITE_CREWWARD_MIDAS_ORIGIN: import.meta.env?.VITE_CREWWARD_MIDAS_ORIGIN,
  })));
