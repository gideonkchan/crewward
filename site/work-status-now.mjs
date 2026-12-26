import {classifyOccurrence} from './occurrence-status.mjs';

export const reportLifetimeMs = 5 * 60 * 1000;
const result = (state,expiresAt=null)=>({state,expiresAt});

// An operator's exact owner label is not an identity. Only the local report
// explicitly attached to this task and its unchanged owner can show activity.
const monotonicTime=value=>typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=Number.MAX_SAFE_INTEGER;

export function reportedWorkState(task, report, now, monotonicNow) {
  if(task.status==='done') return result('done');
  if(task.status==='blocked') return result('waiting');
  if(task.status!=='open') return result('unknown');
  if(report===undefined) return result('ready');
  if(report?.owner!==task.owner||report?.retired||report?.observation?.kind!=='operator-report')
    return result('unknown');
  const occurrence=classifyOccurrence({workId:task.id,occurrenceId:task.id,now,maxAgeMs:reportLifetimeMs,
    observations:[report.observation]});
  if(occurrence.state!=='running') return result('unknown');
  // A wall-clock correction must never extend a report's elapsed lifetime.
  // Without a trustworthy elapsed clock, fail closed rather than guess activity.
  if(!monotonicTime(monotonicNow)||!monotonicTime(report.monotonicAt)||monotonicNow<report.monotonicAt)
    return result('unknown');
  const elapsedRemaining=reportLifetimeMs-(monotonicNow-report.monotonicAt);
  if(elapsedRemaining<=0)return result('unknown');
  const wallExpiry=occurrence.observedAt+reportLifetimeMs;
  const expiresAt=Math.min(wallExpiry,now+Math.ceil(elapsedRemaining));
  return Number.isSafeInteger(expiresAt)?result('current',expiresAt):result('unknown');
}

const labels={current:'In progress · operator reported, not live verified',
  waiting:'Waiting · operator recorded',ready:'Ready · work not reported in progress',
  unknown:'Activity unknown · operator report no longer current',done:'Done · operator recorded'};
export function workStateLabel(state){return labels[state]??labels.unknown;}

// The five buckets partition all session tasks; handoffs are an independent
// dimension. A pending handoff is never evidence that either owner is working.
export function summarizeWorkStatus(tasks,reports,now,monotonicNow) {
  const counts={current:0,waiting:0,ready:0,unknown:0,done:0,pendingHandoffs:0};
  const states=new Map();
  let nextExpiry=null;
  for(const task of tasks){
    const state=reportedWorkState(task,reports.get(task.id),now,monotonicNow);
    states.set(task.id,state.state);
    counts[state.state]++;
    if(task.status!=='done'&&task.handoff) counts.pendingHandoffs++;
    if(state.expiresAt!==null&&(nextExpiry===null||state.expiresAt<nextExpiry)) nextExpiry=state.expiresAt;
  }
  return {counts,states,nextExpiry};
}

// Scrub retained Text nodes, not just their parent, before replacing private text.
export function replaceStatusText(node,text) {
  if(node.textContent===text)return;
  for(const child of Array.from(node.childNodes??[]))
    if(child.nodeType===3) child.data='';
  node.textContent=text;
}

const briefKeys=['current','waiting','ready','unknown','done'];
// Counts only. No task or owner text can flow into a manual briefing.
export function countsOnlyWorkBrief(counts){
  if(!counts||[...briefKeys,'pendingHandoffs'].some(k=>!Number.isSafeInteger(counts[k])||counts[k]<0||counts[k]>200))return null;
  const total=briefKeys.reduce((sum,key)=>sum+counts[key],0);
  if(total>200||counts.pendingHandoffs>total-counts.done)return null;
  return ['CrewWard — operator-recorded session status (not live verified)',
    `Total: ${total}`,`Unfinished: ${total-counts.done}`,`In progress (operator-reported): ${counts.current}`,
    `Waiting: ${counts.waiting}`,`Ready / not reported in progress: ${counts.ready}`,`Stale / activity unknown: ${counts.unknown}`,`Done: ${counts.done}`,
    `Pending handoffs: ${counts.pendingHandoffs} (overlaps status counts; not activity proof)`].join('\n');
}

export function mountWorkStatusNow(section,doc,{refresh,canUseSession=()=>true}={}){
  const node=(tag,text)=>{const el=doc.createElement(tag);if(text!==undefined)el.textContent=text;return el;};
  const box=node('section');box.setAttribute('aria-labelledby','cw-work-status-now-heading');
  const heading=node('h4','Work status now');heading.id='cw-work-status-now-heading';
  const note=node('p','Session records only, not live verified agent activity. In-progress reports expire after five minutes. Each task is counted once below.');
  const status=node('div');status.setAttribute('role','status');status.setAttribute('aria-live','polite');status.setAttribute('aria-atomic','true');
  const list=node('ul');
  const descriptions={current:'In progress (operator-reported)',waiting:'Waiting',ready:'Ready / not reported in progress',unknown:'Stale / activity unknown',done:'Done'};
  const items=new Map(Object.keys(descriptions).map(key=>[key,node('li')]));
  list.append(...items.values());
  const total=node('p');
  const handoffs=node('p');
  status.append(total,list,handoffs);
  const prepare=node('button','Prepare counts-only status brief');prepare.type='button';
  const review=node('div');review.hidden=true;
  const guide=node('p','Review these aggregate counts before copying manually. Nothing is sent or saved.');
  const label=node('label','Counts-only status brief ');
  const preview=node('textarea');preview.name='status-brief';preview.readOnly=true;preview.autocomplete='off';preview.rows=9;
  label.append(preview);
  const clear=node('button','Clear status brief');clear.type='button';
  review.append(guide,label,clear);
  box.append(heading,note,status,prepare,review);
  section.append(box);
  let disposed=false,latestBrief=null;
  function reset(restore=false){
    const focused=doc.activeElement===preview||doc.activeElement===clear;
    preview.value='';review.hidden=true;clear.disabled=true;
    if(restore&&focused&&!disposed&&!section.hidden&&!prepare.disabled)prepare.focus();
  }
  function onPrepare(){
    if(disposed||section.hidden||prepare.disabled)return;
    if(!canUseSession()){reset(false);return;}
    // Reclassify immediately; a suspended timer must not leak stale counts.
    refresh?.();
    if(disposed||section.hidden||latestBrief===null||!canUseSession()){reset(false);return;}
    preview.value=latestBrief;review.hidden=false;clear.disabled=false;preview.focus();
    // Focus can scroll a textarea to its last line. Start every manual review at the totals.
    preview.setSelectionRange?.(0,0);preview.scrollTop=0;
  }
  function onClear(){if(!disposed&&!section.hidden&&!review.hidden)reset(true);}
  prepare.addEventListener('click',onPrepare);clear.addEventListener('click',onClear);
  prepare.disabled=true;clear.disabled=true;
  return {
    render(counts){
      if(disposed)return;
      const next=countsOnlyWorkBrief(counts);
      prepare.disabled=next===null;
      if(next!==latestBrief)reset(true);
      latestBrief=next;
      if(next===null){
        replaceStatusText(total,'Work status unavailable.');
        for(const item of items.values())replaceStatusText(item,'');
        replaceStatusText(handoffs,'');return;
      }
      const n=Object.keys(descriptions).reduce((sum,key)=>sum+counts[key],0);
      replaceStatusText(total,'Total session tasks: '+n);
      for(const [key,item] of items) replaceStatusText(item,descriptions[key]+': '+counts[key]);
      replaceStatusText(handoffs,'Pending handoffs: '+counts.pendingHandoffs+' (separate from status counts; not evidence of activity).');
    },
    hide(){if(!disposed)reset(false);},
    dispose(){
      if(disposed)return;disposed=true;reset(false);latestBrief=null;prepare.disabled=true;
      prepare.removeEventListener('click',onPrepare);clear.removeEventListener('click',onClear);
      for(const item of [total,handoffs,...items.values()])replaceStatusText(item,'');
    },
  };
}
