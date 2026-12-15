import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync, readdirSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {render} from '../site/build.mjs';
import config from '../vite.config.mjs';
import {rowMatches, handoffNote} from '../site/interactions.mjs';

const snapshot = JSON.parse(readFileSync('fixtures/preview-snapshot.json','utf8'));
test('the Midas build serves a relocatable static dashboard file set', () => {
  execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--base=./']);
  assert.equal(config.publicDir, false, 'Do not copy a general-purpose public directory into the sample site');
  assert.deepEqual(readdirSync('dist').sort(), ['assets', 'index.html']);
  assert.equal(readdirSync('dist/assets').length, 2);
  const html = readFileSync('dist/index.html','utf8');
  const css = html.match(/href="(\.\/assets\/[^"]+\.css)"/)?.[1];
  assert.ok(css, "The CSS link must be relative to the preview");
  assert.ok(readFileSync(join("dist", css), "utf8").includes(".run"));
  assert.match(html, /<title>CrewWard/);
  assert.match(html, /No sign-in, live connections, or real team data/);
  const js = html.match(/src="(\.\/assets\/[^"]+\.js)"/)?.[1];
  assert.ok(js, 'The interaction bundle must be relative to the preview');
  assert.match(readFileSync(join('dist', js),'utf8'), /Founder away/);
  assert.doesNotMatch(html, /<form|<iframe|(?:src|href)="https?:/i);
  assert.match(html, /data-owner="QA operator" data-away-owner="On-duty lead"/);
  assert.match(html, /data-owner="Research lead" data-away-owner="On-duty lead"/);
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
    assert.match(html,/Delivery follow-up stays with <strong data-route>On-duty lead/);
  } finally { rmSync(tmp,{recursive:true,force:true}); }
});
test('rejects unsigned-as-demo input and escapes fixture labels', () => {
  assert.throws(()=>render({...snapshot,fixtureMode:false}));
  const data=structuredClone(snapshot);
  data.rows[0].slot.workflow='<img src=x bad=1>';
  assert.doesNotMatch(render(data),/<img src=x/);
  assert.match(render(data),/&lt;img/);
});

test('away view retains uncertainty and owner decisions; combined filters narrow the view', () => {
  const common = {workflow:'Research queue', owner:'On-duty lead'};
  assert.ok(rowMatches({...common,status:'Visibility gap'}, {...common,away:true}));
  assert.ok(rowMatches({...common,status:'Needs attention'}, {away:true}));
  assert.equal(rowMatches({...common,status:'Done with proof'}, {away:true}),false);
  assert.ok(rowMatches({...common,status:'Other',decision:true}, {away:true}));
  assert.equal(rowMatches({...common,status:'Visibility gap'}, {workflow:'Preview release',away:true}),false);
  assert.equal(rowMatches({...common,status:'Visibility gap'}, {owner:'QA operator'}),false);
  assert.equal(rowMatches({...common,status:'Visibility gap'}, {status:'Done with proof'}),false);
});
test('sample handoff labels its scope and never treats a decision as proof', () => {
  const note = handoffNote({asOf:snapshot.asOf,away:true,decisions:['Founder | Review release B'],followups:['Research queue | Unknown']});
  assert.match(note, /fictional data/);
  assert.match(note, /not approval or proof/);
  assert.match(note, /View: Founder away/);
  assert.match(note, /Founder decisions\n- Founder/);
  assert.match(note, /visibility gaps\n- Research queue \| Unknown/);
});
