/** Private single-workspace HTTP app. The public Vite build never imports this module. */
const safeHeaders = {
  'cache-control': 'private, no-store, max-age=0',
  'content-security-policy': "default-src 'none'; style-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'x-robots-tag': 'noindex, nofollow',
};
const style = `:root{color-scheme:dark;--panel:#14243a;color:#eff6ff;background:#0b1628;font:1rem/1.55 system-ui,sans-serif}body{margin:0;padding:clamp(1rem,6vw,4rem)}main{max-width:44rem;margin:auto;background:var(--panel);padding:clamp(1.25rem,4vw,3rem);border-radius:1rem;border:1px solid #405572}h1{margin:.35rem 0;line-height:1.15;font-size:clamp(1.8rem,5vw,2.5rem)}h2{font-size:1.15rem;margin:0}section{padding:1rem 0;border-top:1px solid #405572}a{color:#9fece4}a:focus-visible,button:focus-visible{outline:3px solid #f9c575;outline-offset:4px}button,.cta{background:#9fece4;color:#102334;padding:.65rem 1rem;border:0;border-radius:.5rem;font:inherit;font-weight:650;display:inline-block}.wordmark{font-weight:750;letter-spacing:.12em;color:#9fece4;font-size:.8rem;text-transform:uppercase}.subtle{color:#cae0f2}`;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[c]);
const page = (title, body, status = 200) => new Response(
  '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
  + '<link rel="stylesheet" href="/workspace.css"><title>' + esc(title) + ' | CrewWard</title><main><p class="wordmark">CrewWard</p><h1>' + esc(title) + '</h1>' + body + '</main></html>',
  {status, headers: {'content-type': 'text/html; charset=utf-8'}},
);
const json = (data, status = 200) => Response.json(data, {status});
const signIn = (available) => page('Sign in to CrewWard', '<p>Private Midas Lab pilot. An invitation is required.</p>'
  + (available ? '<p><a class="cta" href="/auth/github/start">Continue with GitHub</a></p>'
    : '<p>Sign-in is not configured on this host.</p>'), available ? 200 : 503);
const knownStates = new Set(['connected', 'unavailable', 'not_configured']);
const knownStatus = new Set(['queued','running','succeeded','failed','cancelled','skipped','unknown',
  'pending','in_progress','completed','success','failure','timed_out','action_required','neutral','stale',
  'Finished without proof','Waiting','Reported failed','Verified','Failed','Running','Queued','Unknown','Cancelled','Previous revision']);
const safeDate = (s) => typeof s === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(s) && Number.isFinite(Date.parse(s)) ? s : null;
const githubShape = (value) => {
  const state = knownStates.has(value?.state) ? value.state : 'unavailable';
  const rows = state === 'connected' && Array.isArray(value.rows) ? value.rows.slice(0, 20).flatMap((row) => {
    if (typeof row?.label !== 'string' || !row.label.trim() || row.label.length > 80
      || typeof row.url !== 'string'
      || !/^https:\/\/github\.com\/midasappai\/midas\/actions\/runs\/[1-9]\d*(?:\/job\/[1-9]\d*)?$/.test(row.url)) return [];
    return [{label: row.label, status: knownStatus.has(row.status) ? row.status : 'unknown', updatedAt: safeDate(row.updatedAt), url: row.url}];
  }) : [];
  return {provider:'github', state, observedAt: safeDate(value?.observedAt), rows};
};
const native = [{provider:'codex_cloud', state:'not_connected'}, {provider:'claude_code',state:'not_connected'}];

function dashboard(github) {
  const status = github.state === 'connected' ? 'Connected. These are observed workflow results, not native agent sessions.'
    : github.state === 'not_configured' ? 'Not configured on this server.' : 'Unavailable. No current results can be verified.';
  return page('CrewWard workspace', '<p>Invite-only pilot. Read-only connections.</p>'
    + '<section><h2>GitHub Actions</h2><p>' + esc(status) + '</p>'
    + (github.observedAt ? '<p>Checked <time datetime="' + esc(github.observedAt) + '">' + esc(github.observedAt) + '</time></p>' : '')
    + (github.rows.length ? '<ul>' + github.rows.map((r) => '<li><a rel="noreferrer" href="' + esc(r.url) + '">'
      + esc(r.label) + '</a>: ' + esc(r.status) + (r.updatedAt ? ' · ' + esc(r.updatedAt) : '') + '</li>').join('') + '</ul>' : '')
    + '</section><section><h2>Native agent sessions</h2><ul><li>Codex Cloud: not connected</li>'
    + '<li>Claude Code: not connected</li></ul></section><p><a href="/workspace">Refresh</a></p>'
    + '<form method="post" action="/auth/logout"><button type="submit">Sign out</button></form>');
}

export function createWorkspaceApp({origin, auth, readEvidence, now = Date.now, cacheMs = 30_000}) {
  const base = new URL(origin);
  if (base.protocol !== 'https:' || base.origin !== origin) throw new Error('Set one canonical HTTPS origin');
  const available = Boolean(auth && typeof auth.authenticate === 'function');
  let current; let pending;
  async function read() {
    if (current && current.until > now()) return current.value;
    if (!pending) pending = Promise.resolve()
      .then(() => typeof readEvidence === 'function' ? readEvidence() : {state:'not_configured'})
      .then(githubShape, () => githubShape({state:'unavailable'}))
      .then((value) => { current = {value, until: now() + cacheMs}; return value; })
      .finally(() => { pending = undefined; });
    return pending;
  }
  const redirect = (location) => new Response(null,{status:303,headers:{location}});
  async function route(request) {
    const url = new URL(request.url);
    if (url.origin !== origin) return page('Not found', '', 404);
    const method = request.method;
    const path = url.pathname;
    if (path === '/auth/logout') {
      if (method !== 'POST') return page('Method not allowed','',405);
      if (request.headers.get('origin') !== origin) return page('Forbidden','',403);
      return available ? await auth.logout(request) : redirect('/sign-in');
    }
    if (method !== 'GET') return page('Method not allowed','',405);
    if (path === '/') return redirect('/workspace');
    if (path === '/workspace.css') return new Response(style,{headers:{'content-type':'text/css; charset=utf-8'}});
    if (path === '/sign-in') return signIn(available);
    if (path === '/auth/github/start') return available ? await auth.start(request) : signIn(false);
    if (path === '/auth/github/callback') return available ? await auth.callback(request) : signIn(false);
    if (path !== '/workspace' && path !== '/api/connections') return page('Not found','',404);
    const deny = () => path === '/api/connections' ? json({error:'Sign-in required'},401) : redirect('/sign-in');
    const member = available ? await auth.authenticate(request) : null;
    if (!member) return deny(); // Never read or expose the shared cache to an anonymous caller.
    const github = await read();
    const stillMember = await auth.authenticate(request);
    if (String(stillMember?.id) !== String(member.id) || !stillMember || member.id == null) return deny();
    return path === '/api/connections' ? json({github,native}) : dashboard(github);
  }
  return async (request) => {
    let response;
    try { response = await route(request); } catch { response = page('Workspace unavailable','<p>Try again later.</p>',503); }
    for (const [k,v] of Object.entries(safeHeaders)) response.headers.set(k,v);
    return response;
  };
}
