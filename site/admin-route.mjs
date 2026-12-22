import {checkAdminCode, staffSessionUrl} from './midas-admin.mjs';
import {mountMailboxView} from './mailbox-view.mjs';
import {mountPrivateDesk} from './private-desk.mjs';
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
  // No implicit connection, even when the shared Midas password is accepted.
  // The host must supply both a reviewed owner-pairing adapter and transport.
  const mailbox = pair && typeof pairOwner === 'function' && typeof connectMailbox === 'function'
    ? mountMailboxView(panel, doc, connectMailbox) : null;
  const signInOnly = 'Midas accepted your administrator sign-in. Live agent connections are not set up yet.';
  let bearer, pairing;
  let busy = false, timer, generation = 0, deadline = 0, disposeDesk;
  function reset(text) {
    generation++;
    busy = false;
    bearer = undefined;
    pairing?.abort();
    pairing = undefined;
    mailbox?.end();
    if (pair) { pair.hidden = true; pair.disabled = false; }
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
  }
  end.addEventListener('click', () => { reset('Signed out of this page.'); code.focus(); });
  const expire = () => {
    reset('This sign-in confirmation expired. Enter your password again.');
    if (!doc.hidden) code.focus();
  };
  pair?.addEventListener('click', async () => {
    if (!mailbox || !bearer || pairing || !deadline) return;
    if (Date.now() >= deadline) return expire();
    const ticket = generation;
    const request = new AbortController();
    pairing = request;
    pair.disabled = true;
    status.textContent = 'Checking workspace owner access…';
    try {
      const confirmation = await pairOwner({endpoint, bearer, signal:request.signal, deadline});
      if (ticket !== generation) return;
      if (Date.now() >= deadline) return expire();
      const now = Date.now();
      if (typeof confirmation?.proof !== 'string' || !confirmation.proof ||
          !Number.isSafeInteger(confirmation.expiresAt) || confirmation.expiresAt <= now ||
          confirmation.expiresAt - now > 300_000) throw new Error('Owner confirmation missing');
      // A first-party response's expiry is only a local visibility bound.
      // The server must still verify the signed proof for every request.
      deadline = Math.min(deadline, confirmation.expiresAt);
      clearTimeout(timer);
      timer = setTimeout(expire, deadline - now);
      await mailbox.start(endpoint, bearer, confirmation.proof);
      if (ticket !== generation) return;
      if (Date.now() >= deadline) return expire();
      bearer = undefined;
      pair.hidden = true;
      status.textContent = 'Midas accepted your administrator sign-in. See the inbox below for connection status.';
    } catch {
      if (ticket !== generation) return;
      mailbox.end();
      status.textContent = 'Workspace owner access was not verified. No question was sent.';
    } finally {
      if (ticket === generation) {pairing = undefined; pair.disabled = false;}
    }
  });
  doc.defaultView?.addEventListener('pagehide', () => reset('Sign in again to continue.'));
  doc.addEventListener?.('visibilitychange', () => {
    if (!doc.hidden && deadline && Date.now() >= deadline) expire();
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || form.hidden || !code.value) return;
    const ticket = generation;
    busy = true;
    code.disabled = submit.disabled = true;
    status.textContent = 'Checking with Midas…';
    let verifying, candidate;
    const receive = mailbox ? value => { if (ticket === generation) candidate = value; } : undefined;
    try { verifying = check(endpoint, code.value, undefined, receive); } catch { /* sign-in unavailable */ }
    code.value = '';
    const answer = await Promise.resolve(verifying).catch(() => ({kind:'unavailable'}));
    if (ticket !== generation) return;
    busy = false;
    if (answer?.kind !== 'accepted' || !Number.isFinite(answer.expiresInSeconds) || answer.expiresInSeconds <= 0) {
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
    deadline = Date.now() + answer.expiresInSeconds * 1000;
    timer = setTimeout(expire, answer.expiresInSeconds * 1000);
    if (desk) {
      try {
        desk.hidden = false;
        panel.classList?.add('cw-signed-in');
        disposeDesk = mountPrivateDesk(desk,doc);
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

if (typeof document !== 'undefined') mountAdminEntry(document, location, checkAdminCode,
  buildOwnerMailboxAdapters({
    enabled: import.meta.env?.VITE_CREWWARD_OWNER_MAILBOX,
    origin: import.meta.env?.VITE_CREWWARD_MIDAS_ORIGIN,
  }));
