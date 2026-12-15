export const ownRepo = 'midasappai/midas';
export const branch = 'build/phase-0-1a';
export const lanes = Object.freeze({
  403287746: Object.freeze({label:'Nightly CI', event:'schedule', owner:'CI suite owner (Infra if unclear)', proof:['Nightly guard','Browser tests (cancellation-lifecycle)']}),
  434414475: Object.freeze({label:'Post-merge CI', event:null, owner:'Integrator / Infra', proof:['Unit (isolated)','Integration','Security','Browser tests (cancellation-lifecycle)']})
});
const sha = s => typeof s==='string' && /^[a-f0-9]{40}$/.test(s);
const id = n => Number.isSafeInteger(n) && n>0;
const goodTime = s => typeof s==='string' && /^\d{4}-\d\d-\d\dT/.test(s) && Number.isFinite(Date.parse(s));
const acceptedEvents=new Set(['push','schedule','workflow_dispatch']);
export function classify(run, response, base) {
  const lane=lanes[run?.workflow_id];
  if (!lane || !id(run.id) || !id(run.run_attempt) || run.repository?.full_name!==ownRepo ||
      run.head_branch!==branch || !acceptedEvents.has(run.event) ||
      (lane.event && run.event!==lane.event) || !sha(run.head_sha) || !goodTime(run.created_at)) return null;
  const jobs=response?.jobs;
  const accepted=Array.isArray(jobs) && Number.isSafeInteger(response.total_count) && response.total_count===jobs.length &&
    jobs.length>0 && new Set(jobs.map(j=>j.id)).size===jobs.length && jobs.every(j=>id(j.id) && j.run_id===run.id &&
      j.run_attempt===run.run_attempt && j.head_sha===run.head_sha && typeof j.name==='string');
  const named = accepted ? lane.proof.map(name=>jobs.filter(j=>j.name===name)) : [];
  const allProof = accepted && named.every(j=>j.length===1 && j[0].status==='completed' && j[0].conclusion==='success');
  let state='Unknown', note='The exact attempt’s job evidence is unavailable or incomplete.';
  let failures=[];
  if (accepted && run.status==='completed') {
    failures=jobs.filter(j=>j.status==='completed'&&['failure','timed_out','action_required'].includes(j.conclusion));
    if (run.conclusion==='success' && allProof) {
      state='Checks verified';
      note='This exact attempt succeeded and the named proof jobs passed. This is not release approval.';
    } else if (run.conclusion==='success' || ['skipped','neutral'].includes(run.conclusion)) {
      state='Finished without proof';note='GitHub finished the workflow, but at least one required proof job did not pass.';
    } else if (failures.some(j=>j.name.startsWith('Decide')) && jobs.filter(j=>!j.name.startsWith('Decide')).every(j=>j.conclusion==='skipped')) {
      state='Stopped before tests';note='The Decide step failed and the test jobs were skipped.';
    } else if (failures.length) {
      state='Checks failed';note='At least one job failed on this exact attempt.';
    } else if (run.conclusion==='cancelled') {
      state='Cancelled';note='This run was cancelled; no completion proof.';
    }
  } else if (['queued','in_progress','requested','waiting','pending'].includes(run.status)) {
    state=run.status==='in_progress'?'Running':'Waiting';note='GitHub is observing this run. No terminal proof yet.';
  }
  const url='https://github.com/'+ownRepo+'/actions/runs/'+run.id;
  return {lane:lane.label, owner:lane.owner, runId:run.id, attempt:run.run_attempt, at:run.created_at, revision:run.head_sha, current:sha(base)&&base===run.head_sha,state,note,url,
    failures:failures.map(j=>({name:j.name,url:url+'/job/'+j.id})),
    missing:accepted?lane.proof.filter((_, i)=>named[i].length!==1 || named[i][0].status!=='completed' || named[i][0].conclusion!=='success'):null};
}
export function snapshot(runs, jobsets, base, observedAt, gaps=[]) {
  if (!goodTime(observedAt)) throw Error('Missing observation time');
  const current=sha(base)?base:null;
  const rows=runs.map(run=>classify(run,jobsets[run.id+':'+run.run_attempt],current)).filter(Boolean);
  rows.sort((a,b)=>b.at.localeCompare(a.at)||b.runId-a.runId);
  return {observedAt,base:current,rows,gaps};
}
