// Local, manually attested experiment; no provider metering or stored state.
import {aliases,measureUsagePair,describeUsagePair,inspectUsagePair,usageSeriesCohort,analyzeUsageSeries,describeUsageSeries,MAX_USAGE_SERIES_PAIRS} from './usage-measurement.mjs';
import {mountUsageLedgerPortability} from './usage-ledger-portability.mjs';
export {measureUsagePair,describeUsagePair,analyzeUsageSeries,describeUsageSeries};
export function mountUsageOverheadView(root,doc=root.ownerDocument){
  const make=(tag,txt)=>{const n=doc.createElement(tag);if(txt!==undefined)n.textContent=txt;return n;};
  const section=make('section'),heading=make('h3','Measure CrewWard usage overhead');
  section.className='cw-usage-overhead';
  section.setAttribute('aria-label','Manual usage comparison');
  const instructions=make('p','Compare the same harmless scenario on the same model/settings, meter and reset cycle. Run direct and CrewWard separately. Use the same private aliases A–C for matching items; enter readings and counts only, never questions, names, passwords or account details.');
  const note=make('p','Manual entries only. No live provider metering, spend estimate, request-count conversion or confidence interval. The target is 5% or less extra usage, not a promise. CrewWard saves nothing after signing out or reloading. You can manually copy a reviewed local backup below.');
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
  form.append(submit,clear,result);
  const ledger=make('section');ledger.className='cw-usage-series';
  ledger.setAttribute('aria-label','Recorded comparison pairs');
  const ledgerHeading=make('h4','Recorded comparison pairs (session only)');
  const ledgerHelp=make('p','Compare a pair above, then explicitly record it, even if it is excluded. Use one scenario, model/settings, meter, reading increment and reset cycle per ledger. Keep message and handoff scenarios separate; an idle period with no matched outcomes needs a different measurement protocol. Repeat with reversed order using new, non-overlapping minutes on the same experiment clock. Clear measurements clears the current form only; clear recorded pairs separately.');
  const record=button('Record reviewed pair','button'),nextPair=button('Prepare next pair (same setup)','button'),clearLedger=button('Clear recorded pairs','button');
  record.disabled=true;nextPair.disabled=true;clearLedger.disabled=true;
  const ledgerActions=make('div');ledgerActions.className='cw-usage-series-actions';ledgerActions.append(record,nextPair,clearLedger);
  const ledgerStatus=make('p','No recorded pairs yet. Record both route orders for the same scenario before assessing the target.');
  ledgerStatus.setAttribute('role','status');ledgerStatus.setAttribute('aria-live','polite');
  const ledgerRows=make('p');ledgerRows.className='cw-usage-series-rows';ledgerRows.setAttribute('aria-label','Eligibility of recorded pairs');
  const ledgerNotice=make('p');ledgerNotice.setAttribute('role','status');ledgerNotice.setAttribute('aria-live','polite');
  ledger.append(ledgerHeading,ledgerHelp,ledgerActions,ledgerNotice,ledgerStatus,ledgerRows);
  section.append(heading,note,instructions,form,ledger);root.append(section);
  let disposed=false,pending=null;
  const recorded=[];
  let portability;
  const listen=(el,event,handler)=>{el.addEventListener(event,handler);handlers.push([el,event,handler]);};
  const setText=(node,message)=>{if(node.firstChild?.nodeType===3)node.firstChild.data='';node.textContent=message;};
  const setResult=message=>setText(result,message);
  const discardPending=()=>{pending=null;record.disabled=true;};
  const invalidate=()=>{
    if(!disposed){discardPending();setResult('Measurements changed. Compare again.');setText(ledgerNotice,'');}
  };
  const value=n=>n.value===''?NaN:Number(n.value);
  const values=a=>Object.fromEntries(Object.entries(a).map(([k,n])=>[k,n.type==='checkbox'?n.checked:n.type==='number'?value(n):n.value]));
  const readPair=()=>({metric:metric.value,step:value(increment),direct:values(direct),crew:values(crew)});
  function reset(message='Enter a comparable pair to begin.'){
    if(disposed)return;
    discardPending();
    for(const el of controls){if(el.type==='checkbox')el.checked=false;else el.value='';}
    // Reset the previous Text node before replacement as well.
    setResult(message);
  }
  function renderLedger(){
    const report=analyzeUsageSeries(recorded);
    setText(ledgerStatus,describeUsageSeries(report));
    setText(ledgerRows,report.rows.map(row=>'Pair '+row.pair+' · '+row.order+' · '+
      (row.eligible?'Eligible': 'Excluded: '+row.exclusions.join(' '))).join('\n'));
    clearLedger.disabled=recorded.length===0;nextPair.disabled=recorded.length===0||recorded.length>=MAX_USAGE_SERIES_PAIRS;
    portability?.invalidate();
  }
  listen(form,'input',invalidate);listen(form,'change',invalidate);
  listen(form,'submit',event=>{
    event.preventDefault();if(disposed)return;
    discardPending();setText(ledgerNotice,'');
    const input=readPair();
    setResult(describeUsagePair(measureUsagePair(input)));
    if(!inspectUsagePair(input).valid)return;
    if(recorded.length>=MAX_USAGE_SERIES_PAIRS){
      setText(ledgerNotice,'This ledger has 16 pairs. Clear recorded pairs to begin a new ledger.');return;
    }
    if(recorded.length&&usageSeriesCohort(input)!==usageSeriesCohort(recorded[0])){
      setText(ledgerNotice,'Use the same scenario, model/settings, meter, increment and cycle as the first recorded direct run. Clear recorded pairs for a new experiment.');return;
    }
    const serialized=JSON.stringify(input);
    if(recorded.some(p=>JSON.stringify(p)===serialized)){
      setText(ledgerNotice,'This exact pair is already recorded. Use new run windows for another trial.');return;
    }
    pending=input;record.disabled=false;
    setText(ledgerNotice,'Review the comparison result above, then record the pair below. A failed or inconclusive attempt is kept as an exclusion or limited-precision entry.');
  });
  listen(record,'click',()=>{
    if(disposed||!pending)return;
    // Compare again if any field changed without an input/change event.
    if(JSON.stringify(readPair())!==JSON.stringify(pending)){
      invalidate();return;
    }
    recorded.push(pending);discardPending();renderLedger();
    setText(ledgerNotice,'Pair '+recorded.length+' recorded for this session. Clear the current form or enter the next pair on the same clock.');
  });
  listen(nextPair,'click',()=>{
    if(disposed||!recorded.length||recorded.length>=MAX_USAGE_SERIES_PAIRS)return;
    const first=recorded[0];
    reset('Enter new run windows and readings, then compare.');
    metric.value=first.metric;increment.value=String(first.step);
    for(const fields of [direct,crew]){
      for(const k of ['scenario','profile','cycle'])fields[k].value=first.direct[k];
    }
    setText(ledgerNotice,'Same setup selected. Enter new minutes, readings and outcome counts; attestations must be checked again.');
    direct.start.focus?.();
  });
  listen(clear,'click',()=>{reset();if(!disposed)setText(ledgerNotice,'');});
  listen(clearLedger,'click',()=>{
    if(disposed)return;
    recorded.length=0;discardPending();renderLedger();
    setText(ledgerNotice,'Recorded pairs cleared. Compare the current measurements again before recording.');
  });
  portability=mountUsageLedgerPortability(section,doc,{readPairs:()=>recorded,onRestore(pairs){
    if(disposed||recorded.length)return false;
    discardPending();recorded.push(...pairs);renderLedger();setText(ledgerNotice,'Restored from a private local backup. Manual observations only.');return true;
  }});
  return {dispose(){
    if(disposed)return;
    portability.dispose();
    reset('');disposed=true;recorded.length=0;
    setText(ledgerStatus,'');setText(ledgerRows,'');setText(ledgerNotice,'');
    clearLedger.disabled=true;nextPair.disabled=true;
    for(const [el,event,handler] of handlers.splice(0))el.removeEventListener(event,handler);
    controls.length=0;section.remove();
  }};
}
