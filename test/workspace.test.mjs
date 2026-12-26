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

test('two fresh GitHub logins can bring a job and finish a real starter handoff without external services',async t=>{
  const {mkdtemp,rm,readFile}=await import('node:fs/promises');
  const {tmpdir}=await import('node:os');
  const {join}=await import('node:path');
  const {createPilotStore}=await import('../private-pilot/pilot-store.mjs');
  const dir=await mkdtemp(join(tmpdir(),'crew-onboarding-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=join(dir,'state.json');
  const invited=new Set([42,43]);
  const auth=createGithubAuth({origin,clientId:'test-client',clientSecret:'test-secret',isMember:id=>invited.has(id),
    fetcher:async(url,options)=>{
      if(url.endsWith('/access_token')){
        const code=new URLSearchParams(options.body).get('code');
        return Response.json({access_token:code,scope:''});
      }
      return Response.json({id:Number(new Headers(options.headers).get('authorization').split(' ')[1]),login:'synthetic'});
    }});
  const inputs={origin,auth,members:async()=>[...invited].map(id=>({id:String(id),label:'Member '+id})),
    readEvidence:async()=>({state:'partial',rows:sample.rows,lanes:[{label:'Nightly CI',state:'observed'},{label:'Deploy',state:'missing'}]})};
  let app=createWorkspaceApp({...inputs,store:createPilotStore(file)});
  const login=async id=>{
    const start=await app(req('/auth/github/start'));
    const state=new URL(start.headers.get('location')).searchParams.get('state');
    const flow=start.headers.getSetCookie()[0].split(';')[0];
    const cb=await app(req('/auth/github/callback?state='+state+'&code='+id,{headers:{cookie:flow}}));
    assert.equal(cb.headers.get('location'),'/workspace');
    return cb.headers.getSetCookie().find(c=>c.startsWith('__Host-cw-session=')).split(';')[0];
  };
  const [owner,reviewer]=await Promise.all([login(42),login(43)]);
  const request=(path,cookie)=>app(req(path,{headers:{cookie}}));
  const post=(path,cookie,data,site=origin)=>app(req(path,{method:'POST',headers:{cookie,origin:site},body:new URLSearchParams(data)}));
  const path='/workspace/starter', bring='/onboarding/bring-team';
  const data={job:'Weekly queue',owner:'Alex',backup:'Taylor',provider:'claude_code',runUrl:'https://claude.ai/code/session_abcdefghijklmnop',version:'0'};
  assert.equal((await app(req(bring))).headers.get('location'),'/sign-in');
  assert.equal((await post(bring,owner,data,'https://other.test')).status,403);
  assert.equal((await post(bring,owner,data)).status,303);
  assert.match(await (await request(bring,owner)).text(),/Operator-linked, not verified/);
  assert.doesNotMatch(await (await request(bring,reviewer)).text(),/Weekly queue/);
  assert.equal((await post(bring,owner,data)).status,422);
  const board=await (await request('/workspace',owner)).text();
  assert.match(board,/Partial coverage/);
  assert.match(board,/Nightly CI/);
  assert.match(board,/Deploy: No run verified/);
  assert.match(board,/Codex Cloud: not connected/);
  assert.match(await (await request(path,owner)).text(),/Example only:/);
  assert.equal((await post(path,owner,{action:'create',title:'Check the demo links',doneCondition:'Five links open'})).status,303);
  const read=async()=>JSON.parse(await readFile(file,'utf8'));
  const initial=(await read()).task;
  assert.equal(initial.ownerId,'42');
  const fields={action:'propose',taskId:initial.id,version:'1',recipientId:'43',evidenceUrl:'https://example.test/proof'};
  const race=await Promise.all([post(path,owner,fields),post(path,owner,fields)]);
  assert.deepEqual(race.map(x=>x.status).sort(),[303,422]);
  assert.match(await (await request(path,reviewer)).text(),/Awaiting acceptance/);
  const accept={action:'accept',taskId:initial.id,version:'2'};
  assert.equal((await post(path,owner,accept)).status,422);
  const acceptedRace=await Promise.all([post(path,reviewer,accept),post(path,reviewer,accept)]);
  assert.deepEqual(acceptedRace.map(x=>x.status).sort(),[303,422]);
  assert.equal((await read()).task.handoffReceipts.length,1);
  app=createWorkspaceApp({...inputs,store:createPilotStore(file)});
  const acceptedPage=await (await request(path,reviewer)).text();
  assert.match(acceptedPage,/Accepted by signed-in human recipient/);
  assert.match(acceptedPage,/not that the task is complete/);
  const persisted=(await read()).task;
  assert.equal(persisted.ownerId,'43');
  assert.equal(persisted.handoffReceipts.length,1);
  assert.equal(persisted.handoffReceipts[0].taskVersion,2);
  assert.equal(persisted.handoffReceipts[0].actorId,'43');
  assert.equal(persisted.handoffReceipts[0].evidenceRef,fields.evidenceUrl);
  const later={action:'propose',taskId:initial.id,version:'3',recipientId:'42',evidenceUrl:'https://example.test/next'};
  assert.equal((await post(path,reviewer,later)).status,303);
  assert.deepEqual((await read()).task.handoffReceipts,persisted.handoffReceipts);
  assert.equal((await post(path,reviewer,{action:'withdraw',taskId:initial.id,version:'4'})).status,303);
  assert.deepEqual((await read()).task.handoffReceipts,persisted.handoffReceipts);
  invited.delete(43);
  assert.equal((await request(path,reviewer)).headers.get('location'),'/sign-in');
  assert.equal((await post(bring,reviewer,data)).headers.get('location'),'/sign-in');
});
