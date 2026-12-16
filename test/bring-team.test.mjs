import test from 'node:test';
import assert from 'node:assert/strict';
import {renderBringTeam, validateBringTeam} from '../private-pilot/bring-team.mjs';

const base = {job:'Queue reconciliation',owner:'Lead',backup:'Delegate'};
const codex = 'https://chatgpt.com/codex/cloud/tasks/task_1234567890abcdef';
const claude = 'https://claude.ai/code/session_1234567890abcdef';

test('an established job can be saved without connecting a provider', () => {
  assert.deepEqual(validateBringTeam(base),{ok:true,value:{...base,receipt:null}});
  assert.equal(validateBringTeam({...base,backup:' lead '}).ok,false);
});

test('accepted direct run links are never verified or trusted as account connections', () => {
  for (const [provider,runUrl] of [['codex_cloud',codex],['claude_code',claude]]) {
    assert.deepEqual(validateBringTeam({...base,provider,runUrl,verified:true}).value.receipt,
      {provider,url:runUrl,state:'operator_linked'});
  }
});

test('reject sharing, foreign hosts, embedded secrets, invalid paths and incomplete pairs', () => {
  for (const [provider,runUrl] of [
    ['codex_cloud',codex.replace('/cloud/','/')],
    ['codex_cloud','https://chatgpt.com/share/1234567890abcdef'],
    ['codex_cloud',codex + '?token=untrusted'], ['codex_cloud',codex+'#anything'],
    ['codex_cloud',codex.replace('chatgpt.com/','chatgpt.com.evil.invalid/')],
    ['codex_cloud',codex.replace('chatgpt.com/','alice@chatgpt.com/')],
    ['codex_cloud',codex.replace('/tasks/','/c/')],
    ['codex_cloud',codex.replace('/tasks/','/other/../tasks/')],
    ['codex_cloud',''], ['','https://claude.ai/'], ['claude_code',codex],
  ]) assert.equal(validateBringTeam({...base,provider,runUrl}).ok,false);
});

test('render accessible private form with validated receipt, version and escaped text', () => {
  const page = renderBringTeam({version:3,record:{...base,job:'A < B & "C"',receipt:{url:codex,provider:'codex_cloud'}},error:'A < B'});
  assert.match(page, /method="post" action="\/onboarding\/bring-team"/);
  assert.ok(page.includes('name="version" value="3"'));
  assert.ok(page.includes('for="bring-run"'));
  assert.ok(page.includes('aria-describedby="bring-run-hint"'));
  assert.ok(page.includes('A &lt; B &amp; &quot;C&quot;'));
  assert.ok(page.includes('role="alert">A &lt; B'));
  assert.ok(page.includes('Operator-linked, not verified.'));
  assert.ok(!renderBringTeam({record:{...base,receipt:{url:'https://evil.invalid/',provider:'codex_cloud'}}}).includes('evil.invalid'));
});
