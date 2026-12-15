import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {ownRepo,branch,lanes,snapshot} from './evidence.mjs';
import {render} from './board.mjs';

export async function collect(get, now=()=>new Date(), limit=8) {
  const all=[],jobs={},gaps=[];
  const readHead=async()=>{
    try {
      const ref=await get('/git/ref/heads/'+branch);
      const sha=ref?.object?.sha;
      return typeof sha==='string' && /^[a-f0-9]{40}$/.test(sha) ? sha : null;
    } catch { return null; }
  };
  const before=await readHead();
  for(const [wf,lane] of Object.entries(lanes)) {
    try {
      const query=new URLSearchParams({branch,per_page:String(limit)});
      if(lane.event)query.set('event',lane.event);
      const r=await get('/actions/workflows/'+wf+'/runs?'+query);
      if(!Array.isArray(r?.workflow_runs))throw Error('No workflow list');
      const seen=new Set();
      for(const run of r.workflow_runs.slice(0,limit)) {
        if(run.workflow_id!==Number(wf) || !Number.isSafeInteger(run.id) || run.id<=0 ||
          !Number.isSafeInteger(run.run_attempt) || run.run_attempt<=0 || seen.has(run.id)) continue;
        seen.add(run.id); all.push(run);
        try {
          jobs[run.id+':'+run.run_attempt]=await get('/actions/runs/'+run.id+'/attempts/'+run.run_attempt+'/jobs?per_page=100');
        } catch { gaps.push(lane.label+': Exact job evidence unavailable for run '+run.id+'.'); }
      }
      if(!seen.size) gaps.push(lane.label+': No matching run found.');
    } catch { gaps.push(lane.label+': Run list unavailable.'); }
  }
  const after=await readHead();
  if(!before||!after) gaps.push('The integration branch head could not be verified at both ends of collection.');
  else if(before!==after) gaps.push('The integration branch moved while collecting evidence. Refresh before using current-head results.');
  return snapshot(all,jobs,before===after?after:null,now().toISOString(),gaps);
}
async function main() {
  const token=process.env.CREWWARD_GITHUB_TOKEN;
  if(!token)throw Error('Set CREWWARD_GITHUB_TOKEN locally using a short-lived credential with Actions: Read on midasappai/midas.');
  const get=async path=>{
    const r=await fetch('https://api.github.com/repos/'+ownRepo+path,{
      redirect:'error',signal:AbortSignal.timeout(15000),
      headers:{authorization:'Bearer '+token,accept:'application/vnd.github+json','x-github-api-version':'2022-11-28','user-agent':'CrewWard-readonly-pilot'}
    });
    if(!r.ok)throw Error('GitHub read returned HTTP '+r.status);
    return r.json();
  };
  const view=await collect(get);
  const output=join('pilot-private','CrewWard-Midas.html');
  mkdirSync('pilot-private',{recursive:true,mode:0o700});
  writeFileSync(output,render(view),{mode:0o600});
  console.log('Wrote '+output+' (private; never import or publish it).');
}
if(process.argv[1] && new URL(import.meta.url).pathname===process.argv[1]) {
  try {await main();} catch(e){console.error(e instanceof Error?e.message:'Pilot refresh failed');process.exitCode=1;}
}
