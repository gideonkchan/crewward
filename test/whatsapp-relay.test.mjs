import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorkspaceApp} from '../private-pilot/workspace.mjs';
import {runRelayDemo} from '../private-pilot/whatsapp-relay/mock.mjs';

const origin='https://pilot.example.test';
const path='/workspace/whatsapp-relay';
const request=(where=path, options={})=>new Request(origin+where,options);
const auth={authenticate:async()=>({id:'1'})};
const params={origin,auth,whatsappRelayDemo:true,readEvidence:async()=>({state:'not_configured'})};

test('shared relay core runs both mock directions and ignores a duplicate',async()=>{
  const result=await Promise.all([runRelayDemo(),runRelayDemo()]);
  assert.deepEqual(result,[{inbound:1,outbound:1,duplicates:1},{inbound:1,outbound:1,duplicates:1}]);
});
test('signed-in demo only shows sample counts and cannot touch the evidence source',async()=>{
  let evidenceReads=0;
  const app=createWorkspaceApp({...params,readEvidence:async()=>{evidenceReads++;throw Error();}});
  const r=await app(request());
  assert.equal(evidenceReads,0);
  assert.equal(r.status,200);
  assert.match(r.headers.get('cache-control'),/no-store/);
  assert.match(r.headers.get('content-security-policy'),/default-src 'none'/);
  const html=await r.text();
  for(const line of ['No WhatsApp account is connected','messages accepted: 1','replies accepted: 1','duplicates ignored: 1']) {
    assert.ok(html.includes(line));
  }
  assert.doesNotMatch(html,/What is the next checkpoint|example\/demo|channel-demo|<form/);
});
test('demo is opt-in and anonymous or revoked sessions cannot see it',async()=>{
  const off=createWorkspaceApp({origin,auth});
  assert.equal((await off(request())).status,404);
  assert.doesNotMatch(await (await off(request('/workspace'))).text(),/Open relay demo/);
  let count=0;
  const revoked=createWorkspaceApp({...params,auth:{authenticate:async()=>count++===0?{id:'1'}:null}});
  const first=await revoked(request());
  assert.equal(first.status,303);
  assert.equal(first.headers.get('location'),'/sign-in');
  const anon=createWorkspaceApp({...params,auth:{authenticate:async()=>null}});
  assert.equal((await anon(request())).status,303);
});
test('dashboard link appears only for opted-in workspace and endpoint is read-only',async()=>{
  const app=createWorkspaceApp(params);
  assert.match(await (await app(request('/workspace'))).text(),/href="\/workspace\/whatsapp-relay"/);
  assert.equal((await app(request(path,{method:'POST'}))).status,405);
  assert.equal((await app(new Request('https://elsewhere.example.test'+path))).status,404);
});
