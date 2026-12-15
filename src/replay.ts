import {readFileSync,writeFileSync,mkdirSync,statSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {evaluate} from './policy.ts';
import type {Replay} from './policy.ts';
import {parse} from './validate.ts';
const esc=(s:unknown)=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export function report(data:Replay){
 const rows=data.slots.map(slot=>({slot,...evaluate(data,data.jobs.find(j=>j.id===slot.workflow)!,slot)})).sort((a,b)=>Number(b.alert)-Number(a.alert)||b.slot.at.localeCompare(a.slot.at)||a.slot.workflow.localeCompare(b.slot.workflow));
 return {fixtureMode:true,ruleVersion:1,asOf:data.asOf,rows};
}
export function render(r:ReturnType<typeof report>){
 const cards=r.rows.map(x=>`<article><div class="slot"><h2>${esc(x.slot.workflow)}</h2><time>${esc(x.slot.at)}</time></div>
 <dl><dt>Execution</dt><dd>${esc(x.execution)}</dd><dt>Delivery</dt><dd>${esc(x.delivery)}</dd><dt>Visibility</dt><dd>${esc(x.coverage)}</dd><dt>Next operator</dt><dd>${esc(x.next)}</dd></dl>
 ${x.decision?`<p class="decision"><strong>Owner decision:</strong> ${esc(x.decision.id)} · ${esc(x.decision.owner)} · due ${esc(x.decision.due)}</p>`:''}
 <details><summary>Evidence and exact revision</summary><p>${esc(x.reason)} · ${x.attempt?'Attempt '+x.attempt:'No attempt'} · ${esc(x.slot.environment)}</p><p><code>${esc(x.slot.sha)}</code></p><p>${x.proof.map(esc).join(', ')||'No accepted receipts'}</p></details></article>`).join('');
 return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
 <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>AI Company Operations | Replay</title>
 <style>
 :root{color-scheme:light;font:16px/1.55 system-ui,sans-serif;color:#20262c;background:#f2f3ef}*{box-sizing:border-box}body{max-width:1000px;margin:auto;padding:24px}header{padding:22px 0 12px}h1{font-size:clamp(2rem,6vw,3.5rem);line-height:1;margin:.4em 0}h2{margin:0;font-size:1.15rem}.eyebrow{color:#24594c;font-weight:700}.cards{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}article{border:1px solid #cdd5ce;background:#fff;border-radius:12px;padding:16px;overflow-wrap:anywhere}.slot{border-bottom:1px solid #e0e4e0;padding-bottom:8px}time{font-size:.85rem;color:#4b555a}dt{color:#404b50}dd{margin:0;font-weight:650}dl{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.5fr);gap:4px 9px}summary{cursor:pointer;color:#24594c;font-weight:700}summary:focus-visible{outline:3px solid #296b57;outline-offset:3px}.decision{background:#fff3d7;padding:8px}code{overflow-wrap:anywhere}footer{margin-top:24px;color:#4b555a}@media(max-width:650px){body{padding:16px}.cards{grid-template-columns:1fr}}
 </style><header><div class="eyebrow">Offline replay · Synthetic data</div><h1>AI Company Operations</h1><p>What ran, what was delivered, and who acts next.</p><p>As of <time>${esc(r.asOf)}</time> · ${r.rows.filter(x=>x.alert).length} operational exceptions · ${r.rows.filter(x=>x.decision).length} owner decisions</p></header>
 <main class="cards" aria-label="Workflow occurrences">${cards||'<p>No configured slots in the replay.</p>'}</main><footer>Evidence policy v${r.ruleVersion}. No live connections or dispatch.</footer></html>`;
}
export function run(input:string,dir:string){
 const f=statSync(input);if(!f.isFile()||f.size>5_000_000)throw Error('Provide a replay JSON file no larger than 5 MB');
 const data=parse(JSON.parse(readFileSync(input,'utf8'))),r=report(data);
 mkdirSync(dir,{recursive:true});writeFileSync(join(dir,'board.html'),render(r));writeFileSync(join(dir,'evidence.json'),JSON.stringify(r,null,2)+'\n');
 const labels=JSON.parse(readFileSync(new URL('../fixtures/labels.json',import.meta.url),'utf8'));
 if(resolve(input)===resolve('fixtures/demo.json')){
 const cases=r.rows.map(x=>{const e=labels.find((y:any)=>y.workflow===x.slot.workflow&&Date.parse(y.at)===Date.parse(x.slot.at));return {workflow:x.slot.workflow,slot:x.slot.at,match:!!e&&e.reason===x.reason,expected:e?.reason??null,observed:x.reason};});
 writeFileSync(join(dir,'score.json'),JSON.stringify({synthetic:true,labeledCount:labels.length,correct:cases.filter(c=>c.match).length,falseDone:r.rows.filter((x,i)=>x.delivery==='Done with proof'&&cases[i].expected!=='EXACT_PROOF').length,cases},null,2)+'\n');
 }
 return r;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{const r=run(process.argv[2]??'fixtures/demo.json',resolve(process.argv[3]??'out'));console.log(`Replayed ${r.rows.length} occurrence(s). No network calls.`);}catch(e){console.error(e instanceof Error?e.message:String(e));process.exitCode=1;}
}
