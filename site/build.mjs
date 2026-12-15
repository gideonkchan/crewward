import {readFileSync, mkdirSync, writeFileSync, copyFileSync} from 'node:fs';

const fixture = new URL('../fixtures/preview-snapshot.json', import.meta.url);
const dist = new URL('../dist/', import.meta.url);
const escape = value => String(value).replace(/[&<>"']/g, c =>
  ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[c]);
const time = value => new Intl.DateTimeFormat('en-GB', {
  day:'numeric', month:'short', hour:'2-digit', minute:'2-digit', timeZone:'UTC'
}).format(new Date(value)) + ' UTC';
const reasons = {
  TERMINAL_FAILURE: 'The source recorded a failed run.',
  RUNTIME_EXCEEDED: 'A verified running job exceeded its expected runtime.',
  MISSING_EXACT_PROOF: 'The run finished, but no required receipt matched this revision.',
  UNKNOWN_SOURCE_OR_OUTPUT: 'Neither the run nor its output could be verified.',
  EXACT_OUTPUT_ONLY: 'The output is verified. The run itself is not visible.',
  TRUSTED_IDLE: 'The source verified there was no eligible work.',
  EXACT_PROOF: 'The required receipt matched the exact revision and attempt.'
};
export function render(data) {
  if (data.fixtureMode !== true || !Array.isArray(data.rows) || !data.rows.length) {
    throw new Error('CrewWard preview accepts a synthetic replay snapshot only');
  }
  const rows = data.rows;
  const decisions = rows.filter(row => row.decision);
  const complete = rows.filter(row => row.delivery === 'Done with proof');
  const attention = rows.filter(row => row.alert || row.coverage !== 'Complete');
  const card = x => `<article class="run">
    <div class="run-top"><h3>${escape(x.slot.workflow)}</h3><time datetime="${escape(x.slot.at)}">${escape(time(x.slot.at))}</time></div>
    <p class="state ${x.delivery === 'Done with proof' ? 'success' : x.alert ? 'warning' : ''}">${escape(x.delivery === 'Unverified' ? (x.execution === 'Run unobservable' ? 'Unknown' : x.execution) : x.delivery)}</p>
    <p>${escape(reasons[x.reason] ?? 'No explanation is recorded.')}</p>
    <dl><dt>Next operator</dt><dd>${escape(x.next)}</dd><dt>Source visibility</dt><dd>${escape(x.coverage)}</dd></dl>
    <details><summary>View evidence</summary><dl><dt>Execution</dt><dd>${escape(x.execution)}</dd><dt>Expected revision</dt><dd><code>${escape(x.slot.sha)}</code></dd><dt>Attempt</dt><dd>${escape(x.attempt ?? 'Not observed')}</dd><dt>Receipts</dt><dd>${x.proof.length ? x.proof.map(escape).join(', ') : 'None accepted'}</dd></dl></details>
  </article>`;
  const section = (id, label, content) => `<section id="${id}" aria-labelledby="${id}-title"><h2 id="${id}-title">${label}</h2><div class="grid">${content || '<p>Nothing to show in this snapshot.</p>'}</div></section>`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="description" content="CrewWard sample dashboard. No live connections or account data.">
<title>CrewWard | Dashboard preview</title><link rel="stylesheet" href="./styles.css"></head>
<body><a class="skip" href="#overview">Skip to dashboard</a>
<header class="bar"><div class="wrap bar-inner"><a class="brand" href="./" aria-label="CrewWard home"><span class="mark" aria-hidden="true">CW</span><span>CrewWard</span></a><span class="tag">Sample data only</span></div></header>
<main class="wrap" id="overview">
  <div class="hero"><p class="kicker">MIDAS LAB · PRODUCT PREVIEW</p><h1>Mission control for your agent team.</h1><p class="intro">See what got done, what’s blocked, and who’s up next.</p>
  <p class="note">This preview replays fictional workflows. No sign-in, live connections, or real team data.</p></div>
  <nav class="metrics" aria-label="Dashboard sections">
    <a href="#attention"><strong>${attention.length}</strong><span>Needs attention or visibility</span></a>
    <a href="#decisions"><strong>${decisions.length}</strong><span>Founder decisions</span></a>
    <a href="#proof"><strong>${complete.length}</strong><span>Done with proof</span></a>
  </nav>
  <p class="snapshot">Sample workspace · Snapshot: <time datetime="${escape(data.asOf)}">${escape(time(data.asOf))}</time></p>
  ${section('decisions', 'Founder decisions', decisions.map(x => `<article class="run decision"><h3>${escape(x.decision.id)}</h3><p>Decision owner: <strong>${escape(x.decision.owner)}</strong> · Due ${escape(time(x.decision.due))}</p><p>Delivery follow-up stays with <strong>${escape(x.next)}</strong>. A decision is not proof of delivery.</p></article>`).join(''))}
  ${section('attention', 'Needs attention or visibility', attention.map(card).join(''))}
  ${section('proof', 'Done with proof', complete.map(card).join(''))}
  ${section('other', 'Other runs', rows.filter(x => !attention.includes(x) && !complete.includes(x)).map(card).join(''))}
</main><footer class="wrap">CrewWard by Midas Lab · Evidence policy v${escape(data.ruleVersion)} · Read-only preview</footer></body></html>`;
}
const data = JSON.parse(readFileSync(fixture,'utf8'));
mkdirSync(dist,{recursive:true});
writeFileSync(new URL('index.html',dist),render(data));
copyFileSync(new URL('./styles.css',import.meta.url),new URL('styles.css',dist));
