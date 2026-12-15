import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {createPrivatePilotHandler} from '../private-pilot/handler.mjs';

const path = id => '/api/workspaces/' + id + '/dashboard';
const issuer = 'https://identity.example.test';
const sample = {
  fixtureMode: true, title: 'Fictional CrewWard workspace',
  internalNote: 'Do not send to browser',
  rows: [{workflow: 'Preview release', status: 'Unknown', owner: 'QA operator', transcript: 'Reserved'}]
};

async function fixture(t, options = {}) {
  let reads = 0;
  const members = new Map([['fixture-user', new Set(['alpha'])]]);
  const handler = createPrivatePilotHandler({
    allowedIssuer: issuer,
    // This exact test-only cookie is just a stand-in for provider verification.
    verifyIdentity: request => request.headers.cookie === 'fixture-session=accepted'
      ? {issuer, subject: 'fixture-user'} : null,
    isWorkspaceMember: (principal, id) => members.get(principal.subject)?.has(id) === true,
    readSampleDashboard: () => { reads++; return structuredClone(sample); },
    ...options
  });
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = 'http://127.0.0.1:' + server.address().port;
  return {
    members, reads: () => reads,
    call: (workspace, signedIn = true, extra = {}) => fetch(origin + path(workspace), {
      ...extra, headers: {...(signedIn ? {cookie: 'fixture-session=accepted'} : {}), ...extra.headers}
    })
  };
}

test('anonymous or asserted client identity cannot read a workspace', async t => {
  const {call, reads} = await fixture(t);
  const result = await call('alpha', false, {headers: {'x-user-id':'fixture-user', 'x-workspace-id':'alpha'}});
  assert.equal(result.status, 401);
  assert.equal(reads(), 0);
  assert.match(result.headers.get('cache-control'), /no-store/);
  assert.equal(result.headers.get('access-control-allow-origin'), null);
});

test('only active members can read an allowlisted sample dashboard, with no cache', async t => {
  const {call, members, reads} = await fixture(t);
  const ok = await call('alpha');
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('cache-control'), /no-store/);
  assert.deepEqual(await ok.json(), {fixtureMode: true, title: sample.title,
    rows: [{workflow:'Preview release', status:'Unknown', owner:'QA operator'}]});
  assert.equal((await call('beta')).status, 404);
  members.get('fixture-user').delete('alpha');
  assert.equal((await call('alpha')).status, 404);
  assert.equal(reads(), 1);
});

test('membership removed while preparing data is checked again before sending', async t => {
  let active = true;
  const {call} = await fixture(t, {
    isWorkspaceMember: () => active,
    readSampleDashboard: () => { active = false; return sample; }
  });
  const denied = await call('alpha');
  assert.equal(denied.status, 404);
  assert.deepEqual(await denied.json(), {error: 'Not found'});
});

test('missing provider, wrong issuer, unknown paths, writes and non-sample inputs fail closed', async t => {
  const a = await fixture(t, {verifyIdentity: undefined});
  assert.equal((await a.call('alpha')).status, 503);
  assert.equal(a.reads(), 0);
  const b = await fixture(t, {verifyIdentity: () => ({issuer:'https://other.example.test', subject:'fixture-user'})});
  assert.equal((await b.call('alpha')).status, 401);
  assert.equal(b.reads(), 0);
  assert.equal((await b.call('alpha', true, {method:'POST'})).status, 405);
  assert.equal((await b.call('Alpha')).status, 404);
  const c = await fixture(t, {readSampleDashboard: () => ({...sample, fixtureMode:false})});
  assert.equal((await c.call('alpha')).status, 404);
  const d = await fixture(t, {verifyIdentity: () => { throw Error('private callback error'); }});
  assert.deepEqual(await (await d.call('alpha')).json(), {error:'Private pilot unavailable'});
});
