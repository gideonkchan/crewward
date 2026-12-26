// One explicitly captured operator-recorded baseline in this signed-in session.
// No provider identity, event history, evidence URL, persistence or remote action.
import {keepMeetingFocusVisible} from './meeting-followup.mjs';
const statuses=new Set(['open','blocked','done']);
const baselineKeys=['id','owner','status','dueDate','hasEvidenceLink','pendingHandoff'];
const tracked=['owner','status','dueDate','hasEvidenceLink','pendingHandoff'];
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const validId=id=>typeof id==='string'&&/^task-[1-9][0-9]{0,4}$/u.test(id);
const text=(s,n)=>typeof s==='string'&&s.length>0&&s.length<=n&&s===s.trim()&&!/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(s);
function validDate(v){
 if(v==='')return true;
 if(typeof v!=='string'||!/^\d{4}-\d\d-\d\d$/u.test(v)||v.startsWith('0000-'))return false;
 const time=Date.parse(v+'T00:00:00Z');
 return Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===v;
}
function validRow(r){
 return exact(r,baselineKeys)&&validId(r.id)&&text(r.owner,80)&&statuses.has(r.status)&&validDate(r.dueDate)&&
  typeof r.hasEvidenceLink==='boolean'&&typeof r.pendingHandoff==='boolean'&&!(r.status==='done'&&r.pendingHandoff);
}
const byId=(a,b)=>Number(a.id.slice(5))-Number(b.id.slice(5));
const strip=r=>Object.fromEntries(baselineKeys.map(k=>[k,r[k]]));
function project(tasks){
 if(!Array.isArray(tasks)||tasks.length>200)return null;
 const result=[],seen=new Set();
 for(const task of tasks){
   if(!task||!text(task.title,160)||!validId(task.id)||seen.has(task.id)||
      !(task.handoff===null||(task.handoff&&typeof task.handoff==='object'&&text(task.handoff.to,80))))return null;
   const row={id:task.id,owner:task.owner,status:task.status,dueDate:task.dueDate,hasEvidenceLink:task.hasEvidenceLink,pendingHandoff:task.handoff!==null};
   if(!validRow(row))return null;
   seen.add(row.id);result.push({...row,title:task.title});
 }
 return result.sort(byId);
}
function iso(time){
 if(!Number.isSafeInteger(time)||time<0||time>8640000000000000)return null;
 return new Date(time).toISOString();
}
function validBaseline(baseline){
 if(!exact(baseline,['at','rows'])||iso(baseline.at)===null||!Array.isArray(baseline.rows)||baseline.rows.length>200)return false;
 const ids=new Set();
 for(const row of baseline.rows){if(!validRow(row)||ids.has(row.id))return false;ids.add(row.id);}
 return true;
}
function totals(rows){
 const t={total:rows.length,open:0,waiting:0,done:0,doneWithLink:0,doneWithoutLink:0,pending:0,unfinished:0};
 for(const r of rows){
   if(r.status==='done'){t.done++;t[r.hasEvidenceLink?'doneWithLink':'doneWithoutLink']++;}
   else{t.unfinished++;t[r.status==='blocked'?'waiting':'open']++;}
   if(r.pendingHandoff)t.pending++;
 }
 return t;
}
export function captureWorkloadBaseline(tasks,time){
 const rows=project(tasks);
 if(!rows||!iso(time))return {ok:false,code:'unavailable'};
 return {ok:true,baseline:{at:time,rows:rows.map(strip)},totals:totals(rows)};
}
function compareProjected(baseline,rows,time){
 if(!validBaseline(baseline)||!rows||!iso(time))return {ok:false,code:'unavailable'};
 if(time<baseline.at)return {ok:false,code:'clock'};
 const before=new Map(baseline.rows.map(row=>[row.id,row])),after=new Map(rows.map(row=>[row.id,row]));
 const changes={new:0,missing:0,retained:0,changed:0,unchanged:0,owner:0,status:0,dueDate:0,hasEvidenceLink:0,pendingHandoff:0,
  newlyDoneWithLink:0,newlyDoneWithoutLink:0,newDoneWithLink:0,newDoneWithoutLink:0,reopened:0,stillWaiting:0};
 const differences=[],owners=new Map();
 function countOwners(list,side){
   for(const r of list){
     const group=owners.get(r.owner)??{owner:r.owner,before:0,after:0,beforeWaiting:0,afterWaiting:0,beforePending:0,afterPending:0};
     if(r.status!=='done')group[side]++;
     if(r.status==='blocked')group[side+'Waiting']++;
     if(r.pendingHandoff)group[side+'Pending']++;
     owners.set(r.owner,group);
   }
 }
 countOwners(baseline.rows,'before');countOwners(rows,'after');
 for(const r of rows){
   const old=before.get(r.id);
   if(!old){
     changes.new++;if(r.status==='done')changes[r.hasEvidenceLink?'newDoneWithLink':'newDoneWithoutLink']++;
     differences.push({id:r.id,title:r.title,kind:'new',after:strip(r)});continue;
   }
   changes.retained++;
   const fields=tracked.filter(k=>old[k]!==r[k]);
   if(fields.length){
     changes.changed++;for(const k of fields)changes[k]++;
     differences.push({id:r.id,title:r.title,kind:'changed',fields,before:strip(old),after:strip(r)});
   }else changes.unchanged++;
   if(old.status!=='done'&&r.status==='done')changes[r.hasEvidenceLink?'newlyDoneWithLink':'newlyDoneWithoutLink']++;
   if(old.status==='done'&&r.status!=='done')changes.reopened++;
   if(old.status==='blocked'&&r.status==='blocked')changes.stillWaiting++;
 }
 for(const r of baseline.rows)if(!after.has(r.id)){
   changes.missing++;differences.push({id:r.id,kind:'missing',before:strip(r)});
 }
 return {ok:true,baselineAt:baseline.at,comparedAt:time,before:totals(baseline.rows),after:totals(rows),changes,
  differences:differences.sort(byId),owners:[...owners.values()].sort((a,b)=>b.after-a.after||b.before-a.before||(a.owner<b.owner?-1:a.owner>b.owner?1:0))};
}
export function compareWorkloadBaseline(baseline,tasks,time){return compareProjected(baseline,project(tasks),time);}
const stamp=time=>iso(time)?.replace('T',' ').replace('Z',' UTC');
const counts=t=>t.total+' recorded tasks · '+t.unfinished+' unfinished ('+t.open+' open, '+t.waiting+' waiting) · '+t.done+' done ('+t.doneWithLink+' link unverified, '+t.doneWithoutLink+' no evidence link) · '+t.pending+' pending handoffs';
const captions={owner:'Recorded owner',status:'Recorded status',dueDate:'Due date',hasEvidenceLink:'Evidence link',pendingHandoff:'Pending handoff'};
function showValue(key,value){
 if(key==='status')return {open:'Open',blocked:'Waiting',done:'Done'}[value];
 if(key==='hasEvidenceLink')return value?'Present (unverified)':'Absent';
 if(key==='pendingHandoff')return value?'Recorded pending':'Not pending';
 return value||'Not recorded';
}
const scrub=node=>{
 if(node.nodeType===3||node.nodeType===4){node.data='';return;}
 const children=Array.from(node.childNodes??node.children??[]);
 for(const child of children)scrub(child);
 if(!node.childNodes&&typeof node.textContent==='string')node.textContent='';
};
export function mountWorkloadBaseline(root,doc,{clock=()=>Date.now()}={}){
 const node=(tag,text)=>{const el=doc.createElement(tag);if(text!==undefined)el.textContent=text;return el;};
 const button=text=>{const b=node('button',text);b.type='button';return b;};
 const box=node('details');box.className='cw-workload-baseline';
 if(box.style)Object.assign(box.style,{padding:'8px',minInlineSize:'0',overflowWrap:'anywhere',marginBlock:'16px',border:'1px solid #7599b5',borderRadius:'.75rem'});
 const summary=node('summary','Workload baseline and changes');if(summary.style)summary.style.fontWeight='700';
 const help=node('p','Capture one baseline of all recorded task IDs in this workspace session, including completed tasks, regardless of inbox filters. Compare later against the current records. Times are from this device clock in UTC. The baseline is temporary; it cannot survive session end or a page reload.');
 const privacy=node('p','This compares two recorded states only, not activity, intermediate history, assignments sent, verified identities, acceptance, merge, release or evidence proof. Disappearing records are not counted as completed. Only evidence link presence is retained, never its URL. Owner labels are exact, not identities.');
 const review=button('Review workload baseline'),capture=button('Capture reviewed baseline'),compare=button('Compare current records'),clear=button('Clear baseline');
 const actions=node('div');if(actions.style)Object.assign(actions.style,{display:'flex',flexWrap:'wrap',gap:'16px',marginBlock:'12px',minInlineSize:'0'});
 actions.append(review,capture,compare,clear);
 const status=node('p');status.setAttribute('role','status');
 const baselineInfo=node('p');baselineInfo.className='cw-workload-baseline-info';baselineInfo.setAttribute('aria-live','polite');
 const preview=node('p');preview.className='cw-workload-baseline-preview';preview.hidden=true;preview.setAttribute('aria-live','polite');
 const report=node('section');report.className='cw-workload-baseline-report';report.hidden=true;
 const reportTitle=node('h4','Comparison of recorded states');
 const when=node('p'),beforeLine=node('p'),afterLine=node('p'),idCounts=node('p'),fieldCounts=node('p'),doneCounts=node('p'),waitingCounts=node('p');
 const ownerDetails=node('details'),ownerSummary=node('summary','Show counts by recorded owner'),ownerRows=node('ul');ownerDetails.append(ownerSummary,ownerRows);
 const changesDetails=node('details'),changesSummary=node('summary','Show changed, new and missing records'),changeRows=node('ol');changesDetails.append(changesSummary,changeRows);
 for(const el of [ownerRows,changeRows])if(el.style)Object.assign(el.style,{overflowWrap:'anywhere',minInlineSize:'0',paddingInlineStart:'1.25rem'});
 report.append(reportTitle,when,beforeLine,afterLine,idCounts,fieldCounts,doneCounts,waitingCounts,ownerDetails,changesDetails);
 box.append(summary,help,privacy,actions,status,baselineInfo,preview,report);root.append(box);
 let disposed=false,current=null,baseline=null,reviewed=null,signature=null,comparedSignature=null;
 const handlers=[];const listen=(el,event,fn)=>{el.addEventListener(event,fn);handlers.push([el,event,fn]);};
 const setText=(el,value)=>{scrub(el);el.textContent=value;};
 function clearPreview(){reviewed=null;setText(preview,'');preview.hidden=true;capture.disabled=true;}
 function clearReport(){
   comparedSignature=null;report.hidden=true;ownerDetails.open=changesDetails.open=false;
   for(const el of [when,beforeLine,afterLine,idCounts,fieldCounts,doneCounts,waitingCounts])setText(el,'');
   for(const el of [ownerRows,changeRows]){scrub(el);el.replaceChildren();}
 }
 function buttons(){
   review.disabled=disposed||!current||!!baseline;capture.disabled=disposed||!current||!!baseline||!reviewed;
   compare.disabled=disposed||!current||!baseline;clear.disabled=disposed||!baseline;
 }
 function baselineLabel(){
   setText(baselineInfo,baseline?'Baseline captured '+stamp(baseline.at)+' · '+counts(totals(baseline.rows)):'No baseline captured in this session.');
 }
 function render(tasks){
   if(disposed)return;
   const next=project(tasks),key=next?JSON.stringify(next):null;
   const recovered=!!next&&!current;
   if(signature!==key){
     const hadPreview=!!reviewed,hadReport=comparedSignature!==null;clearPreview();clearReport();
     if(hadPreview||hadReport)setText(status,'Recorded tasks changed. Review or compare again; baseline unchanged.');
   }
   current=next;signature=key;
   if(!next)setText(status,'Recorded task snapshot unavailable. No comparison is possible.');
   else if(recovered)setText(status,baseline?'Recorded tasks available again. Compare current records with the captured baseline.':'Review current records before capturing a baseline.');
   else if(!baseline&&!reviewed&&!status.textContent)setText(status,'Review current records before capturing a baseline.');
   buttons();
 }
 listen(review,'click',()=>{
   if(disposed||!current||baseline)return;
   clearPreview();reviewed={signature};preview.hidden=false;
   setText(preview,'Review all current session records: '+counts(totals(current))+'. Capture stores these recorded fields only; no notes or evidence URL.');
   setText(status,'Reviewed only. Capture explicitly to start the interval.');buttons();
 });
 listen(capture,'click',()=>{
   if(disposed||!current||baseline||!reviewed||reviewed.signature!==signature)return;
   const time=clock();if(!iso(time)){clearPreview();setText(status,'Device clock unavailable. No baseline captured.');buttons();return;}
   baseline={at:time,rows:current.map(strip)};clearPreview();clearReport();baselineLabel();
   setText(status,'Baseline captured. Keep this workspace session open and compare when ready.');buttons();
 });
 function renderReport(r){
   report.hidden=false;comparedSignature=signature;const c=r.changes;
   setText(when,'Baseline '+stamp(r.baselineAt)+' · Compared '+stamp(r.comparedAt)+' (device clock, not verified provider time).');
   setText(beforeLine,'Baseline: '+counts(r.before));setText(afterLine,'Current: '+counts(r.after));
   setText(idCounts,c.new+' new local IDs · '+c.missing+' no longer present (not counted as completed) · '+c.retained+' retained IDs: '+c.changed+' changed, '+c.unchanged+' unchanged.');
   setText(fieldCounts,'Among retained IDs: '+c.status+' status changes · '+c.owner+' owner-label changes · '+c.dueDate+' due-date changes · '+c.hasEvidenceLink+' evidence-presence changes · '+c.pendingHandoff+' pending-handoff flag changes. These counts can overlap.');
   setText(doneCounts,'Retained IDs newly marked done: '+c.newlyDoneWithLink+' link unverified · '+c.newlyDoneWithoutLink+' no evidence link. New IDs already marked done: '+c.newDoneWithLink+' link unverified · '+c.newDoneWithoutLink+' no evidence link. '+c.reopened+' reopened.');
   setText(waitingCounts,c.stillWaiting+' retained tasks still waiting. Pending handoffs: '+r.before.pending+' baseline → '+r.after.pending+' current (separate from open/waiting; no acceptance inferred).');
   for(const row of r.owners){
     const li=node('li');li.dir='auto';li.append(node('strong',row.owner),
       node('p','Unfinished '+row.before+' → '+row.after+' · waiting '+row.beforeWaiting+' → '+row.afterWaiting+' · pending handoffs '+row.beforePending+' → '+row.afterPending));ownerRows.append(li);
   }
   if(!r.owners.length)ownerRows.append(node('li','No owner labels in either snapshot.'));
   for(const row of r.differences){
     const li=node('li');li.dir='auto';
     li.append(node('strong','Local task #'+row.id.slice(5)+' · '+(row.kind==='missing'?'No longer present':row.kind==='new'?'New ID':'Changed')));
     if(row.title)li.append(node('p',row.title+' (current title)'));
     if(row.kind==='changed'){
       for(const k of row.fields)li.append(node('p',captions[k]+': '+showValue(k,row.before[k])+' → '+showValue(k,row.after[k])));
     }else{
       const record=row.kind==='new'?row.after:row.before;
       for(const k of tracked)li.append(node('p',captions[k]+': '+showValue(k,record[k])));
     }
     changeRows.append(li);
   }
   if(!r.differences.length)changeRows.append(node('li','No differences in the compared recorded fields. Intermediate changes are unknown.'));
 }
 listen(compare,'click',()=>{
   if(disposed||!current||!baseline)return;
   clearReport();const result=compareProjected(baseline,current,clock());
   if(!result.ok){setText(status,result.code==='clock'?'Device clock is earlier than the baseline. No comparison shown.':'Comparison unavailable.');return;}
   renderReport(result);setText(status,'Comparison ready. Recorded states only, not live activity.');
 });
 listen(clear,'click',()=>{if(!disposed&&baseline){baseline=null;clearPreview();clearReport();baselineLabel();setText(status,'Baseline cleared. Review current records to capture a new one.');buttons();}});
 for(const el of [summary,review,capture,compare,clear,ownerSummary,changesSummary])if(el.style)keepMeetingFocusVisible(el,()=>disposed);
 baselineLabel();buttons();
 return {render,dispose(){
   if(disposed)return;disposed=true;current=null;signature=null;baseline=null;clearPreview();clearReport();setText(status,'');setText(baselineInfo,'');
   for(const [el,event,fn] of handlers.splice(0))el.removeEventListener(event,fn);
   buttons();box.open=false;box.remove();
 }};
}
