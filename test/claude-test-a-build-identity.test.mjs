import test from 'node:test';
import assert from 'node:assert/strict';
import {buildInputs,computeBuildIdentity} from '../tools/claude-test-a-build-identity.mjs';
import {generateStandaloneAssetModule} from '../tools/generate-claude-test-a-assets.mjs';

test('canonical source inputs and lock derive deterministic immutable build A/B identity, not runtime or generated output',()=>{
 const bytes=new Map(buildInputs.map(path=>[path,Buffer.from('reviewed fixture '+path)]));
 const read=path=>bytes.get(path),a=computeBuildIdentity(read);
 assert.match(a,/^[a-f0-9]{64}$/);assert.equal(computeBuildIdentity(read),a);
 assert.ok(buildInputs.includes('standalone/claude-test-a.mjs'));assert.ok(buildInputs.includes('site/admin.css'));
 assert.ok(buildInputs.includes('package-lock.json'));assert.ok(buildInputs.includes('server/claude-test-a-owner-do.mjs'));
 assert.ok(buildInputs.every(path=>!/(?:\.generated\.|dist-standalone|wrangler|\.env|local-test|^test\/)/.test(path)));
 for(const path of ['standalone/claude-test-a.mjs','site/admin.css','server/claude-test-a-worker.mjs','package-lock.json']){
  const original=bytes.get(path);bytes.set(path,Buffer.concat([original,Buffer.from('changed')]));
  assert.notEqual(computeBuildIdentity(read),a);bytes.set(path,original);
 }
 assert.throws(()=>computeBuildIdentity(path=>path==='package-lock.json'?null:read(path)),/Invalid build identity input/);
});
test('synthetic compiled asset identity must be present in the same emitted manifest and script; no generated-output cycle',async()=>{
 const buildId='a'.repeat(64),other='b'.repeat(64);
 const html='<!doctype html><html><head><link rel="stylesheet" href="/assets/entry-abcdefgh.css"></head><body><main data-standalone-workspace><p data-standalone-status></p><div data-standalone-desk></div><button data-standalone-check></button><button data-standalone-close></button></main><script type="module" src="/assets/entry-12345678.js"></script></body></html>';
 const files=new Map([['/standalone/index.html',Buffer.from(html)],['/assets/entry-abcdefgh.css',Buffer.from('p{color:red}')],['/assets/entry-12345678.js',Buffer.from('const id="'+buildId+'";')]]);
 const reader={read:path=>files.get(path),list:path=>path===''?['assets','standalone']:path==='standalone'?['index.html']:['entry-12345678.js','entry-abcdefgh.css']};
 const code=generateStandaloneAssetModule(reader,buildId);
 assert.equal(code,generateStandaloneAssetModule(reader,buildId));assert.throws(()=>generateStandaloneAssetModule(reader,other),/identity missing/);
 assert.throws(()=>generateStandaloneAssetModule(reader,buildId+'\n'),/invalid build identity/);
 const result=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
 assert.equal(result.buildId,buildId);assert.ok(result.entries.some(x=>x.path.endsWith('.js')&&new TextDecoder().decode(x.bytes).includes(buildId)));
});
