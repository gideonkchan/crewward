import {sha,utc} from './policy.ts';
import type {Replay} from './policy.ts';
const str=(s:unknown)=>typeof s==='string'&&s.trim().length>0&&s.length<=240;
function req(x:unknown,m:string):asserts x{if(!x)throw Error(m);}
export function parse(x:any):Replay{
 req(x&&utc(x.asOf),'Expected a UTC as-of timestamp');
 req(Array.isArray(x.jobs)&&x.jobs.length===2,'Enroll exactly two workflows');
 const ids=new Set(), repos=new Set(), slots=new Set(), events=new Map();
 for(const j of x.jobs){
  req(j&&[j.id,j.repo,j.owner,j.runIssuer,j.decisionIssuer,j.idleIssuer].every(str)&&!ids.has(j.id),'Missing or duplicate workflow identity or ownership');
  req(['run','output-only'].includes(j.mode),'Unknown workflow mode');
  req(Array.isArray(j.rules)&&j.rules.length>0&&j.rules.length<=20&&j.rules.every((r:any)=>r&&['check','artifact','pr'].includes(r.kind)&&str(r.issuer)&&str(r.name)&&(!r.state||['success','ready','merged'].includes(r.state))), 'Expected exact evidence rules');
  ids.add(j.id);repos.add(j.repo);
 }
 req(repos.size===1,'Replay supports exactly one repository');
 req(Array.isArray(x.slots)&&x.slots.length<=1000,'Invalid slot list');
 for(const s of x.slots){
  req(s&&ids.has(s.workflow)&&utc(s.at)&&str(s.sha)&&sha(s.sha)&&str(s.revision)&&str(s.environment),'Invalid slot identity');
  const key=JSON.stringify([s.workflow,Date.parse(s.at)]);req(!slots.has(key),'Duplicate scheduled occurrence');slots.add(key);
 }
 req(x.feeds&&typeof x.feeds==='object'&&!Array.isArray(x.feeds),'Invalid feed map');
 for(const f of Object.values(x.feeds) as any[])req(f&&utc(f.readAt)&&['complete','partial','revoked'].includes(f.coverage),'Invalid feed coverage');
 req(Array.isArray(x.events)&&x.events.length<=10000,'Invalid receipt list');
 for(const e of x.events){
  req(e&&[e.id,e.issuer,e.environment].every(str)&&ids.has(e.workflow)&&repos.has(e.repo)&&utc(e.slot)&&utc(e.at)&&utc(e.observed)&&Date.parse(e.at)<=Date.parse(e.observed)&&str(e.sha)&&sha(e.sha),'Invalid receipt identity');
  req(['run','check','artifact','pr','idle','decision','decision-resolved'].includes(e.kind),'Unknown receipt kind');
  req(!e.expires||utc(e.expires),'Invalid expiry');
  if(e.kind==='run')req(str(e.run)&&Number.isInteger(e.attempt)&&e.attempt>0&&['running','success','failed','cancelled','skipped'].includes(e.state),'Invalid run receipt');
  if(['check','artifact','pr'].includes(e.kind))req(str(e.name),'Missing evidence name');
  req(str(e.revision),'Missing policy revision');
  if(['check','artifact','pr'].includes(e.kind) && (e.run!==undefined||e.attempt!==undefined))
   req(str(e.run)&&Number.isSafeInteger(e.attempt)&&e.attempt>0,'Incomplete evidence provenance');
  if(e.kind==='decision')req(str(e.owner)&&str(e.subject)&&utc(e.expires),'Missing decision receipt information');
  const signature=JSON.stringify(Object.keys(e).sort().map(k=>[k,e[k]]));req(!events.has(e.id)||events.get(e.id).signature===signature,'Conflicting copies of a receipt ID');events.set(e.id,{signature,event:e});
 }
 if(x.away)req(utc(x.away.from)&&utc(x.away.to)&&Date.parse(x.away.from)<Date.parse(x.away.to)&&str(x.away.delegate),'Invalid away window');
 const time=(s:string)=>new Date(s).toISOString();
 return {...x,asOf:time(x.asOf),slots:x.slots.map((s:any)=>({...s,at:time(s.at)})),events:[...events.values()].map(({event:e})=>({...e,slot:time(e.slot),at:time(e.at),observed:time(e.observed)}))};
}
