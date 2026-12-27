import {checkAdminCode, staffSessionUrl} from './midas-admin.mjs';
import {mountMailboxView} from './mailbox-view.mjs';
import {mountPrivateDesk} from './private-desk.mjs';
import {buildAdminMailboxAdapters} from './midas-owner-wiring.mjs';
import {forgetMidasStaff} from './midas-build-policy.mjs';

export function isAdminPath(pathname) {
  return /\/(?:admin|sign-in)\/?$/.test(pathname);
}

const message = {
  rejected: 'That administrator password was not accepted.',
  limited: 'Too many attempts. Wait and try again later.',
  blocked: 'Midas could not accept sign-in right now. Try again later or contact the site owner.',
  unavailable: 'Could not reach Midas sign-in. Try again shortly.',
};

function agentStatusChannel(isCurrent) {
  let value='checking',retired=false;
  const listeners=new Set();
  const status=Object.freeze({
    get:()=>!retired&&isCurrent()?value:'unavailable',
    subscribe(listener){
      if(retired||!isCurrent()||typeof listener!=='function')return ()=>{};
      listeners.add(listener);return ()=>listeners.delete(listener);
    },
  });
  function publish(next){
    if(retired)return;
    const normalized=isCurrent()&&['checking','empty','waiting','answered','unknown'].includes(next)?next:'unavailable';
    if(normalized===value)return;
    value=normalized;
    for(const listener of [...listeners])try{listener(value);}catch{/* UI observer cannot control transport. */}
  }
  return {status,publish,end(){publish('unavailable');retired=true;listeners.clear();}};
}

export function mountAdminEntry(doc, page, check = checkAdminCode, {connectMailbox,mountDesk=mountPrivateDesk} = {}) {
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
  const heading = panel.querySelector('[data-admin-heading]');
  const help = panel.querySelector('[data-admin-help]');
  const agentHome = panel.querySelector('[data-admin-agent-home]');
  const mailboxNode = panel.querySelector('[data-mailbox]');
  const meta = doc.querySelectorAll('meta[name="midas-site-data"]');
  const endpoint = meta.length === 1 ? meta[0].getAttribute('content') : null;
  if (!staffSessionUrl(endpoint)) return true;
  // The reviewed server verifies the current administrator bearer, exact site
  // and current owner on every operation. No second confirmation or window.
  // This presentation does not grant access when the server refuses it.
  const mailbox = desk && agentHome && mailboxNode && typeof connectMailbox === 'function'
    ? mountMailboxView(panel, doc, connectMailbox, {onExpiry:expire,onAccessLost:expireAccess,onState:observeMailboxState,allowRejectedEdit:true}) : null;
  const signInOnly = 'Midas accepted your administrator sign-in. Live agent connections are not set up yet.';
  const signInInbox = 'Midas accepted your administrator sign-in. Open Talk to an agent to view the inbox.';
  const initialCheckFailed = 'Midas accepted your administrator sign-in. The inbox check failed. Open Talk to an agent to retry.';
  function observeMailboxState(value) {
    agentChannel?.publish(value);
    if (agentChannel && status.textContent === initialCheckFailed && ['empty','waiting','answered'].includes(value)) status.textContent = signInInbox;
  }
  let busy = false, timer, generation = 0, deadline = 0, disposeDesk, agentChannel;
  function setSignedInHeading(signedIn) {
    if (heading) heading.textContent = signedIn ? 'CrewWard workspace' : 'Sign in to CrewWard';
    if (help) help.hidden = signedIn;
    doc.title = signedIn ? 'CrewWard | Workspace' : 'CrewWard | Sign in';
  }
  function parkMailbox() {
    if (agentHome && mailboxNode) {
      agentHome.hidden = true;
      mailboxNode.hidden = true;
      if (mailboxNode.parentNode !== agentHome) agentHome.append(mailboxNode);
    }
  }
  function reset(text) {
    generation++;
    agentChannel?.end();agentChannel=undefined;
    busy = false;
    mailbox?.end();
    parkMailbox();
    forgetMidasStaff();
    deadline = 0;
    clearTimeout(timer);
    setSignedInHeading(false);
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
  const endSession = () => { reset('Signed out of this page.'); code.focus(); };
  end.addEventListener('click', endSession);
  function expire() {
    reset('This administrator sign-in expired. Enter your password again.');
    if (!doc.hidden) code.focus();
  }
  function expireAccess(kind) {
    if (kind === 'disabled') {
      // Server has no configured mailbox here. Keep only the ordinary operations
      // desk; an ended transport must never make another request with this bearer.
      forgetMidasStaff();
      status.textContent = signInOnly;
      return;
    }
    reset('Mailbox access was not verified. Sign in again to retry.');
    if (!doc.hidden) code.focus();
  }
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
    end.hidden = Boolean(desk);
    setSignedInHeading(true);
    status.textContent = signInOnly;
    const adminLifetime = Math.min(answer.expiresInSeconds, 1800) * 1000;
    deadline = Date.now() + adminLifetime;
    timer = setTimeout(() => {if(ticket===generation)expire();}, adminLifetime);
    if (desk) {
      try {
        desk.hidden = false;
        panel.classList?.add('cw-signed-in');
        if(mailbox&&typeof candidate==='string'&&candidate)
          agentChannel=agentStatusChannel(()=>ticket===generation&&deadline>0&&Date.now()<deadline);
        const agentPanels=agentChannel
          ? Object.freeze([Object.freeze({id:'codex-manager',label:'Codex Manager',content:mailboxNode,status:agentChannel.status})]) : Object.freeze([]);
        disposeDesk = mountDesk(desk,doc,{canUseSession:()=>ticket===generation&&deadline>0&&Date.now()<deadline,
          agentPanels,onEndSession:()=>{if(ticket===generation&&deadline>0)endSession();}});
      } catch {
        reset('The operations desk could not open. Sign in to retry.');
        code.focus();
        return;
      }
    } else end.focus();
    if (mailbox && typeof candidate === 'string' && candidate) {
      status.textContent = 'Midas accepted your administrator sign-in. Checking the inbox…';
      try {
        const initialRead = mailbox.start(endpoint, candidate, undefined,
          () => ticket === generation && deadline > 0 && Date.now() < deadline);
        candidate=undefined;
        await initialRead;
      } catch {
        candidate=undefined;
        if(ticket===generation && deadline > 0) expireAccess('denied');
        return;
      }
      if (ticket !== generation || !deadline) return;
      if (Date.now() >= deadline) return expire();
      if (status.textContent.endsWith('Checking the inbox…'))
        status.textContent = agentChannel?.status.get() === 'unknown' ? initialCheckFailed : signInInbox;
    }
    candidate=undefined;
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
  buildAdminMailboxAdapters(ownerMailboxBuildSettings(location.origin, {
    VITE_CREWWARD_OWNER_MAILBOX: import.meta.env?.VITE_CREWWARD_OWNER_MAILBOX,
    VITE_CREWWARD_MIDAS_ORIGIN: import.meta.env?.VITE_CREWWARD_MIDAS_ORIGIN,
  })));
