import {closeSync,constants,fstatSync,openSync,readSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

const TARGET=5, max=100_000, count=n=>Number.isSafeInteger(n)&&n>=0&&n<=max;
const ticket=x=>typeof x==='string'&&/^[a-f0-9]{16}$/.test(x);
const val=x=>typeof x==='number'&&Number.isFinite(x)&&x>=0&&x<=1e12;
const eqKeys=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k));
const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x;
const flags=['receiptVerified','isolated','meterStable'];
const tallies=['sent','matched','resends','polls','transportRequests','reviewRequests','otherProviderRequests'];
function arm(x){
 if(!eqKeys(x,['workload','profile','meter','startCycle','endCycle','start','end','startReading','endReading','latencyMs',...flags,...tallies]))return false;
 return ['workload','profile','meter','startCycle','endCycle'].every(k=>ticket(x[k]))&&
  date(x.start)&&date(x.end)&&x.start<x.end&&val(x.startReading)&&val(x.endReading)&&
  flags.every(k=>typeof x[k]==='boolean')&&tallies.every(k=>count(x[k]))&&
  x.matched<=x.sent&&x.polls<=x.transportRequests&&Array.isArray(x.latencyMs)&&x.latencyMs.length===x.matched&&
  x.latencyMs.every(n=>Number.isSafeInteger(n)&&n>=0&&n<=Date.parse(x.end)-Date.parse(x.start));
}
const overlaps=(a,b)=>a.start<b.end&&b.start<a.end;
const f=(n)=>Math.round(n*1e6)/1e6;
const delta=(x,direction)=>f(direction==='remaining'?x.startReading-x.endReading:x.endReading-x.startReading);
const average=(xs)=>xs.length?f(xs.reduce((a,b)=>a+b,0)/xs.length):null;
const metrics=(x)=>({sent:x.sent,matched:x.matched,completionPercent:x.sent?f(100*x.matched/x.sent):null,
 meanMatchedReplyMs:average(x.latencyMs),polls:x.polls,transportRequests:x.transportRequests,reviewRequests:x.reviewRequests});
function math(D,C,E){
 if(D<=E||C<0)return null;
 const estimate=100*(C-D)/D, lower=100*(Math.max(0,C-E)/(D+E)-1), upper=100*((C+E)/(D-E)-1);
 return {estimatePercent:f(estimate),quantizationOnlyLowerPercent:f(lower),quantizationOnlyUpperPercent:f(upper),
  relation:upper<=5+1e-10?'compatible-with-target':lower>5+1e-10?'above-target':'unresolved'};
}
export function analyze(v){
 if(!eqKeys(v,['schema','provenance','metric','pairs'])||v.schema!==1||!['synthetic','manual'].includes(v.provenance)||
  !eqKeys(v.metric,['unit','direction','step'])||!['tokens','usage-pp'].includes(v.metric.unit)||
  !['remaining','used'].includes(v.metric.direction)||!val(v.metric.step)||
  (v.metric.unit==='usage-pp'&&(v.metric.step>100||v.metric.step!==f(v.metric.step)))||
  (v.metric.unit==='tokens'&&(!Number.isSafeInteger(v.metric.step)||v.metric.direction!=='used'))||
  !Array.isArray(v.pairs)||v.pairs.length<1||v.pairs.length>32)
  throw Error('Invalid ledger schema');
 const reason=v.pairs.map(()=>new Set()), blocks=[];
 const {unit,direction,step}=v.metric;
 const validReading=n=>unit==='tokens'?Number.isSafeInteger(n)&&(!step||n%step===0):
   n<=100&&n===f(n)&&(!step||Math.abs(n/step-Math.round(n/step))<1e-6);
 let cohort=null;
 v.pairs.forEach((p,i)=>{
   const why=reason[i];
   if(!eqKeys(p,['direct','crew'])||!arm(p.direct)||!arm(p.crew)||
      [p.direct,p.crew].some(a=>!validReading(a.startReading)||!validReading(a.endReading))) throw Error('Invalid arm at pair '+(i+1));
   const {direct:d,crew:c}=p;
   if(['workload','profile','meter','startCycle','endCycle'].some(k=>d[k]!==c[k])||d.sent!==c.sent)
     why.add('unmatched-workload-or-meter');
   if(!d.sent||!c.sent||d.matched!==d.sent||c.matched!==c.sent||d.resends||c.resends)why.add('incomplete-or-resubmitted');
   if(!d.receiptVerified||!c.receiptVerified)why.add('receipts-unverified');
   if(!d.isolated||!c.isolated||!d.meterStable||!c.meterStable||d.otherProviderRequests||c.otherProviderRequests)why.add('contaminated-window');
   if([d,c].some(x=>x.startCycle!==x.endCycle||delta(x,direction)<0))why.add('meter-reversal-or-reset');
   blocks.push({a:d,i},{a:c,i});
 });
 for(let i=0;i<blocks.length;i++)for(let j=i+1;j<blocks.length;j++){
   const a=blocks[i],b=blocks[j];
   if(a.a.meter===b.a.meter&&overlaps(a.a,b.a)){
     reason[a.i].add('overlapping-meter-windows');reason[b.i].add('overlapping-meter-windows');
   }
 }
 const priorByMeterCycle=new Map();
 for(const b of blocks.slice().sort((x,y)=>x.a.start.localeCompare(y.a.start))){
   if(b.a.startCycle!==b.a.endCycle)continue;
   const key=b.a.meter+':'+b.a.startCycle, prior=priorByMeterCycle.get(key);
   if(prior && prior.a.end<=b.a.start && (direction==='remaining' ?
      b.a.startReading>prior.a.endReading : b.a.startReading<prior.a.endReading)){
     reason[prior.i].add('meter-reversal-between-windows');reason[b.i].add('meter-reversal-between-windows');
   }
   priorByMeterCycle.set(key,b);
 }
 const orders=new Set();
 let D=0,C=0,n=0,turns=0;
 const rows=v.pairs.map(({direct:d,crew:c},i)=>{
   const why=reason[i];
   if(!why.size){
     const key=[d.meter,d.startCycle,d.profile].join(':');
     if(cohort!==null&&key!==cohort)why.add('different-aggregate-cohort');
     else cohort=key;
   }
   const order=d.end<=c.start?'direct-first':'crew-first';
   if(!why.size){D+=delta(d,direction);C+=delta(c,direction);n++;turns+=d.sent;orders.add(order);}
   return {pair:i+1,order,eligible:!why.size,exclusions:[...why],direct:metrics(d),crew:metrics(c)};
 });
 D=f(D);C=f(C);const E=f(n*step), measured=n?math(D,C,E):null;
 const sufficientlyRepeated=n>=2&&orders.size===2;
 const deltaPerTurn=turns&&D>0?D/turns:null;
 const planningScenarios=[0,1,3].map(point=>{
   const needed=2.05*step/(.05-point/100);
   return {hypotheticalPointPercent:point,directDeltaPerPairNeeded:f(needed),
     estimatedTurnsPerRoutePerPair:step&&deltaPerTurn?Math.ceil(needed/deltaPerTurn):null};
 });
 return {provenance:v.provenance,unit,targetPercent:TARGET,rows,eligiblePairs:n,eligibleMatchedTurnsPerRoute:turns,
  observed:v.provenance==='manual'?measured:null,modeled:v.provenance==='synthetic'?measured:null,
  verdict:v.provenance==='synthetic'?'synthetic-no-claim':!measured?'insufficient-precision-or-comparability':
   !sufficientlyRepeated?'needs-counterbalanced-repeat':measured.relation,
  sensitivity:{minimumPairsForTarget:2,requiresBothOrders:true,roundedErrorPerRoute:E,
   directDeltaNeededIfNoObservedDifference:f(41*E),eligibleDirectDelta:D,
   additionalDirectDeltaIfNoObservedDifference:f(Math.max(0,41*E-D)),
   planningScenarios,
   caution:'Quantization only. Manual receipt flags are attestations, not independent verification or statistical confidence.'},
  attribution:'Polls, review requests, completions and latency are descriptive. No request-count to provider usage conversion.'};
}
const MAX_INPUT_BYTES=262_144;
function readLocalLedger(path){
 const fd=openSync(path,constants.O_RDONLY|(constants.O_NONBLOCK??0));
 try{
   const file=fstatSync(fd);
   if(!file.isFile()||file.size>MAX_INPUT_BYTES)throw Error();
   // Check and read the same descriptor. Even if the file grows, never read
   // or allocate more than limit + one byte needed to detect excess input.
   const data=Buffer.alloc(MAX_INPUT_BYTES+1);
   let length=0;
   while(length<data.length){
     const n=readSync(fd,data,length,data.length-length,null);
     if(n===0)break;
     length+=n;
   }
   if(length>MAX_INPUT_BYTES)throw Error();
   return data.toString('utf8',0,length);
 }finally{closeSync(fd);}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
   // Read a bounded, explicitly local file. Never emit inputs or parser diagnostics.
   const file=process.argv[2];if(process.argv.length!==3||!file||file.includes('://'))throw Error();
   console.log(JSON.stringify(analyze(JSON.parse(readLocalLedger(file))),null,2));
 }catch{console.error('Invalid local measurement ledger; no report generated.');process.exitCode=1;}
}
