import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync, readdirSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {render} from '../site/build.mjs';

const snapshot = JSON.parse(readFileSync('fixtures/preview-snapshot.json','utf8'));
test('the Midas build serves a relocatable static dashboard file set', () => {
  execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--base=./']);
  assert.deepEqual(readdirSync('dist').sort(), ['assets', 'index.html']);
  const html = readFileSync('dist/index.html','utf8');
  const css = html.match(/href="(\.\/assets\/[^"]+\.css)"/)?.[1];
  assert.ok(css, "The CSS link must be relative to the preview");
  assert.ok(readFileSync(join("dist", css), "utf8").includes(".run"));
  assert.match(html, /<title>CrewWard/);
  assert.match(html, /No sign-in, live connections, or real team data/);
  assert.doesNotMatch(html, /<script|<form|<iframe|(?:src|href)="https?:/i);
  for(const id of ['decisions','attention','proof']) {
    assert.ok(html.includes('href="#'+id+'"'));
    assert.ok(html.includes('id="'+id+'"'));
  }
});
test('the preview is tied to the evidence evaluator and never promotes output-only to Done', () => {
  const tmp = mkdtempSync(join(tmpdir(),'crewward-replay-'));
  try {
    execFileSync(process.execPath, ['src/replay.ts','fixtures/demo.json',tmp]);
    assert.deepEqual(JSON.parse(readFileSync(join(tmp,'evidence.json'),'utf8')),snapshot);
    const html=render(snapshot);
    assert.match(html,/Output verified; run unobservable/);
    assert.match(html,/<p class="state ">Unknown<\/p>/);
    assert.equal((html.match(/state success">Done with proof/g)||[]).length,1);
    assert.match(html,/Delivery follow-up stays with <strong>On-duty lead/);
  } finally { rmSync(tmp,{recursive:true,force:true}); }
});
test('rejects unsigned-as-demo input and escapes fixture labels', () => {
  assert.throws(()=>render({...snapshot,fixtureMode:false}));
  const data=structuredClone(snapshot);
  data.rows[0].slot.workflow='<img src=x onerror=alert(1)>';
  assert.doesNotMatch(render(data),/<img src=x/);
  assert.match(render(data),/&lt;img/);
});
