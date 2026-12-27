import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync, readdirSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {render} from '../site/build.mjs';
import {checkAdminCode, staffSessionUrl} from '../site/midas-admin.mjs';
import {isAdminPath, mountAdminEntry, ownerMailboxBuildSettings} from '../site/admin-route.mjs';
import config from '../vite.config.mjs';
import {rowMatches, handoffNote} from '../site/interactions.mjs';

const snapshot = JSON.parse(readFileSync('fixtures/preview-snapshot.json','utf8'));
test('the Midas build serves a relocatable static dashboard file set', () => {
  execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--base=./']);
  assert.equal(config.publicDir, false, 'Do not copy a general-purpose public directory into the sample site');
  assert.deepEqual(readdirSync('dist').sort(), ['admin', 'assets', 'index.html', 'midas-crewward-receiver.html', 'sign-in']);
  assert.equal(readdirSync('dist/assets').length, 5);
  const receiver=readFileSync('dist/midas-crewward-receiver.html','utf8');
  const src=readFileSync('site/midas-crewward-receiver.html','utf8');
  assert.equal(receiver,src,'receiver HTML emitted without transformation');
  const receiverPath='assets/midas-crewward-receiver-Tbu8EV8R.js';
  const receiverBytes=readFileSync(join('dist',receiverPath));
  assert.deepEqual(receiverBytes,readFileSync('site/midas-crewward-receiver-Tbu8EV8R.js'));
  assert.ok(receiver.includes('src="./'+receiverPath+'" integrity="sha256-Tbu8EV8RYRW+LRORBZGv47MCbUCP5noZY24iUu7Bf60="'));
  assert.ok(receiver.includes("script-src 'sha256-Tbu8EV8RYRW+LRORBZGv47MCbUCP5noZY24iUu7Bf60='"));
  assert.equal(new URL('./'+receiverPath,'https://fixture.invalid/midas-crewward-receiver.html').origin,'https://fixture.invalid');
  assert.equal(new URL('./'+receiverPath,'https://fixture.invalid/preview/midas-crewward-receiver.html').pathname,'/preview/'+receiverPath);
  const html = readFileSync('dist/index.html','utf8');
  const css = html.match(/href="(\.\/assets\/dashboard[^"]+\.css)"/)?.[1];
  assert.ok(css, "The CSS link must be relative to the preview");
  assert.ok(readFileSync(join("dist", css), "utf8").includes(".run"));
  assert.match(html, /<title>CrewWard/);
  assert.match(html, /No live connections or real team data are shown in the preview/);
  assert.match(html, /href="\.\/admin">Sign in/);
  assert.match(html, /<template id="cw-admin-entry">/);
  for (const route of ['admin','sign-in']) {
    const entry = readFileSync(`dist/${route}/index.html`,'utf8');
    assert.match(entry, /<h1 data-admin-heading>Sign in to CrewWard<\/h1>/);
    assert.match(entry, /Sign-in is not available/);
    const back = entry.match(/data-admin-back href="([^"]+)"/)?.[1];
    assert.ok(back);
    for (const pagePath of [`/${route}`, `/${route}/`]) {
      assert.equal(new URL(back, 'https://crew.example' + pagePath).href, 'https://crew.example/');
    }
    assert.match(entry, /type="password" autocomplete="current-password" required disabled/);
    assert.doesNotMatch(entry, /<script(?![^>]*src=)|<form[^>]*action|<input[^>]*name=|Continue with GitHub|Sample data only/i);
    assert.match(entry, /src="\.\.\/assets\/admin-route-[^"]+\.js"/);
  }
  const js = html.match(/src="(\.\/assets\/dashboard[^"]+\.js)"/)?.[1];
  assert.ok(js, 'The interaction bundle must be relative to the preview');
  assert.match(readFileSync(join('dist', js),'utf8'), /Founder away/);
  assert.doesNotMatch(html, /<iframe|(?:src|href)="https?:/i);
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

const META = 'https://www.midasapp.ai/api/site-data/key_1234';
test('only exact production Site Data metadata enables the staff endpoint', () => {
  assert.equal(staffSessionUrl(META), META + '/session');
  for (const value of [null,'',META+'/',' '+META,META+'\n',META+'?a=1',META+'#x','https://www.midasapp.ai.evil.test/api/site-data/key_1234',META.replace('https','http'),META.replace('key_1234','tooShort'.slice(1))]) {
    assert.equal(staffSessionUrl(value), null);
  }
  for (const path of ['/admin','/sign-in','/admin/','/p/project/sign-in']) assert.ok(isAdminPath(path));
  for (const path of ['/','/administrator','/admin/extra']) assert.ok(!isAdminPath(path));
});

test('Midas approves admin only and the client never returns a credential or bearer', async () => {
  let calls = 0;
  const credential = 'synthetic-input-not-real';
  const request = status => async (url, options) => {
    calls++;
    assert.equal(url, META + '/session');
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'error');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.cache, 'no-store');
    assert.deepEqual(JSON.parse(options.body), {code:credential});
    const payload = {role:status === 'usher' ? 'usher' : 'admin',token:'synthetic-bearer',expiresInSeconds:28800};
    return new Response(JSON.stringify(payload),{status:typeof status === 'number' ? status : 200});
  };
  assert.deepEqual(await checkAdminCode(null,credential,request(200)),{kind:'unavailable'});
  assert.equal(calls,0);
  assert.deepEqual(await checkAdminCode(META,credential,request(401)),{kind:'rejected'});
  assert.deepEqual(await checkAdminCode(META,credential,request('usher')),{kind:'rejected'});
  assert.deepEqual(await checkAdminCode(META,credential,request(429)),{kind:'limited'});
  assert.deepEqual(await checkAdminCode(META,credential,request(200)),{kind:'accepted',expiresInSeconds:1800});
  assert.deepEqual(await checkAdminCode(META,credential,async () => { throw new Error(credential); }),{kind:'unavailable'});
});

test('static-host root fallback swaps the demo for sign-in only at entry paths', () => {
  const home = {};
  const controls = {'[data-admin-back]':home};
  const panel = {querySelector: selector => controls[selector]};
  const classes = new Set();
  let replacement;
  const doc = {
    querySelector: () => panel,
    querySelectorAll: () => [],
    title: 'CrewWard | Dashboard preview',
    getElementById: () => ({content:{
      querySelector: () => home,
      cloneNode: () => panel,
    }}),
    documentElement: {classList:classes},
    body: {replaceChildren(child) { replacement = child; }},
  };
  assert.equal(mountAdminEntry(doc, new URL('https://crew.example/')), false);
  assert.equal(replacement, undefined);
  assert.equal(mountAdminEntry(doc, new URL('https://crew.example/admin')), true);
  assert.equal(doc.title, 'CrewWard | Sign in');
  assert.equal(replacement, panel);
  assert.ok(classes.has('cw-admin-page'));
  assert.equal(home.href, 'https://crew.example/');
  assert.equal(mountAdminEntry(doc, new URL('https://crew.example/p/project/sign-in')), true);
  assert.equal(home.href, 'https://crew.example/p/project/');
});

test('admin UI clears the entered value before the request resolves', async () => {
  const element = () => ({handlers:{}, focus(){}, addEventListener(name,fn){this.handlers[name]=fn;}});
  const form=element(), input=element(), submit=element(), end=element(), status=element();
  const panel={querySelector:key=>({
    '[data-admin-back]':{},'[data-admin-form]':form,'[data-admin-code]':input,
    '[data-admin-submit]':submit,'[data-admin-end]':end,'[data-admin-status]':status,
  })[key]};
  const doc={
    getElementById:()=>null,querySelector:()=>panel,
    querySelectorAll:()=>[{getAttribute:()=>META}],
  };
  const pending=[];
  const verify=(url,code)=>new Promise(resolve=>pending.push({url,code,resolve}));
  assert.equal(mountAdminEntry(doc,new URL('https://crew.example/admin'),verify),true);
  assert.equal(input.disabled,false);
  const event={preventDefault(){}};
  for (const kind of ['rejected','accepted']) {
    input.value='synthetic-input';
    const call=form.handlers.submit(event);
    assert.equal(input.value,'');
    assert.equal(input.disabled,true);
    assert.equal(pending.at(-1).url,META);
    pending.at(-1).resolve({kind,expiresInSeconds:30});
    await call;
    assert.doesNotMatch(status.textContent,/synthetic-input/);
  }
  assert.equal(form.hidden,true);
  assert.match(status.textContent,/Live agent connections are not set up yet/);
  end.handlers.click();
  assert.equal(form.hidden,false);
  assert.equal(input.value,'');
  assert.match(status.textContent,/Signed out of this page/);
});

test('only the exact owner-approved production pilot may opt into the owner mailbox',()=>{
  const origin='https://crewward-c4ba92.midaslab.app';
  const enabled={enabled:'true',origin:'https://www.midasapp.ai'};
  assert.deepEqual(ownerMailboxBuildSettings(origin),enabled);
  assert.deepEqual(ownerMailboxBuildSettings(origin,{VITE_CREWWARD_OWNER_MAILBOX:'false'}),{});
  for(const other of ['https://crewward-ae2320.midaslab.app','https://wrong.midaslab.app','http://crewward-c4ba92.midaslab.app',origin+'.example.test',origin+':443']){
    assert.deepEqual(ownerMailboxBuildSettings(other),{});
    assert.deepEqual(ownerMailboxBuildSettings(other,{VITE_CREWWARD_OWNER_MAILBOX:'true',VITE_CREWWARD_MIDAS_ORIGIN:'https://www.midasapp.ai'}),{});
  }
  const stage={VITE_CREWWARD_OWNER_MAILBOX:'true',VITE_CREWWARD_MIDAS_ORIGIN:'https://staging.midasapp.ai'};
  assert.deepEqual(ownerMailboxBuildSettings('https://fixture.midaslab-staging.app',stage),{enabled:'true',origin:'https://staging.midasapp.ai'});
});
