import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createOwnerPairing} from '../site/owner-pairing.mjs';
const midas='https://www.midasapp.ai';
const url=midas+'/owner-pairing-fixture';
const channel='crewward-owner-pairing-v1';
const bearer='fixture-staff-bearer';
const proof='fixture-proof-value';
const expiresAt=Date.now()+60_000;
const endpoint=midas+'/api/site-data/fixture01';

function fixture(options={}) {
  const sent=[], opened=[], handles=new Set();
  const popup={closed:false,close(){this.closed=true;},postMessage(...args){sent.push(args);}};
  const page={open(...args){opened.push(args);return popup;},
    addEventListener(k,fn){assert.equal(k,'message'); handles.add(fn);},
    removeEventListener(k,fn){assert.equal(k,'message'); handles.delete(fn);}};
  const pair=createOwnerPairing({page,confirmationUrl:url,...options});
  const emit=(data,{origin=midas,source=popup}={})=>{
    for (const handler of handles) handler({origin,source,data:{channel,...data}});
  };
  return {pair,popup,sent,opened,handles,emit};
}
const settle=()=>new Promise(resolve=>setTimeout(resolve,10));

test('owner window opens from click and binds its configured origin, window and exact nonce',async()=>{
  const {pair,popup,sent,opened,handles,emit}=fixture({timeoutMs:1500});
  const result=pair({endpoint,bearer});
  assert.deepEqual(opened,[[url,'_blank','popup']]);
  emit({kind:'ready'},{origin:'https://elsewhere.test'});
  emit({kind:'ready'},{source:{}});
  await settle();
  assert.equal(sent.length,0);
  emit({kind:'ready'});
  for(let i=0;i<50&&!sent.length;i++) await settle();
  assert.equal(sent.length,1);
  const [[challenge,target]]=sent;
  assert.equal(target,midas);
  assert.deepEqual(Object.keys(challenge).sort(),['bearerDigest','channel','kind','nonce']);
  assert.equal(challenge.bearerDigest,createHash('sha256').update(bearer).digest('hex'));
  assert.match(challenge.nonce,/^[a-f0-9]{64}$/);
  assert.doesNotMatch(JSON.stringify({opened,sent}),new RegExp(bearer));
  emit({kind:'confirmed',nonce:challenge.nonce,proof,expiresAt},{origin:'https://elsewhere.test'});
  emit({kind:'confirmed',nonce:challenge.nonce,proof,expiresAt},{source:{}});
  emit({kind:'confirmed',nonce:'unrelated',proof});
  assert.equal(handles.size,1);
  emit({kind:'confirmed',nonce:challenge.nonce,proof,expiresAt});
  assert.deepEqual(await result,{proof,expiresAt});
  assert.equal(handles.size,0);
  assert.equal(popup.closed,true);
});

test('owner pairing fails closed on abort, expiration and unauthorised hosts',async()=>{
  for (const action of ['abort','timeout']) {
    const {pair,popup,handles,emit}=fixture({timeoutMs:20});
    const abort=new AbortController();
    const result=assert.rejects(pair({endpoint,bearer,signal:abort.signal}), /incomplete/);
    if (action==='abort') abort.abort();
    await result;
    emit({kind:'ready'});
    assert.equal(handles.size,0);
    assert.equal(popup.closed,true);
  }
  assert.equal(createOwnerPairing({page:{open(){}},confirmationUrl:'https://evil.example/confirm'}),null);
  assert.equal(createOwnerPairing({page:{open(){}},confirmationUrl:url+'?return=untrusted'}),null);
});

test('proof before a challenge and malformed proofs never complete the handshake',async()=>{
  const {pair,handles,emit,sent}=fixture({timeoutMs:1500});
  const result=pair({endpoint,bearer});
  emit({kind:'confirmed',nonce:'unrelated',proof});
  emit({kind:'ready'});
  for(let i=0;i<30&&!sent.length;i++) await settle();
  const [[challenge]]=sent;
  emit({kind:'confirmed',nonce:challenge.nonce,proof:'<invalid proof>'});
  assert.equal(handles.size,1);
  emit({kind:'rejected',nonce:challenge.nonce});
  await assert.rejects(result,/incomplete/);
});
