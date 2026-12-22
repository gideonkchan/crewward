import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {analyze} from '../tools/usage-ledger.mjs';

const arm=(i,{used=10, crew=false, ...extra}={})=>({
 workload:'a'.repeat(16),profile:'b'.repeat(16),meter:'c'.repeat(16),startCycle:'d'.repeat(16),endCycle:'d'.repeat(16),
 start:new Date(Date.UTC(2026,0,1,i)).toISOString(),end:new Date(Date.UTC(2026,0,1,i,15)).toISOString(),
 startReading:110-i*20,endReading:110-i*20-used,latencyMs:[13000,180000],receiptVerified:true,isolated:true,meterStable:true,
 sent:2,matched:2,resends:0,polls:crew?8:0,transportRequests:crew?12:2,reviewRequests:crew?1:0,otherProviderRequests:0,...extra
});
const sample=(step=1)=>({schema:1,provenance:'manual',metric:{unit:'usage-pp',direction:'remaining',step},pairs:[
 {direct:arm(1),crew:arm(2,{crew:true})},
 {direct:arm(4),crew:arm(3,{crew:true})},
]});
test('quantization, balance and accounting are separate',()=>{
 const coarse=analyze(sample());
 assert.equal(coarse.observed.estimatePercent,0);
 assert.equal(coarse.observed.quantizationOnlyUpperPercent,22.222222);
 assert.equal(coarse.verdict,'unresolved');
 assert.equal(coarse.sensitivity.directDeltaNeededIfNoObservedDifference,82);
 assert.equal(coarse.sensitivity.additionalDirectDeltaIfNoObservedDifference,62);
 assert.deepEqual(coarse.sensitivity.planningScenarios.map(x=>x.estimatedTurnsPerRoutePerPair),[9,11,21]);
 const fine=analyze(sample(0.1));
 assert.equal(fine.verdict,'compatible-with-target');
 assert.equal(fine.rows[0].crew.polls,8);
 assert.equal(fine.rows[0].crew.reviewRequests,1);
 assert.equal(fine.rows[0].crew.meanMatchedReplyMs,96500);
 assert.equal(fine.rows[0].crew.completionPercent,100);
});
test('synthetic never produces observed overhead, scaled requests do not change meter math',()=>{
 const s=sample(.1);s.provenance='synthetic';s.pairs[0].crew.polls=98;s.pairs[0].crew.transportRequests=112;
 const r=analyze(s);assert.equal(r.observed,null);assert.equal(r.verdict,'synthetic-no-claim');
 assert.equal(r.modeled.estimatePercent,0);
 assert.equal(r.sensitivity.eligibleDirectDelta,20);
 assert.ok(!Object.keys(r.sensitivity).some(k=>/^observed/i.test(k)));
 assert.ok(!JSON.stringify(r).includes('a'.repeat(16)));
});
test('mismatch, contamination, reset, missing receipts and failed replies are excluded',()=>{
 for(const [mod,reason] of [
   [{workload:'e'.repeat(16)},'unmatched-workload-or-meter'],
   [{meterStable:false},'contaminated-window'],
   [{otherProviderRequests:1},'contaminated-window'],
   [{endCycle:'e'.repeat(16)},'meter-reversal-or-reset'],
   [{receiptVerified:false},'receipts-unverified'],
   [{resends:1},'incomplete-or-resubmitted'],
   [{matched:1,latencyMs:[200]},'incomplete-or-resubmitted'],
   [{endReading:91},'meter-reversal-or-reset'],
 ]){
   const s=sample(.1);Object.assign(s.pairs[0].crew,mod);
   const r=analyze(s);assert.ok(r.rows[0].exclusions.includes(reason));
   assert.equal(r.eligiblePairs,1);assert.equal(r.verdict,'needs-counterbalanced-repeat');
 }
});
test('overlap invalidates both affected pairs; exact unused denominator has no percent',()=>{
 const s=sample();s.pairs[1].crew=arm(2,{crew:true});
 const r=analyze(s);assert.equal(r.eligiblePairs,0);assert.equal(r.observed,null);
 assert.ok(r.rows.every(a=>a.exclusions.includes('overlapping-meter-windows')));
 const z=sample(0);for(const p of z.pairs){p.direct.endReading=p.direct.startReading;p.crew.endReading=p.crew.startReading;}
 assert.equal(analyze(z).observed,null);
});
test('exact token counters cannot be combined with same-sized but unverified cohorts',()=>{
 const s=sample(0);s.metric={unit:'tokens',direction:'used',step:0};
 for(const [i,a] of s.pairs.flatMap(p=>[p.direct,p.crew]).sort((x,y)=>x.start.localeCompare(y.start)).entries()){a.startReading=1200*i;a.endReading=a.startReading+(a.reviewRequests?1040:1000);}
 assert.equal(analyze(s).observed.estimatePercent,4);
 s.pairs[1].direct.profile=s.pairs[1].crew.profile='e'.repeat(16);
 assert.equal(analyze(s).verdict,'needs-counterbalanced-repeat');
});
test('closed schema never echoes unexpected text or permits aliases as evidence',()=>{
 const s=sample();s.pairs[0].crew.privatePrompt='Never echo me';
 assert.throws(()=>analyze(s),/Invalid arm at pair 1/);
 const a=spawnSync(process.execPath,['tools/usage-ledger.mjs','https://fixture.invalid'],{encoding:'utf8'});
 assert.equal(a.status,1);assert.equal(a.stdout,'');
 assert.equal(a.stderr.trim(),'Invalid local measurement ledger; no report generated.');
});

test('same-cycle rebound between windows rules out meter pairing',()=>{
 const s=sample();s.pairs[0].crew.startReading=89;s.pairs[0].crew.endReading=79;
 const r=analyze(s);assert.ok(r.rows[0].exclusions.includes('meter-reversal-between-windows'));
});

test('CLI rejects oversized regular files and nonregular descriptors without reports',t=>{
 const dir=mkdtempSync(join(tmpdir(),'crew-usage-ledger-bound-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const s=sample(.1);s.provenance='synthetic';
 const body=JSON.stringify(s), max=262_144, boundary=join(dir,'boundary.json'), oversized=join(dir,'too-large.json');
 writeFileSync(boundary,body.padEnd(max,' '));
 writeFileSync(oversized,body.padEnd(max+1,' '));
 const args=['tools/usage-ledger.mjs'];
 const run=path=>spawnSync(process.execPath,[...args,path],{encoding:'utf8',timeout:2000});
 const ok=run(boundary);assert.equal(ok.status,0,ok.stderr);assert.equal(JSON.parse(ok.stdout).verdict,'synthetic-no-claim');
 const reject=path=>{
   const a=run(path);assert.equal(a.error,undefined);assert.equal(a.status,1);assert.equal(a.stdout,'');
   assert.equal(a.stderr.trim(),'Invalid local measurement ledger; no report generated.');
 };
 reject(oversized);reject(dir);
 if(process.platform!=='win32'){
   const fifo=join(dir,'unsent.fifo');
   const make=spawnSync('mkfifo',[fifo],{encoding:'utf8'});
   if(make.error?.code!=='ENOENT'){assert.equal(make.status,0,make.stderr);reject(fifo);}
 }
});
