import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkspaceApp } from '../private-pilot/workspace.mjs';
import { createGithubAuth } from '../private-pilot/github-auth.mjs';

const origin = 'https://workspace.example.test';
const request = (path, headers) => new Request(origin + path, { headers });
const setup = ({ member = true, fail = false } = {}) => {
  let calls = 0;
  const auth = createGithubAuth({
    origin, clientId: 'fixture', clientSecret: 'never-show-this', isMember: async () => member,
    fetcher: async (url) => {
      calls++;
      if (fail) return new Response(null, { status: 502 });
      return Response.json(url.endsWith('/access_token') ? { access_token: 'never-show-this', scope: '' } : { id: 12, login: 'fixture' });
    },
  });
  return { app: createWorkspaceApp({ origin, auth }), calls: () => calls };
};
const start = async (app) => {
  const s = await app(request('/auth/github/start'));
  return {
    state: new URL(s.headers.get('location')).searchParams.get('state'),
    cookie: s.headers.getSetCookie().find(c => c.startsWith('__Host-cw-flow=')).split(';')[0],
  };
};
test('private sign-in at its entry point is clear with one provider and no sensitive form', async () => {
  const { app, calls } = setup();
  const response = await app(request('/sign-in?notice=%3Cscript%3E'));
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.match(html, /<h1>Sign in to CrewWard<\/h1>/);
  assert.match(html, /Continue with GitHub/);
  assert.match(html, /Need an invitation\?/);
  assert.match(html, /never asks for your GitHub password/);
  assert.doesNotMatch(html, /<script|<input|never-show-this/);
  assert.match(response.headers.get('cache-control'), /no-store/);
  assert.match(response.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(calls(), 0);
  const css = await app(request('/workspace.css'));
  assert.match(await css.text(), /\.signin .*min-height:48px/);
});
test('unconfigured sign-in shows the next step, not a broken button', async () => {
  const app = createWorkspaceApp({ origin });
  const response = await app(request('/sign-in?notice=invite'));
  assert.equal(response.status, 503);
  const html = await response.text();
  assert.match(html, /isn’t set up yet/);
  assert.doesNotMatch(html, /\/auth\/github\/start|couldn’t be admitted/);
});
test('invalid or cancelled callback gets a fresh retry page without leaking callback values', async () => {
  const { app, calls } = setup();
  const s = await start(app);
  const callback = await app(request('/auth/github/callback?state=' + s.state + '&error=access_denied&error_description=SECRET', {cookie:s.cookie}));
  assert.equal(callback.status, 303);
  assert.equal(callback.headers.get('location'), '/sign-in?notice=retry');
  assert.equal(callback.headers.get('set-cookie'), null);
  const html = await (await app(request(callback.headers.get('location')))).text();
  assert.match(html, /role="alert"/);
  assert.match(html, /Try GitHub sign-in again/);
  assert.doesNotMatch(html, /SECRET|access_denied/);
  assert.equal(calls(), 0);
});
test('uninvited or unavailable credentials never receive a session', async () => {
  for (const [condition, destination] of [[{member:false},'invite'],[{fail:true},'unavailable']]) {
    const { app } = setup(condition);
    const s = await start(app);
    const callback = await app(request('/auth/github/callback?state=' + s.state + '&code=fixture', {cookie:s.cookie}));
    assert.equal(callback.headers.get('location'), '/sign-in?notice=' + destination);
    assert.equal(callback.headers.get('set-cookie'), null);
    const signIn = await (await app(request(callback.headers.get('location')))).text();
    assert.match(signIn, /role="alert"/);
    assert.doesNotMatch(signIn, /never-show-this/);
  }
});
test('invited existing OAuth success keeps session cookies and workspace redirect', async () => {
  const { app } = setup();
  const s = await start(app);
  const callback = await app(request('/auth/github/callback?state=' + s.state + '&code=fixture', {cookie:s.cookie}));
  assert.equal(callback.headers.get('location'), '/workspace');
  const session = callback.headers.getSetCookie().find(c => c.startsWith('__Host-cw-session='));
  assert.match(session, /Secure; HttpOnly; SameSite=Lax/);
  assert.equal((await app(request('/workspace', {cookie:session.split(';')[0]}))).status, 200);
});

