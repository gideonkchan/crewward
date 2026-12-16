export type Feed={readAt:string;coverage:'complete'|'partial'|'revoked'};
export type Receipt={id:string;kind:'run'|'check'|'artifact'|'pr'|'idle'|'decision'|'decision-resolved'; issuer:string;repo:string;workflow:string;slot:string;at:string;observed:string;sha:string;environment:string;run?:string;attempt?:number;state?:string;name?:string;expires?:string;subject?:string;owner?:string;revision:string};
export type Rule={kind:'check'|'artifact'|'pr';issuer:string;name:string;state?:string};
export type Job={id:string;repo:string;owner:string;runIssuer:string;decisionIssuer:string;idleIssuer:string;rules:Rule[];mode:'run'|'output-only'};
export type Slot={workflow:string;at:string;sha:string;revision:string;environment:string};
export type Replay={asOf:string;jobs:Job[];slots:Slot[];events:Receipt[];feeds:Record<string,Feed>;away?:{from:string;to:string;delegate:string}};
export type Verdict={execution:string;delivery:string;coverage:string;reason:string;proof:string[];decision:{id:string;owner:string;due:string}|null;next:string;attempt?:number;alert:boolean};
const ms=Date.parse, min=60000;
export const sha=(s:string)=>/^[0-9a-f]{40}$/.test(s);
export const utc=(s:string)=>typeof s==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(s)&&Number.isFinite(ms(s))&&new Date(ms(s)).toISOString().replace('.000Z','Z')===s.replace('.000Z','Z');
export function evaluate(input:Replay,j:Job,slot:Slot):Verdict {
 const now=ms(input.asOf), start=ms(slot.at);
 const v:Verdict={execution:'Unobserved',delivery:'Unverified',coverage:'Complete',reason:'UNKNOWN_SOURCE',proof:[],decision:null,next:j.owner,alert:false};
 if(input.away&&now>=ms(input.away.from)&&now<ms(input.away.to)) v.next=input.away.delegate;
 const healthy=(id:string)=>{const f=Object.hasOwn(input.feeds,id)?input.feeds[id]:null;return f?.coverage==='complete'&&ms(f.readAt)<=now&&now-ms(f.readAt)<15*min;};
 const same=input.events.filter(e=>e.repo===j.repo&&e.workflow===j.id&&e.slot===slot.at&&e.sha===slot.sha&&e.environment===slot.environment&&e.revision===slot.revision&&ms(e.observed)<=now&&ms(e.at)<=now);
 const valid=(e:Receipt)=>!e.expires||ms(e.expires)>now;
 const decisions=same.filter(e=>e.kind==='decision'&&e.issuer===j.decisionIssuer&&healthy(e.issuer)&&e.revision===slot.revision&&e.subject&&e.owner&&e.expires&&valid(e)&&!same.some(d=>d.kind==='decision-resolved'&&d.issuer===e.issuer&&d.subject===e.subject&&d.revision===e.revision&&ms(d.at)>=ms(e.at)));
 if(decisions.length===1) v.decision={id:decisions[0].subject!,owner:decisions[0].owner!,due:decisions[0].expires!};
 if(now<start){v.execution='Scheduled';v.reason='FUTURE_SLOT';v.decision=null;return v;}
 const evidenceHealthy=j.rules.every(r=>healthy(r.issuer));
 const runHealthy=j.mode==='output-only'||healthy(j.runIssuer);
 const idle=same.find(e=>e.kind==='idle'&&e.issuer===j.idleIssuer&&e.revision===slot.revision&&healthy(e.issuer)&&valid(e)&&ms(e.at)>=start);
 const runs=j.mode==='run'?same.filter(e=>e.kind==='run'&&e.issuer===j.runIssuer&&e.run&&e.attempt&&valid(e)&&ms(e.at)>=start):[];
 if(new Set(runs.map(e=>e.run)).size>1||(idle&&runs.length)){v.coverage='Ambiguous';v.reason='UNKNOWN_AMBIGUOUS_ATTEMPT';return v;}
 if(idle){v.execution='No eligible work';v.reason='TRUSTED_IDLE';v.proof=[idle.id];return v;}
 const attempt=Math.max(0,...runs.map(e=>e.attempt!)), selected=runs.filter(e=>e.attempt===attempt), termini=selected.filter(e=>e.state!=='running');
 if(new Set(termini.map(e=>e.state)).size>1||selected.some(e=>e.state==='running'&&termini.some(t=>ms(e.at)>ms(t.at)))){v.coverage='Ambiguous';v.reason='UNKNOWN_CONFLICTING_RECEIPTS';return v;}
 const newest=(a:Receipt,b:Receipt)=>ms(b.at)-ms(a.at)||a.id.localeCompare(b.id);
 const last=(termini.length?termini:selected).sort(newest)[0];
 if(last){v.attempt=attempt;v.proof=[last.id];}
 // Fail closed on contradictory receipts at the same source timestamp.
 const provenance=(e:Receipt)=>e.run!==undefined&&e.attempt!==undefined?JSON.stringify([e.run,e.attempt]):null;
 const matching=j.rules.map(r=>{
  const candidates=same.filter(e=>e.kind===r.kind&&e.issuer===r.issuer&&e.name===r.name&&healthy(e.issuer)&&ms(e.at)>=start&&(!last||e.run===last.run&&e.attempt===attempt)).sort(newest);
  const first=candidates[0];if(!first||!valid(first)||candidates.some(e=>ms(e.at)===ms(first.at)&&(e.state!==first.state||provenance(e)!==provenance(first))))return undefined;
  return r.kind==='artifact'||first.state===(r.state??'success')?first:undefined;
 });
 const exact=matching.every(Boolean);
 if(j.mode==='output-only'){
  const accepted=matching.filter((e):e is Receipt=>!!e);
  const sources=new Set(accepted.map(provenance));
  // A single standalone output (for example one PR) can prove itself, but
  // independent standalone receipts cannot together prove one result.
  const coherent=accepted.length<=1||(sources.size===1&&!sources.has(null));
  if(!coherent){v.execution='Run unobservable';v.coverage='Ambiguous';v.reason='UNKNOWN_AMBIGUOUS_OUTPUT';return v;}
  v.execution='Run unobservable';v.coverage=evidenceHealthy?'Output only':'Degraded';v.delivery=exact?'Output verified; run unobservable':'Unverified';
  v.reason=exact?'EXACT_OUTPUT_ONLY':'UNKNOWN_SOURCE_OR_OUTPUT';if(exact)v.proof=matching.map(e=>e!.id);return v;
 }
 if(!runHealthy||!evidenceHealthy)v.coverage='Degraded';
 if(!runHealthy)return v;
 if(!last){if(now<start+15*min){v.execution='Scheduled';v.reason='START_GRACE';}else{v.execution='Missed';v.reason='MISSED_ON_HEALTHY_FEED';v.alert=true;}return v;}
 if(last.state==='failed'||last.state==='cancelled'){v.execution=last.state==='failed'?'Failed':'Cancelled';v.reason='TERMINAL_FAILURE';v.alert=true;return v;}
 if(last.state==='running'){v.alert=now-Math.min(...selected.map(e=>ms(e.at)))>=60*min;v.execution=v.alert?'Stalled':'Running';v.reason=v.alert?'RUNTIME_EXCEEDED':'TRUSTED_START';return v;}
 v.execution='Finished';
 if(last.state!=='success'){v.reason='NO_SUCCESS_RECEIPT';return v;}
 if(exact){v.delivery='Done with proof';v.reason='EXACT_PROOF';v.proof.push(...matching.map(e=>e!.id));}
 else if(!evidenceHealthy)v.reason='UNKNOWN_SOURCE';
 else if(now<ms(last.at)+10*min)v.reason='OUTPUT_GRACE';
 else{v.delivery='Finished without proof';v.reason='MISSING_EXACT_PROOF';v.alert=true;}
 return v;
}
