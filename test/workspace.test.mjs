import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorkspaceApp} from '../private-pilot/workspace.mjs';
import {createGithubAuth} from '../private-pilot/github-auth.mjs';

const origin='https://crew.example.test';
const req=(path,init)=>new Request(origin+path,init);
const sample={state:'connected',observedAt:'2026-01-01T00:00:00Z',rows:[
  {label:'Nightly CI',status:'Finished without proof',updatedAt:'2026-01-01T00:00:00Z',
    url:'https://github.com/midasappai/midas/actions/runs/123', internalToken:'never-render'},
]};
test('no provider fetch until sign-in, even after member has warmed cache',async()=>{
  let count=0;
  const app=createWorkspaceApp({origin,auth:{authenticate:async q=>q.headers.has('cookie')?{id:1}:null},
    readEvidence:async()=>{count++;return sample;}});
  assert.equal((await app(req('/api/connections'))).status,401);
  assert.equal((await app(req('/workspace'))).headers.get('location'),'/sign-in');
  assert.equal(count,0);
  const response=await app(req('/api/connections',{headers:{cookie:'fictional'}}));
  assert.match(response.headers.get('cache-control'),/no-store/);
  const body=await response.json();
  assert.deepEqual(body.native.map(x=>x.state),['not_connected','not_connected']);
  assert.equal(body.github.rows[0].status,'Finished without proof');
  assert.equal(body.github.rows[0].internalToken,undefined);
  assert.equal((await app(req('/api/connections'))).status,401);
  assert.equal(count,1);
});
test('membership revocation while source read is pending denies output',async()=>{
  let active=true;
  const app=createWorkspaceApp({origin,auth:{authenticate:async()=>active?{id:1}:null},
    readEvidence:async()=>{active=false;return sample;}});
  const response=await app(req('/api/connections'));
  assert.equal(response.status,401);
  assert.deepEqual(await response.json(),{error:'Sign-in required'});
});
test('private page escapes text, drops unapproved urls and marks native sessions disconnected',async()=>{
  const app=createWorkspaceApp({origin,auth:{authenticate:async()=>({id:1})},
    readEvidence:async()=>({state:'connected',rows:[
      {...sample.rows[0],label:'<sample>'}, {...sample.rows[0],url:'https://github.com.other.test/123'},
    ]})});
  const response=await app(req('/workspace'));
  assert.match(response.headers.get('content-security-policy'),/frame-ancestors 'none'/);
  const body=await response.text();
  assert.match(body,/&lt;sample&gt;/);
  assert.doesNotMatch(body,/<sample>|other\.test/);
  assert.match(body,/Codex Cloud: not connected/);
  assert.match(body,/Claude Code: not connected/);
});
test('real app and OAuth modules complete a mocked founder login and recheck membership',async()=>{
  let active=true; let exchanged=0;
  const auth=createGithubAuth({origin,clientId:'fake-client',clientSecret:'fake-secret',isMember:id=>active&&id===42,
    fetcher:async(url)=>{exchanged++;return Response.json(url.endsWith('/access_token')
      ?{access_token:'fake-token',scope:''}:{id:42,login:'fixture-owner'});}});
  const app=createWorkspaceApp({origin,auth,readEvidence:async()=>sample});
  assert.match(await (await app(req('/sign-in'))).text(),/Continue with GitHub/);
  const start=await app(req('/auth/github/start'));
  const state=new URL(start.headers.get('location')).searchParams.get('state');
  const flow=start.headers.getSetCookie()[0].split(';')[0];
  const callback=await app(req('/auth/github/callback?code=fixture&state='+state,{headers:{cookie:flow}}));
  assert.equal(callback.headers.get('location'),'/workspace');
  assert.equal(exchanged,2);
  const cookie=callback.headers.getSetCookie().find(x=>x.startsWith('__Host-cw-session=')).split(';')[0];
  assert.match(await (await app(req('/workspace',{headers:{cookie}}))).text(),/Nightly CI/);
  const forged=await app(req('/auth/logout',{method:'POST',headers:{cookie,origin:'https://other.test'}}));
  assert.equal(forged.status,403);
  active=false;
  assert.equal((await app(req('/api/connections',{headers:{cookie}}))).status,401);
});
