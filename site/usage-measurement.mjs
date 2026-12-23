// Local, manually attested experiment; no provider metering or stored state.
const TARGET=5;
export const MAX_USAGE_SERIES_PAIRS=16;
export const aliases=['A','B','C'];
const metrics={
  'remaining-pp':{scale:100,max:10000,remaining:true,steps:[1,10,100]},
  'used-pp':{scale:100,max:10000,remaining:false,steps:[1,10,100]},
  tokens:{scale:1,max:1e9,remaining:false,steps:[1,10,100]}
};
const whole=(n,max)=>Number.isSafeInteger(n)&&n>=0&&n<=max;
const armKeys=['scenario','profile','cycle','start','end','before','after','sent','matched','resends','receipt','isolated','stable'];
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const unknown=reason=>({state:'unknown',reason});
function scaled(n,s){
  if(typeof n!=='number'||!Number.isFinite(n))return NaN;
  const v=n*s;
  return Math.abs(v-Math.round(v))<1e-7?Math.round(v):NaN;
}
// Minutes are relative to one experiment/cycle, not wall-clock dates or provider account IDs.
// "Receipt", "isolated", "stable" are user's attestations, not verified by this software.
// Structural validation is separate from pair eligibility so a recorded failed
// attempt can remain visible instead of silently disappearing from the ledger.
export function inspectUsagePair(input){
  const invalid=reason=>({valid:false,reason});
  if(!exact(input,['metric','step','direct','crew'])||!Object.hasOwn(metrics,input.metric))return invalid('Choose a comparable meter and its reading increment.');
  const m=metrics[input.metric],step=scaled(input.step,m.scale),d=input.direct,c=input.crew;
  if(!m.steps.includes(step))return invalid('Choose a valid reading increment for this meter.');
  for(const a of [d,c]){
    if(!exact(a,armKeys)||!['scenario','profile','cycle'].every(k=>aliases.includes(a[k]))||
       !whole(a.start,10080)||!whole(a.end,10080)||a.start>=a.end||
       !['sent','matched','resends'].every(k=>whole(a[k],100000))||
       !['receipt','isolated','stable'].every(k=>typeof a[k]==='boolean')||
       ![a.before,a.after].every(n=>whole(scaled(n,m.scale),m.max)&&scaled(n,m.scale)%step===0))
      return invalid('Complete both runs with valid readings, increments and relative minute ranges.');
  }
  const early=d.end<=c.start?d:c,late=early===d?c:d;
  const before=a=>scaled(a.before,m.scale),after=a=>scaled(a.after,m.scale);
  const delta=a=>m.remaining?before(a)-after(a):after(a)-before(a);
  const overlap=d.start<c.end&&c.start<d.end;
  let reason='';
  if(['scenario','profile','cycle'].some(k=>d[k]!==c[k])||d.sent!==c.sent)
    reason='Scenario, model/settings, measurement cycle and attempted count must match.';
  else if(!d.sent||[d,c].some(a=>a.matched!==a.sent||a.resends||!a.receipt))
    reason='Both runs must complete all matching outcomes without resends, with receipts checked by you.';
  else if([d,c].some(a=>!a.isolated||!a.stable))
    reason='Cannot attribute a difference if the meter changed/reset or unrelated work ran.';
  else if(overlap)reason='Use separate non-overlapping windows on the same meter.';
  else if((m.remaining?before(late)>after(early):before(late)<after(early))||[d,c].some(a=>delta(a)<0))
    reason='Meter reversal or reset detected within or between the windows.';
  return {valid:true,reason,step,scale:m.scale,remaining:m.remaining,D:delta(d),C:delta(c),
    order:overlap?'Overlapping':early===d?'Direct first':'CrewWard first',matchedPerRun:d.matched};
}
function bounds(D,C,E){
  const estimate=100*(C-D)/D,low=100*(Math.max(0,C-E)/(D+E)-1),high=100*((C+E)/(D-E)-1);
  // Exact comparison in scaled integer units, outward-rounded display. Never report a statistical confidence interval.
  const relation=100*(C+E)<=105*(D-E)?'compatible':100*Math.max(0,C-E)>105*(D+E)?'above':'unresolved';
  return {estimatePercent:Math.round(estimate),lowerPercent:Math.floor(low+1e-10),
    upperPercent:Math.ceil(high-1e-10),relation};
}
export function measureUsagePair(input){
  const p=inspectUsagePair(input);
  if(!p.valid||p.reason)return unknown(p.reason);
  if(p.D<=p.step)return unknown('Direct baseline is too small for this reading increment. Measure more matched work.');
  return {state:'measured',target:TARGET,...bounds(p.D,p.C,p.step),order:p.order,matchedPerRun:p.matchedPerRun};
}
export function describeUsagePair(result){
  if(result.state==='unknown')return 'Unknown: '+result.reason;
  const interpretation=result.relation==='compatible'?'This pair is compatible with the 5% target at this reading resolution.':
    result.relation==='above'?'This pair is above the 5% target at this reading resolution.':
    'This pair cannot resolve the 5% target at this reading resolution.';
  return 'Observed difference: about '+result.estimatePercent+'%. Reading-resolution-only range: '+result.lowerPercent+'% to '+result.upperPercent+
    '%. '+interpretation+' '+result.order+', '+result.matchedPerRun+' matched outcomes per run. Repeat with opposite order before drawing a conclusion.';
}

// Compare only one manually identified scenario/profile/cycle and one meter.
// We keep every structurally valid recorded attempt, including exclusions.
export function usageSeriesCohort(input){
  const p=inspectUsagePair(input);
  if(!p.valid)return '';
  const d=input.direct;
  return [input.metric,input.step,d.scenario,d.profile,d.cycle].join(':');
}
export function analyzeUsageSeries(pairs){
  const invalid=reason=>({state:'unknown',reason,rows:[],recordedPairs:0,eligiblePairs:0});
  if(!Array.isArray(pairs)||pairs.length>MAX_USAGE_SERIES_PAIRS)return invalid('This ledger needs at most 16 recorded pairs.');
  if(!pairs.length)return {state:'empty',rows:[],recordedPairs:0,eligiblePairs:0};
  const inspected=pairs.map(inspectUsagePair);
  if(inspected.some(p=>!p.valid))return invalid('A recorded entry is malformed. Clear the ledger and review the entries again.');
  const first=pairs[0],firstCohort=usageSeriesCohort(first),m=metrics[first.metric],step=inspected[0].step;
  // Different metric or reading resolution cannot share an experiment.
  if(pairs.some(x=>x.metric!==first.metric||x.step!==first.step))
    return invalid('Meter or reading increment differs. Use separate ledgers.');
  const reasons=inspected.map((p,i)=>{
    const why=new Set();
    if(p.reason)why.add(p.reason);
    if(p.D===0)why.add('Direct baseline is zero.');
    if(usageSeriesCohort(pairs[i])!==firstCohort)why.add('Not the same scenario, model/settings or cycle as the first entry.');
    return why;
  });
  // All recorded windows count for overlap/reversal checks, even failed pairs.
  // Compare only windows on the same declared cycle. A reset starts a new ledger.
  const windows=pairs.flatMap(({direct,crew},i)=>[{arm:direct,i},{arm:crew,i}]);
  const mark=(a,b,reason)=>{reasons[a.i].add(reason);reasons[b.i].add(reason);};
  for(let i=0;i<windows.length;i++)for(let j=i+1;j<windows.length;j++){
    const a=windows[i],b=windows[j];
    if(a.arm.cycle!==b.arm.cycle)continue;
    if(a.arm.start<b.arm.end&&b.arm.start<a.arm.end){
      if(a.i!==b.i)mark(a,b,'Overlapping windows across recorded pairs.');
      continue;
    }
    const [early,late]=a.arm.end<=b.arm.start?[a,b]:[b,a];
    const end=scaled(early.arm.after,m.scale),start=scaled(late.arm.before,m.scale);
    if((m.remaining?start>end:start<end)&&early.i!==late.i)mark(early,late,'Meter reversal between recorded pairs.');
  }
  let D=0,C=0,n=0,matched=0;const orders=new Set();
  const rows=inspected.map((p,i)=>{
    const exclusions=[...reasons[i]];
    if(!exclusions.length){D+=p.D;C+=p.C;n++;matched+=p.matchedPerRun;orders.add(p.order);}
    return {pair:i+1,order:p.order,eligible:!exclusions.length,exclusions};
  });
  const E=n*step,planningError=Math.max(2,n)*step;
  const common={rows,recordedPairs:pairs.length,eligiblePairs:n,matchedPerRoute:matched,
    directTotal:D/m.scale,crewTotal:C/m.scale,unit:first.metric==='tokens'?'tokens':'percentage points',
    errorPerRoute:E/m.scale,directNeededAtZeroDifference:41*planningError/m.scale,
    zeroDifferenceCannotFit:first.metric!=='tokens'&&82*planningError>m.max};
  if(!n||D<=E)return {state:'unknown',reason:'No sufficient comparable direct baseline at this reading increment.',...common};
  const interpretation=bounds(D,C,E);
  return {state:'measured',...common,...interpretation,verdict:n<2||orders.size!==2?'needs-counterbalance':interpretation.relation};
}
export function describeUsageSeries(result){
  if(result.state==='empty')return 'No recorded pairs yet. Record both route orders for the same scenario before assessing the target.';
  if(!result.recordedPairs)return 'Unknown: '+result.reason;
  const prefix=result.eligiblePairs+' of '+result.recordedPairs+' recorded pairs eligible; '+result.matchedPerRoute+
    ' eligible matched outcomes per route. Eligible totals: direct '+result.directTotal+' '+result.unit+
    ', CrewWard '+result.crewTotal+' '+result.unit+'. ';
  const planning='If the observed difference were zero, at least '+result.directNeededAtZeroDifference+' '+result.unit+
    ' of direct usage would be needed at this resolution for a repeated series. '+
    (result.zeroDifferenceCannotFit?'Even two equal routes at that precision would exceed one 100-point cycle. Seek a finer meter; do not spend allowance to force a result. ':'This is a precision example, not a recommendation to consume more allowance. ');
  const note='Manual attestations only; no provider verification, statistical confidence or cost attribution.';
  if(result.state==='unknown')return prefix+'Unknown: '+result.reason+' '+planning+note;
  const verdict=result.verdict==='needs-counterbalance'?'No target verdict: repeat using both route orders.':
    result.verdict==='compatible'?'This repeated series is compatible with the 5% target at this reading resolution.':
    result.verdict==='above'?'This repeated series is above the 5% target at this reading resolution.':
    'This repeated series cannot resolve the 5% target at this reading resolution.';
  return prefix+'Observed difference: about '+result.estimatePercent+'%. Reading-resolution-only range: '+result.lowerPercent+
    '% to '+result.upperPercent+'%. '+verdict+' '+planning+note;
}
