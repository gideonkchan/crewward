import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createGithubAuth} from '../private-pilot/github-auth.mjs';
const origin='https://workspace.example';
const request=(path,headers={},method='GET')=>new Request(origin+path,{headers,method});
const named=(r,n)=>r.headers.getSetCookie().find(s=>s.startsWith(n+'=')).split(';')[0];
function setup(){
  let member=true, time=1, calls=[];
  const app=createGithubAuth({origin,clientId:'fictional-client',clientSecret:'fictional-secret',isMember:id=>member&&id===42,now:()=>time,fetcher:async(url,opts)=>{
    calls.push([url,opts]);
    return Response.json(url.endsWith('/access_token')?{access_token:'fictional-token',scope:''}:{id:42,login:'fixture'});
  }});
  const start=app.start(request('/auth/github/start'));
  const redirect=new URL(start.headers.get('location'));
  const binding=named(start,'__Host-cw-flow');
  const callback=(state=redirect.searchParams.get('state'),cookie=binding)=>app.callback(request('/auth/github/callback?code=fixture&state='+state,{cookie}));
  return {app,callback,calls,start,redirect,advance:n=>{time+=n;},remove:()=>{member=false;}};
}
test('PKCE, no scopes, identity allowlist, secure session and one use callback',async()=>{
  const s=setup();
  assert.equal(s.redirect.origin,'https://github.com');
  assert.equal(s.redirect.searchParams.get('code_challenge_method'),'S256');
  assert.equal(s.redirect.searchParams.has('scope'),false);
  assert.match(s.start.headers.getSetCookie()[0],/Secure; HttpOnly; SameSite=Lax/);
  const r=await s.callback(); assert.equal(r.headers.get('location'),'/workspace');
  assert.equal(r.headers.get('cache-control'),'no-store');
  assert.equal(s.redirect.searchParams.get('code_challenge'),createHash('sha256').update(s.calls[0][1].body.get('code_verifier')).digest('base64url'));
  const c=named(r,'__Host-cw-session');
  assert.deepEqual(await s.app.authenticate(request('/workspace',{cookie:c})),{id:42,login:'fixture'});
  assert.equal((await s.callback()).status,400);
  assert.equal(await s.app.authenticate(request('/workspace',{cookie:c+'; '+c})),null);
  s.remove();
  assert.equal(await s.app.authenticate(request('/workspace',{cookie:c})),null);
});
test('wrong-browser, wrong-state and expired login make no provider calls',async()=>{
  const s=setup();
  assert.equal((await s.callback(undefined,'')).status,400);
  assert.equal((await s.callback('wrong')).status,400);
  s.advance(300_000);
  assert.equal((await s.callback()).status,400);
  assert.equal(s.calls.length,0);
});
test('uninvited identity has no session and logout requires same-origin POST',async()=>{
  const s=setup(); s.remove();
  assert.equal((await s.callback()).status,403);
  const m=setup(); const r=await m.callback();const c=named(r,'__Host-cw-session');
  assert.equal(m.app.logout(request('/auth/logout',{cookie:c})).status,403);
  assert.equal(m.app.logout(request('/auth/logout',{cookie:c,origin},'POST')).headers.get('location'),'/sign-in');
  assert.equal(await m.app.authenticate(request('/workspace',{cookie:c})),null);
});
test('sessions expire',async()=>{
  const s=setup(); const c=named(await s.callback(),'__Host-cw-session'); s.advance(28_800_000);
  assert.equal(await s.app.authenticate(request('/workspace',{cookie:c})),null);
});
