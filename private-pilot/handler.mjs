/**
 * Sample-only private pilot boundary. Host this separately from the static Vite
 * app. All adapters are trusted server-side functions, not request metadata.
 *
 * verifyIdentity(request) must validate the session through the chosen identity
 * provider (signature, issuer, audience, expiry and revocation as applicable)
 * and return {issuer, subject}, or null. It must not trust asserted identity
 * headers. isWorkspaceMember receives this principal and the exact workspace ID;
 * it must perform a fresh, authoritative membership read and return true only
 * for active members. readSampleDashboard may return null for an absent fixture.
 * Never point this sample handler at a real workspace or production data store.
 */
const route = /^\/api\/workspaces\/([a-z0-9][a-z0-9-]{0,62})\/dashboard$/;
const text = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
const allowedStates = new Set(['Scheduled', 'Running', 'Needs attention', 'Done with proof', 'Unknown']);
const memberKey = (identity, issuer) => identity?.issuer === issuer && text(identity?.subject, 240)
  ? Object.freeze({issuer, subject: identity.subject}) : null;

function sampleProjection(source) {
  if (source?.fixtureMode !== true || !Array.isArray(source.rows) || source.rows.length > 100 ||
    !text(source.title, 120)) return null;
  const rows = [];
  for (const row of source.rows) {
    if (!text(row?.workflow, 120) || !allowedStates.has(row.status) || !text(row.owner, 120)) return null;
    rows.push({workflow: row.workflow, status: row.status, owner: row.owner});
  }
  return {fixtureMode: true, title: source.title, rows};
}

export function createPrivatePilotHandler({
  allowedIssuer, verifyIdentity, isWorkspaceMember, readSampleDashboard
} = {}) {
  const configured = text(allowedIssuer, 300) &&
    [verifyIdentity, isWorkspaceMember, readSampleDashboard].every(fn => typeof fn === 'function');

  return async function privatePilot(request, response) {
    const send = (status, payload) => {
      response.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'private, no-store, max-age=0',
        'x-content-type-options': 'nosniff',
        'x-robots-tag': 'noindex, nofollow',
        'cross-origin-resource-policy': 'same-origin',
        'content-security-policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'"
      });
      response.end(JSON.stringify(payload));
    };
    const match = route.exec(request.url ?? '');
    if (!match) return send(404, {error: 'Not found'});
    if (request.method !== 'GET') return send(405, {error: 'Method not allowed'});
    if (!configured) return send(503, {error: 'Private pilot unavailable'});

    try {
      const principal = memberKey(await verifyIdentity(request), allowedIssuer);
      if (!principal) return send(401, {error: 'Sign-in required'});
      const workspaceId = match[1];
      if (await isWorkspaceMember(principal, workspaceId) !== true) return send(404, {error: 'Not found'});
      const dashboard = sampleProjection(await readSampleDashboard(workspaceId));
      if (!dashboard || await isWorkspaceMember(principal, workspaceId) !== true) {
        return send(404, {error: 'Not found'});
      }
      return send(200, dashboard);
    } catch {
      return send(503, {error: 'Private pilot unavailable'});
    }
  };
}
