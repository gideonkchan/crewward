import {mountPrivateDesk} from './private-desk.mjs';

export function isDemoPath(pathname) {
  return /\/(?:admin|sign-in)\/?$/.test(pathname);
}

// This entry has no authentication or live-adapter imports. It mounts a new,
// empty, in-memory demonstration desk, not an authenticated workspace.
export function mountDemoEntry(doc, page) {
  if (!isDemoPath(page.pathname)) return false;
  const entry = doc.getElementById('cw-demo-entry');
  if (entry) {
    doc.documentElement.classList.add('cw-admin-page');
    doc.title = 'CrewWard | Demo workspace';
    doc.body.replaceChildren(entry.content.cloneNode(true));
  }
  const panel = doc.querySelector('[data-demo-panel]');
  if (!panel) return false;
  const desk = panel.querySelector('[data-demo-desk]');
  const reset = panel.querySelector('[data-demo-reset]');
  const status = panel.querySelector('[data-demo-status]');
  panel.querySelector('[data-demo-back]').href = new URL(page.pathname.replace(/(?:admin|sign-in)\/?$/, ''), page.origin).href;
  let dispose, generation = 0;
  function clear() {
    generation++;
    try { dispose?.(); } finally { dispose = undefined; desk.replaceChildren(); }
  }
  function open() {
    clear();
    const ticket = generation;
    try {
      dispose = mountPrivateDesk(desk, doc, {demo: true, canUseSession: () => ticket === generation});
      status.textContent = 'Demo ready. No live connections.';
    } catch {
      clear();
      status.textContent = 'The demo could not open. Reload this page to try again.';
    }
  }
  reset.addEventListener('click', open);
  doc.defaultView?.addEventListener('pagehide', clear);
  doc.defaultView?.addEventListener('pageshow', e => { if (e.persisted) open(); });
  open();
  return true;
}

if (typeof document !== 'undefined') mountDemoEntry(document, location);
