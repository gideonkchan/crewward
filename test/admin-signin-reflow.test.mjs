import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {adminContent} from '../site/admin.mjs';

const css=readFileSync(new URL('../site/admin.css',import.meta.url),'utf8');

test('sign-in controls use the shrinkable password form track without clipping overflow',()=>{
  const html=adminContent('/');
  assert.match(html,/<form data-admin-form>\s*<label for="cw-admin-code">/);
  assert.match(html,/<input id="cw-admin-code" data-admin-code type="password" autocomplete="current-password"/);
  assert.match(html,/<button data-admin-submit type="submit"/);
  assert.match(css,/\.cw-admin form\[data-admin-form\]\s*\{grid-template-columns:minmax\(0,1fr\)\}/);
  assert.match(css,/\.cw-admin \[data-admin-code\],\.cw-admin \[data-admin-submit\]\s*\{min-inline-size:0\}/);
  assert.doesNotMatch(css,/overflow-x\s*:\s*(?:hidden|clip)\b/);
});
