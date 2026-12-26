import {runRelayDemo} from './whatsapp-relay/mock.mjs';
import {renderSignIn, signInStyles, recoverSignIn} from './sign-in.mjs';
import {renderStarter, applyStarterAction, StarterInputError} from './starter.mjs';
import {renderBringTeam, validateBringTeam} from './bring-team.mjs';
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
const style = `:root{color-scheme:dark;--panel:#14243a;color:#eff6ff;background:#0b1628;font:1rem/1.55 system-ui,sans-serif}body{margin:0;padding:clamp(1rem,6vw,4rem)}main{max-width:44rem;margin:auto;background:var(--panel);padding:clamp(1.25rem,4vw,3rem);border-radius:1rem;border:1px solid #405572}h1{margin:.35rem 0;line-height:1.15;font-size:clamp(1.8rem,5vw,2.5rem)}h2{font-size:1.15rem;margin:0}section{padding:1rem 0;border-top:1px solid #405572}a{color:#9fece4}a:focus-visible,button:focus-visible{outline:3px solid #f9c575;outline-offset:4px}form label{display:block;margin:.6rem 0}input,select,textarea{display:block;width:min(100%,28rem);box-sizing:border-box;font:inherit;padding:.35rem;margin:.2rem 0 .7rem}a,dd{overflow-wrap:anywhere}button,.cta{background:#9fece4;color:#102334;padding:.65rem 1rem;border:0;border-radius:.5rem;font:inherit;font-weight:650;display:inline-block}.wordmark{font-weight:750;letter-spacing:.12em;color:#9fece4;font-size:.8rem;text-transform:uppercase}.subtle{color:#cae0f2}`;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[c]);
const page = (title, body, status = 200) => new Response(
  '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
  + '<link rel="stylesheet" href="/workspace.css"><title>' + esc(title) + ' | CrewWard</title><main><p class="wordmark">CrewWard</p><h1>' + esc(title) + '</h1>' + body + '</main></html>',
  {status, headers: {'content-type': 'text/html; charset=utf-8'}},
);
const json = (data, status = 200) => Response.json(data, {status});
const signIn = (available, notice) => page('Sign in to CrewWard', renderSignIn({available, notice}), available ? 200 : 503);
const knownStates = new Set(['connected', 'partial', 'unavailable', 'not_configured']);
const knownStatus = new Set(['queued','running','succeeded','failed','cancelled','skipped','unknown',
  'pending','in_progress','completed','success','failure','timed_out','action_required','neutral','stale',
  'Finished without proof','Waiting','Reported failed','Verified','Failed','Running','Queued','Unknown','Cancelled','Previous revision']);
const safeDate = (s) => typeof s === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(s) && Number.isFinite(Date.parse(s)) ? s : null;
const githubShape = (value) => {
  const state = knownStates.has(value?.state) ? value.state : 'unavailable';
  const rows = ['connected','partial'].includes(state) && Array.isArray(value.rows) ? value.rows.slice(0, 20).flatMap((row) => {
    if (typeof row?.label !== 'string' || !row.label.trim() || row.label.length > 80
      || typeof row.url !== 'string'
      || !/^https:\/\/github\.com\/midasappai\/midas\/actions\/runs\/[1-9]\d*(?:\/job\/[1-9]\d*)?$/.test(row.url)) return [];
    return [{label: row.label, status: knownStatus.has(row.status) ? row.status : 'unknown', updatedAt: safeDate(row.updatedAt), url: row.url}];
  }) : [];
  const lanes = Array.isArray(value?.lanes) ? value.lanes.slice(0,4).flatMap(lane =>
    typeof lane?.label === 'string' && lane.label.length <= 80 && ['observed','missing','unavailable'].includes(lane.state)
      ? [{label:lane.label,state:lane.state}] : []) : [];
  return {provider:'github', state, observedAt: safeDate(value?.observedAt), rows, lanes};
};
const native = [{provider:'codex_cloud', state:'not_connected'}, {provider:'claude_code',state:'not_connected'}];

function dashboard(github, relayDemoEnabled) {
  const status = github.state === 'connected' ? 'Connected. These are observed workflow results, not native agent sessions.'
    : github.state === 'partial' ? 'Partial coverage. A lane with no verified result is not idle or failed.'
    : github.state === 'not_configured' ? 'Not configured on this server.' : 'Unavailable. No current results can be verified.';
  return page('CrewWard workspace', '<p>Invite-only pilot. Connections are read-only; tasks and handoffs stay in this workspace.</p>'
    + '<nav aria-label="Get started"><p><a class="cta" href="/onboarding/bring-team">Bring your team</a> <a class="cta" href="/workspace/starter">Start from scratch</a></p></nav>'
    + '<section><h2>GitHub Actions</h2><p>' + esc(status) + '</p>'
    + (github.observedAt ? '<p>Checked <time datetime="' + esc(github.observedAt) + '">' + esc(github.observedAt) + '</time></p>' : '')
    + (github.lanes.length ? '<ul>' + github.lanes.map(l => '<li>'+esc(l.label)+': '+esc(({observed:'Observed',missing:'No run verified for this revision',unavailable:'Source unavailable'})[l.state])+'</li>').join('')+'</ul>' : '')
    + (github.rows.length ? '<ul>' + github.rows.map((r) => '<li><a rel="noreferrer" href="' + esc(r.url) + '">'
      + esc(r.label) + '</a>: ' + esc(r.status) + (r.updatedAt ? ' · ' + esc(r.updatedAt) : '') + '</li>').join('') + '</ul>' : '')
    + '</section>'
    + (relayDemoEnabled ? '<section><h2>WhatsApp relay</h2><p>Sample only. No WhatsApp account is connected.</p>'
      + '<p><a href="/workspace/whatsapp-relay">Open relay demo</a></p></section>' : '')
    + '<section><h2>Native agent sessions</h2><ul><li>Codex Cloud: not connected</li>'
    + '<li>Claude Code: not connected</li></ul></section><p><a href="/workspace">Refresh</a></p>'
    + '<form method="post" action="/auth/logout"><button type="submit">Sign out</button></form>');
}

export function createWorkspaceApp({origin, auth, readEvidence, store, members = async () => [], now = Date.now, cacheMs = 30_000, whatsappRelayDemo = false}) {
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
    const relayDemoEnabled = whatsappRelayDemo === true;
    const method = request.method;
    const path = url.pathname;
    if (path === '/auth/logout') {
      if (method !== 'POST') return page('Method not allowed','',405);
      if (request.headers.get('origin') !== origin) return page('Forbidden','',403);
      return available ? await auth.logout(request) : redirect('/sign-in');
    }
    const onboarding = path === '/workspace/starter' || path === '/onboarding/bring-team';
    if (method !== 'GET' && !(onboarding && method === 'POST')) return page('Method not allowed','',405);
    if (onboarding && method === 'POST' && request.headers.get('origin') !== origin) return page('Forbidden','',403);
    if (path === '/') return redirect('/workspace');
    if (path === '/workspace.css') return new Response(style+signInStyles,{headers:{'content-type':'text/css; charset=utf-8'}});
    if (path === '/sign-in') return signIn(available, url.searchParams.get('notice'));
    if (path === '/auth/github/start') return available ? recoverSignIn(await auth.start(request)) : signIn(false);
    if (path === '/auth/github/callback') return available ? recoverSignIn(await auth.callback(request)) : signIn(false);
    const relayPage = relayDemoEnabled && path === '/workspace/whatsapp-relay';
    if (!onboarding && !relayPage && path !== '/workspace' && path !== '/api/connections') return page('Not found','',404);
    const deny = () => path === '/api/connections' ? json({error:'Sign-in required'},401) : redirect('/sign-in');
    const member = available ? await auth.authenticate(request) : null;
    if (!member || member.id == null) return deny(); // Never expose data to an anonymous caller.
    if (relayPage) {
      const counts = await runRelayDemo();
      const again = await auth.authenticate(request);
      if (again?.id == null || String(again.id) !== String(member.id)) return deny();
      return page('WhatsApp relay demo', '<p>Local simulation. No WhatsApp account is connected and no message was sent.</p>'
        + '<ul><li>Sample owner messages accepted: ' + esc(counts.inbound) + '</li>'
        + '<li>Sample replies accepted: ' + esc(counts.outbound) + '</li>'
        + '<li>Sample duplicates ignored: ' + esc(counts.duplicates) + '</li></ul>'
        + '<p><a href="/workspace">Back to workspace</a></p>');
    }
    if (onboarding) {
      const actorId = String(member.id);
      if (!/^[1-9]\d{0,19}$/.test(actorId)) return deny();
      const stillAuthorized = async () => {
        const again = await auth.authenticate(request);
        return again?.id != null && String(again.id) === actorId;
      };
      const isStarter = path === '/workspace/starter';
      const heading = isStarter ? 'Start from scratch' : 'Bring your team';
      const nav = '<p><a href="/workspace">Back to workspace</a></p>';
      if (!store) return page(heading,nav+'<p>Onboarding storage is not configured on this host.</p>',503);
      const render = async (error = '', status = 200) => {
        const [state,recipients] = await Promise.all([store.read(),members()]);
        if (!(await stillAuthorized())) return deny();
        const entry = state.teams[actorId];
        return page(heading,nav+(isStarter
          ? renderStarter({task:state.task,actorId,recipients,error})
          : renderBringTeam({record:entry?.record??null,version:entry?.version??0,error})),status);
      };
      if (method === 'GET') return render();
      if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/x-www-form-urlencoded')
        return page('Unsupported form','',415);
      const raw = await request.text();
      if (Buffer.byteLength(raw) > 8192) return page('Form is too large','',413);
      const fields = new URLSearchParams(raw);
      if ([...fields.keys()].length !== new Set(fields.keys()).size) return page('Invalid form','',400);

      class FormError extends Error {}
      class NoAccess extends Error {}
      try {
        await store.update(async state => {
          if (!(await stillAuthorized())) throw new NoAccess();
          if (isStarter) {
            const recipients = await members();
            if (!(await stillAuthorized())) throw new NoAccess();
            return {...state,task:applyStarterAction({task:state.task,fields,actorId,recipients,now})};
          }
          const old = state.teams[actorId];
          if (fields.get('version') !== String(old?.version??0)) throw new FormError('This setup has changed. Review it before saving.');
          const result = validateBringTeam(Object.fromEntries(fields));
          if (!result.ok) throw new FormError(result.error);
          return {...state,teams:{...state.teams,[actorId]:{version:(old?.version??0)+1,record:result.value}}};
        });
      } catch (error) {
        if (error instanceof NoAccess) return deny();
        if (error instanceof FormError || error instanceof StarterInputError) return render(error.message,422);
        throw error;
      }
      if (!(await stillAuthorized())) return deny();
      return redirect(path);
    }
    const github = await read();
    const stillMember = await auth.authenticate(request);
    if (String(stillMember?.id) !== String(member.id) || !stillMember || member.id == null) return deny();
    return path === '/api/connections' ? json({github,native}) : dashboard(github, relayDemoEnabled);
  }
  return async (request) => {
    let response;
    try { response = await route(request); } catch { response = page('Workspace unavailable','<p>Try again later.</p>',503); }
    for (const [k,v] of Object.entries(safeHeaders)) response.headers.set(k,v);
    return response;
  };
}
