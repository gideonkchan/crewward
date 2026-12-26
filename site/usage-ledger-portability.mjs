// Local reviewable backup for one manually attested usage experiment.
// This is not provider-verified data and never establishes account identity.
import {inspectUsagePair,usageSeriesCohort,analyzeUsageSeries,describeUsageSeries,MAX_USAGE_SERIES_PAIRS} from './usage-measurement.mjs';
import {keepMeetingFocusVisible} from './meeting-followup.mjs';
const schema=1,kind='crewward-manual-usage-ledger';
export const MAX_USAGE_BACKUP_CHARS=24000;
const armKeys=['scenario','profile','cycle','start','end','before','after','sent','matched','resends','receipt','isolated','stable'];
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const cleanArm=a=>Object.fromEntries(armKeys.map(k=>[k,a[k]]));
const cleanPair=p=>({metric:p.metric,step:p.step,direct:cleanArm(p.direct),crew:cleanArm(p.crew)});
function normalizePairs(pairs){
  if(!Array.isArray(pairs)||pairs.length<1||pairs.length>MAX_USAGE_SERIES_PAIRS)return {ok:false,code:'size'};
  for(const p of pairs)if(!exact(p,['metric','step','direct','crew'])||typeof p.metric!=='string'||!inspectUsagePair(p).valid)return {ok:false,code:'invalid'};
  const cohort=usageSeriesCohort(pairs[0]);
  if(pairs.some(p=>usageSeriesCohort(p)!==cohort))return {ok:false,code:'cohort'};
  const clean=pairs.map(cleanPair);
  if(new Set(clean.map(p=>JSON.stringify(p))).size!==clean.length)return {ok:false,code:'duplicate'};
  return {ok:true,pairs:clean};
}
const packet=pairs=>({schema,kind,pairs});
export function createUsageBackup(pairs){
  const checked=normalizePairs(pairs);
  if(!checked.ok)return checked;
  const text=JSON.stringify(packet(checked.pairs),null,2);
  if(text.length>MAX_USAGE_BACKUP_CHARS)return {ok:false,code:'size'};
  return {ok:true,text,count:checked.pairs.length};
}
export function parseUsageBackup(source){
  if(typeof source!=='string'||source.length>MAX_USAGE_BACKUP_CHARS)return {ok:false,code:'size'};
  let raw;
  try{raw=JSON.parse(source);}catch{return {ok:false,code:'invalid'};}
  if(!exact(raw,['schema','kind','pairs'])||raw.schema!==schema||raw.kind!==kind)return {ok:false,code:'invalid'};
  const checked=normalizePairs(raw.pairs);
  if(!checked.ok)return checked;
  // Only our canonical exported JSON (pretty or compact) is accepted. This
  // rejects duplicate object keys, silently lost values, unknown fields and
  // arbitrary edited metadata. Allow a copied JSON file's ordinary CRLF.
  const text=source.replace(/\r\n/gu,'\n').trim(),canonical=packet(checked.pairs);
  if(text!==JSON.stringify(canonical,null,2)&&text!==JSON.stringify(canonical))return {ok:false,code:'noncanonical'};
  return {...checked,report:analyzeUsageSeries(checked.pairs)};
}
const messages={
 size:'Use a backup with 1–16 pairs and at most 24,000 characters.',
 invalid:'This is not a valid CrewWard manual usage backup.',
 cohort:'Use one scenario, model/settings, meter, increment and cycle in each backup.',
 duplicate:'The backup contains a duplicate comparison pair.',
 noncanonical:'Paste the exact CrewWard-exported backup without editing its JSON.',
};
export function mountUsageLedgerPortability(root,doc,{readPairs,onRestore}){
  const node=(tag,text)=>{const n=doc.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
  const btn=text=>{const b=node('button',text);b.type='button';return b;};
  const box=node('details');box.className='cw-usage-portability';
  const summary=node('summary','Local usage ledger backup');
  const help=node('p','Review and manually copy a backup of your recorded comparisons, then paste it into an empty ledger in another workspace session. It contains only aliases, readings, times, counts and attestations. These readings may still be private: keep the backup private. It is not saved or sent by CrewWard.');
  const prepare=btn('Review usage backup'),clearExport=btn('Clear backup preview');
  const exportActions=node('div');exportActions.className='cw-usage-portability-actions';exportActions.append(prepare,clearExport);
  const exportStatus=node('p');exportStatus.setAttribute('role','status');
  const output=node('textarea');output.name='usage-backup-output';output.readOnly=true;output.rows=6;output.autocomplete='off';output.spellcheck=false;
  const outputLabel=node('label','Review and copy the backup JSON ');outputLabel.append(output);outputLabel.hidden=true;
  const importHeading=node('h5','Restore into an empty ledger');
  const importHelp=node('p','Restore only when you know this is the same experiment and the aliases, relative minute clock, meter and reset cycle still mean the same thing. These are your manual observations, not a provider attestation. A restored result is recalculated, not trusted from a copied verdict.');
  const input=node('textarea');input.name='usage-backup-input';input.rows=6;input.autocomplete='off';input.spellcheck=false;
  const inputLabel=node('label','Paste the exact backup JSON ');inputLabel.append(input);
  const review=btn('Review backup import'),clearInput=btn('Clear pasted backup');
  const importActions=node('div');importActions.className='cw-usage-portability-actions';importActions.append(review,clearInput);
  const status=node('p');status.setAttribute('role','status');
  const report=node('p');report.className='cw-usage-backup-report';report.setAttribute('aria-live','polite');
  const attested=node('input');attested.name='usage-backup-attested';attested.type='checkbox';attested.autocomplete='off';
  const attestation=node('label');attestation.append(attested,node('span',' I checked that this is the intended experiment and the recorded aliases and readings are correct.'));
  const confirm=btn('Restore reviewed backup');confirm.disabled=true;attestation.hidden=true;attested.disabled=true;
  box.append(summary,help,exportActions,exportStatus,outputLabel,importHeading,importHelp,inputLabel,importActions,status,report,attestation,confirm);root.append(box);
  let disposed=false,reviewed=null;const handlers=[];
  const listen=(el,event,fn)=>{el.addEventListener(event,fn);handlers.push([el,event,fn]);};
  const setText=(el,text)=>{if(el.firstChild?.nodeType===3)el.firstChild.data='';el.textContent=text;};
  function clearOutput(message=''){output.value='';outputLabel.hidden=true;clearExport.disabled=true;setText(exportStatus,message);}
  function clearReview(message=''){
    reviewed=null;attested.checked=false;attested.disabled=true;attestation.hidden=true;confirm.disabled=true;setText(report,'');setText(status,message);
  }
  function invalidate(){
    if(disposed)return;clearOutput();const hadDraft=!!input.value;input.value='';
    clearReview(hadDraft?'Ledger changed. Pasted backup cleared. Review it again if the ledger is empty.':'');
    const empty=readPairs().length===0;prepare.disabled=empty;review.disabled=!empty;input.disabled=!empty;
  }
  listen(prepare,'click',()=>{
    if(disposed)return;clearOutput();const result=createUsageBackup(readPairs());
    if(!result.ok){setText(exportStatus,messages[result.code]??'No backup available.');return;}
    output.value=result.text;outputLabel.hidden=false;clearExport.disabled=false;
    setText(exportStatus,result.count+' recorded pairs. Review and manually copy only if you want to keep this private backup.');
    output.focus?.();output.setSelectionRange?.(0,0);output.scrollTop=0;
  });
  listen(clearExport,'click',()=>{if(!disposed)clearOutput('Backup preview cleared.');});
  const changed=()=>{if(!disposed)clearReview('Review the pasted backup before restoring.');};
  listen(input,'input',changed);listen(input,'change',changed);
  listen(clearInput,'click',()=>{if(!disposed){input.value='';clearReview('Pasted backup cleared.');}});
  listen(review,'click',()=>{
    if(disposed)return;clearReview();
    if(readPairs().length){setText(status,'Restore only into an empty ledger; existing pairs are not overwritten.');return;}
    const source=input.value,result=parseUsageBackup(source);
    if(!result.ok){setText(status,messages[result.code]??'Invalid backup.');return;}
    reviewed={source,pairs:result.pairs};setText(status,'Reviewed only: '+result.pairs.length+' pairs. Check the experiment before restoring.');
    setText(report,[describeUsageSeries(result.report),...result.report.rows.map(row=>'Pair '+row.pair+' · '+row.order+' · '+(row.eligible?'Eligible':'Excluded: '+row.exclusions.join(' ')))].join('\n'));attested.disabled=false;attestation.hidden=false;
  });
  listen(attested,'change',()=>{if(!disposed)confirm.disabled=!reviewed||!attested.checked;});
  listen(confirm,'click',()=>{
    if(disposed||!reviewed||!attested.checked||confirm.disabled)return;
    if(input.value!==reviewed.source||readPairs().length){clearReview('The backup or ledger changed. Review again; nothing was restored.');return;}
    const result=parseUsageBackup(input.value);
    if(!result.ok){clearReview('Invalid backup. Nothing was restored.');return;}
    input.value='';clearReview();if(onRestore(result.pairs)!==true){setText(status,'Nothing was restored. Review again.');return;}
    setText(status,result.pairs.length+' pairs restored as manual, unverified observations.');
  });
  for(const control of [summary,prepare,clearExport,output,input,review,clearInput,attested,confirm])if(control.style)keepMeetingFocusVisible(control,()=>disposed);
  invalidate();
  return {invalidate,dispose(){
    if(disposed)return;clearOutput();input.value='';clearReview();disposed=true;
    for(const [el,event,fn] of handlers.splice(0))el.removeEventListener(event,fn);
    for(const el of [prepare,clearExport,output,input,review,clearInput,attested,confirm])el.disabled=true;
    box.open=false;box.remove();
  }};
}
