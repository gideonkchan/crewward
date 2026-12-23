// Local, manually attested experiment; no provider metering or stored state.
const TARGET=5;
const aliases=['A','B','C'];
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
export function measureUsagePair(input){
  if(!exact(input,['metric','step','direct','crew'])||!Object.hasOwn(metrics,input.metric))return unknown('Choose a comparable meter and its reading increment.');
  const m=metrics[input.metric],step=scaled(input.step,m.scale),d=input.direct,c=input.crew;
  if(!m.steps.includes(step))return unknown('Choose a valid reading increment for this meter.');
  for(const a of [d,c]){
    if(!exact(a,armKeys)||!['scenario','profile','cycle'].every(k=>aliases.includes(a[k]))||
       !whole(a.start,10080)||!whole(a.end,10080)||a.start>=a.end||
       !['sent','matched','resends'].every(k=>whole(a[k],100000))||
       !['receipt','isolated','stable'].every(k=>typeof a[k]==='boolean')||
       ![a.before,a.after].every(n=>whole(scaled(n,m.scale),m.max)&&scaled(n,m.scale)%step===0))
      return unknown('Complete both runs with valid readings, increments and relative minute ranges.');
  }
  if(['scenario','profile','cycle'].some(k=>d[k]!==c[k])||d.sent!==c.sent)
    return unknown('Scenario, model/settings, measurement cycle and attempted count must match.');
  if(!d.sent||[d,c].some(a=>a.matched!==a.sent||a.resends||!a.receipt))
    return unknown('Both runs must complete all matching outcomes without resends, with receipts checked by you.');
  if([d,c].some(a=>!a.isolated||!a.stable))
    return unknown('Cannot attribute a difference if the meter changed/reset or unrelated work ran.');
  if(d.start<c.end&&c.start<d.end)return unknown('Use separate non-overlapping windows on the same meter.');
  const early=d.end<=c.start?d:c,late=early===d?c:d;
  const before=a=>scaled(a.before,m.scale),after=a=>scaled(a.after,m.scale);
  const delta=a=>m.remaining?before(a)-after(a):after(a)-before(a);
  if((m.remaining?before(late)>after(early):before(late)<after(early))||[d,c].some(a=>delta(a)<0))
    return unknown('Meter reversal or reset detected within or between the windows.');
  const D=delta(d),C=delta(c);
  // Two individually rounded endpoint readings imply +/- one full reading increment per delta.
  if(D<=step)return unknown('Direct baseline is too small for this reading increment. Measure more matched work.');
  const estimate=100*(C-D)/D,low=100*(Math.max(0,C-step)/(D+step)-1),high=100*((C+step)/(D-step)-1);
  // Exact comparison in scaled integer units, outward-rounded display. Never report a statistical confidence interval.
  const relation=100*(C+step)<=105*(D-step)?'compatible':100*Math.max(0,C-step)>105*(D+step)?'above':'unresolved';
  return {state:'measured',target:TARGET,estimatePercent:Math.round(estimate),lowerPercent:Math.floor(low+1e-10),
    upperPercent:Math.ceil(high-1e-10),relation,order:early===d?'Direct first':'CrewWard first',matchedPerRun:d.matched};
}
export function describeUsagePair(result){
  if(result.state==='unknown')return 'Unknown: '+result.reason;
  const interpretation=result.relation==='compatible'?'This pair is compatible with the 5% target at this reading resolution.':
    result.relation==='above'?'This pair is above the 5% target at this reading resolution.':
    'This pair cannot resolve the 5% target at this reading resolution.';
  return 'Observed difference: about '+result.estimatePercent+'%. Reading-resolution-only range: '+result.lowerPercent+'% to '+result.upperPercent+
    '%. '+interpretation+' '+result.order+', '+result.matchedPerRun+' matched outcomes per run. Repeat with opposite order before drawing a conclusion.';
}
export function mountUsageOverheadView(root,doc=root.ownerDocument){
  const make=(tag,txt)=>{const n=doc.createElement(tag);if(txt!==undefined)n.textContent=txt;return n;};
  const section=make('section'),heading=make('h3','Measure CrewWard usage overhead');
  section.className='cw-usage-overhead';
  section.setAttribute('aria-label','Manual usage comparison');
  const instructions=make('p','Compare the same harmless scenario on the same model/settings, meter and reset cycle. Run direct and CrewWard separately. Use the same private aliases A–C for matching items; enter readings and counts only, never questions, names, passwords or account details.');
  const note=make('p','Manual entries only. No live provider metering, spend estimate, request-count conversion or confidence interval. The target is 5% or less extra usage, not a promise. This view does not save anything.');
  const form=make('form'),controls=[],handlers=[];
  form.autocomplete='off';
  const button=(label,type)=>{const b=make('button',label);b.type=type;return b;};
  const add=(where,label,field)=>{const wrap=make('label',label+' ');wrap.append(field);where.append(wrap);controls.push(field);return field;};
  const select=(where,label,options)=>{
    const s=make('select');s.required=true; const empty=make('option','Choose');empty.value='';s.append(empty);
    for(const [value,text] of options){const o=make('option',text);o.value=value;s.append(o);}
    return add(where,label,s);
  };
  const numeric=(where,label,max,step=1)=>{
    const n=make('input');n.type='number';n.min='0';n.max=String(max);n.step=String(step);n.required=true;n.autocomplete='off';
    n.inputMode=step===1?'numeric':'decimal';return add(where,label,n);
  };
  const check=(where,label)=>{const n=make('input');n.type='checkbox';return add(where,label,n);};
  const metric=select(form,'Same meter and direction',[['remaining-pp','Remaining weekly percentage points'],['used-pp','Used weekly percentage points'],['tokens','Manually observed token count (used)']]);
  const increment=select(form,'Smallest reading increment',[['0.01','0.01 percentage points'],['0.1','0.1 percentage points'],['1','1 unit'],['10','10 tokens'],['100','100 tokens']]);
  form.append(make('p','Relative minutes: choose one experiment clock, starting at minute 0; enter disjoint start/end minutes within the same reset cycle (up to 7 days).'));
  const aliasesAsOptions=aliases.map(x=>[x,x]);
  const arm=(title)=>{
    const set=make('fieldset');set.append(make('legend',title));form.append(set);
    return {scenario:select(set,'Harmless scenario alias',aliasesAsOptions),profile:select(set,'Exact model/settings alias',aliasesAsOptions),
      cycle:select(set,'Measurement cycle alias',aliasesAsOptions),start:numeric(set,'Start minute',10080),end:numeric(set,'End minute',10080),
      before:numeric(set,'Reading before',1e9,0.01),after:numeric(set,'Reading after',1e9,0.01),sent:numeric(set,'Attempted outcomes',100000),
      matched:numeric(set,'Completed matching outcomes',100000),resends:numeric(set,'Resends',100000),
      receipt:check(set,'I checked every outcome receipt.'),isolated:check(set,'No unrelated metered work occurred.'),
      stable:check(set,'Same meter; no reset, rollover or metering change.')};
  };
  const direct=arm('Direct run'),crew=arm('CrewWard run'),result=make('p','Enter a comparable pair to begin.');
  result.setAttribute('role','status');result.setAttribute('aria-live','polite');
  const submit=button('Compare measured pair','submit'),clear=button('Clear measurements','button');
  form.append(submit,clear,result);section.append(heading,note,instructions,form);root.append(section);
  let disposed=false;
  const listen=(el,event,handler)=>{el.addEventListener(event,handler);handlers.push([el,event,handler]);};
  const setResult=message=>{if(result.firstChild?.nodeType===3)result.firstChild.data='';result.textContent=message;};
  const invalidate=()=>{if(!disposed)setResult('Measurements changed. Compare again.');};
  const value=n=>n.value===''?NaN:Number(n.value);
  const values=a=>Object.fromEntries(Object.entries(a).map(([k,n])=>[k,n.type==='checkbox'?n.checked:n.type==='number'?value(n):n.value]));
  function reset(message='Enter a comparable pair to begin.'){
    if(disposed)return;
    for(const el of controls){if(el.type==='checkbox')el.checked=false;else el.value='';}
    // Reset the previous Text node before replacement as well.
    setResult(message);
  }
  listen(form,'input',invalidate);listen(form,'change',invalidate);
  listen(form,'submit',event=>{
    event.preventDefault();if(disposed)return;
    setResult(describeUsagePair(measureUsagePair({metric:metric.value,step:value(increment),direct:values(direct),crew:values(crew)})));
  });
  listen(clear,'click',()=>reset());
  return {dispose(){
    if(disposed)return;
    reset('');disposed=true;
    for(const [el,event,handler] of handlers.splice(0))el.removeEventListener(event,handler);
    controls.length=0;section.remove();
  }};
}
