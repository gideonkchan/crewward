import test from 'node:test';
import assert from 'node:assert/strict';
import {ownRepo,branch,classify,snapshot,lanes} from '../pilot/evidence.mjs';
import {render} from '../pilot/board.mjs';
import {collect} from '../pilot/refresh.mjs';
const base='a'.repeat(40), prior='b'.repeat(40), now='2026-12-15T18:42:00Z';
const run={workflow_id:434414475,id:100,run_attempt:2,repository:{full_name:ownRepo},head_branch:branch,event:'workflow_dispatch',head_sha:base,created_at:now,status:'completed',conclusion:'success'};
const jobs=lanes[434414475].proof.map((name,i)=>({name,id:i+1,run_id:100,run_attempt:2,head_sha:base,status:'completed',conclusion:'success'}));
const pack=a=>({total_count:a.length,jobs:a});
test('exact complete attempt with all proof jobs succeeds',()=>assert.equal(classify(run,pack(jobs),base).state,'Checks verified'));
test('green with skipped proof is never verified',()=>assert.equal(classify(run,pack(jobs.map((j,i)=>i?j:{...j,conclusion:'skipped'})),base).state,'Finished without proof'));
test('missing or mixed job identity and pagination fail closed',()=>{
 for(const x of [null,{...pack(jobs),total_count:100},pack(jobs.map((j,i)=>i?j:{...j,run_attempt:1})),pack(jobs.map((j,i)=>i?j:{...j,head_sha:prior}))]) assert.equal(classify(run,x,base).state,'Unknown');
});
test('failed Decide with skipped suites is different from a failed test',()=>{
 const failed={...run,conclusion:'failure'};
 const j={...jobs[0],name:'Decide (configuration)',conclusion:'failure'};
 assert.equal(classify(failed,pack([j,...jobs.slice(1).map(x=>({...x,conclusion:'skipped'}))]),base).state,'Stopped before tests');
 assert.equal(classify(failed,pack([{...jobs[0],conclusion:'failure'},...jobs.slice(1)]),base).state,'Checks failed');
});
test('repo and branch must match, and an older green never becomes current',()=>{
 assert.equal(classify({...run,repository:{full_name:'other/repo'}},pack(jobs),base),null);
 assert.equal(classify({...run,head_branch:'anything'},pack(jobs),base),null);
 const out=snapshot([run],{'100:2':pack(jobs)},prior,now);
 assert.match(render(out),/No exact-head workflow receipts/);
 assert.match(render(out),/Earlier revision/);
});
test('collector binds reads to configured workflows and exact attempt; unavailable lane is visible',async()=>{
 const calls=[];
 const get=async p=>{calls.push(p);if(p.startsWith('/git/'))return {object:{sha:base}};if(p.includes('403287746')) throw Error('denied');if(p.includes('/workflows/'))return {workflow_runs:[run]};return pack(jobs);};
 const s=await collect(get,()=>new Date(now));
 assert.equal(s.rows[0].state,'Checks verified');assert.equal(s.gaps.length,1);
 assert.ok(calls.includes('/actions/runs/100/attempts/2/jobs?per_page=100'));
});
test('collection does not report an old head as current when the ref moves or is unavailable', async () => {
  for (const [first, last, expected] of [[base,prior,/branch moved/],[base,null,/could not be verified/],[null,base,/could not be verified/]]) {
    const calls=[];
    const heads=[first,last];
    const out=await collect(async p=>{
      calls.push(p);
      if(p.startsWith('/git/')){
        const sha=heads.shift();
        if(!sha)throw Error('unavailable');
        return {object:{sha}};
      }
      if(p.includes('/workflows/'))return {workflow_runs:p.includes('434414475')?[run]:[]};
      return pack(jobs);
    },()=>new Date(now));
    assert.equal(calls[0],calls.at(-1));
    assert.equal(out.base,null);
    assert.equal(out.rows[0].current,false);
    assert.ok(out.gaps.some(g=>expected.test(g)));
  }
});
