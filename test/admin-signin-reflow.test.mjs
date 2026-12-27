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

test('mobile workspace navigation remains sticky and reserves space for pane focus',()=>{
  const mobile=css.slice(css.lastIndexOf('@media(max-width:700px)'));
  assert.match(mobile,/\.cw-desk-sidebar\s*\{[^}]*position:sticky;top:0;z-index:2;[^}]*overflow:auto;[^}]*background:#15243b/);
  assert.match(mobile,/\.cw-desk-main\s*\{--cw-focus-scroll-start:6rem\}/);
  assert.match(mobile,/\.cw-desk-main > section\s*\{scroll-margin-block-start:var\(--cw-focus-scroll-start\)\}/);
  assert.match(mobile,/\.cw-desk \.cw-desk-menu-title\s*\{[^}]*min-block-size:44px/);
});
test('sidebar height includes padding and mobile form controls have clearance',()=>{
  assert.match(css,/\.cw-desk-sidebar \{box-sizing:border-box;[^}]*max-block-size:calc\(100vh - 7rem\)/);
  const mobile=css.slice(css.lastIndexOf('@media(max-width:700px)'));
  assert.match(mobile,/\.cw-desk-sidebar \{box-sizing:border-box;position:sticky;[^}]*max-block-size:calc\(100dvh - \.5rem\)/);
  assert.match(mobile,/\.cw-desk-main \.cw-desk-import-area,\.cw-desk-main :is\(input,textarea,select,button,summary,a,\[tabindex\]\) \{scroll-margin-block-start:var\(--cw-focus-scroll-start\)\}/);
});

test('usage controls share mobile focus margin without overriding desktop clearance',()=>{
  const usage=readFileSync(new URL('../site/usage-overhead-view.css',import.meta.url),'utf8');
  assert.equal((usage.match(/scroll-margin-block-start:var\(--cw-focus-scroll-start,12px\)/g)||[]).length,3);
  assert.doesNotMatch(usage,/scroll-margin(?:-block)?:12px/);
});
