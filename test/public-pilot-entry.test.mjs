import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {renderPreview} from '../site/build.mjs';

test('public preview keeps its sample labels and links to a separately signed-in pilot',()=>{
  const html=renderPreview();
  assert.match(html,/Sample data only/);
  assert.match(html,/This preview replays fictional workflows/);
  const pilot=html.match(/<section id="private-pilot"[^>]*>([\s\S]*?)<\/section>/)?.[1];
  assert.ok(pilot,'private-workspace entry is present');
  assert.match(pilot,/<a href="\.\/admin">Open the private pilot<\/a>/);
  assert.match(pilot,/Only people with this site’s Midas administrator password can sign in/);
  assert.doesNotMatch(pilot,/<(?:form|input|script|iframe)\b|https?:\/\//);
});

test('pilot instructions reflect manual onboarding, operator-led decisions, and conditional mailbox only',()=>{
  const pilot=renderPreview().match(/<section id="private-pilot"[^>]*>([\s\S]*?)<\/section>/)?.[1];
  assert.ok(pilot);
  assert.match(pilot,/<details>\s*<summary>Try your first workflow<\/summary>/);
  assert.match(pilot,/Under Get started, choose <strong>Start from scratch<\/strong>/);
  assert.doesNotMatch(pilot,/In Work inbox/);
  assert.match(pilot,/Bring your team/);
  assert.match(pilot,/Neither option imports or connects agents/);
  assert.match(pilot,/record the recipient’s decision\. CrewWard doesn’t notify them/);
  assert.match(pilot,/If Ask Codex Manager is available after owner confirmation/);
  assert.match(pilot,/check that its reply matches/);
  assert.match(pilot,/Task and meeting records last only in this signed-in tab/);
  assert.match(pilot,/Don’t put passwords, keys, or sensitive client details/);
});

test('short viewport gives the pilot CTA a fully inside focus outline without changing other controls',()=>{
  const css=readFileSync(new URL('../site/styles.css',import.meta.url),'utf8');
  const narrow=css.indexOf('@media(max-width:340px) and (max-height:660px)');
  assert.ok(narrow>=0);
  assert.match(css.slice(narrow), /#private-pilot\s*\{margin-top:4px\}/);
  assert.match(css.slice(narrow), /#private-pilot \.view-nav a\s*\{padding-inline:6px\}/);
  assert.match(css.slice(narrow), /#private-pilot > details > summary\s*\{padding:4px 6px\}/);
  assert.match(css.slice(narrow), /#private-pilot \.view-nav a:focus-visible, #private-pilot > details > summary:focus-visible\s*\{outline-offset:-3px;scroll-margin-block:8px\}/);
});
