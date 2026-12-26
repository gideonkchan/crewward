import {readFileSync} from 'node:fs';
import {adminContent} from './admin.mjs';
import {meetingPanel} from './meetings.mjs';

const fixture = new URL('../fixtures/preview-snapshot.json', import.meta.url);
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
export function render(data, normalOwners = new Map()) {
  if (data.fixtureMode !== true || !Array.isArray(data.rows) || !data.rows.length) {
    throw new Error('CrewWard preview accepts a synthetic replay snapshot only');
  }
  const rows = data.rows;
  const decisions = rows.filter(row => row.decision);
  const complete = rows.filter(row => row.delivery === 'Done with proof');
  const attention = rows.filter(row => row.alert || row.coverage !== 'Complete');
  const states = ['Needs attention', 'Visibility gap', 'Done with proof', 'Other'];
  const classify = x => x.coverage !== 'Complete' ? 'Visibility gap'
    : x.alert ? 'Needs attention' : x.delivery === 'Done with proof' ? 'Done with proof' : 'Other';
  const status = x => x.delivery === 'Unverified'
    ? (x.execution === 'Run unobservable' ? 'Unknown' : x.execution) : x.delivery;
  const options = values => values.map(x => `<option>${escape(x)}</option>`).join('');
  const rowAttrs = x => `data-row data-workflow="${escape(x.slot.workflow)}" data-owner="${escape(normalOwners.get(x.slot.workflow) ?? x.next)}" data-away-owner="${escape(x.next)}" data-status="${escape(classify(x))}"`;
  const card = x => `<article class="run" ${rowAttrs(x)}>
    <div class="run-top"><h3>${escape(x.slot.workflow)}</h3><time datetime="${escape(x.slot.at)}">${escape(time(x.slot.at))}</time></div>
    <p class="state ${x.delivery === 'Done with proof' ? 'success' : x.alert ? 'warning' : ''}">${escape(status(x))}</p>
    <p>${escape(reasons[x.reason] ?? 'No explanation is recorded.')}</p>
    <dl><dt>Next operator</dt><dd data-route>${escape(normalOwners.get(x.slot.workflow) ?? x.next)}</dd><dt>Source visibility</dt><dd>${escape(x.coverage)}</dd></dl>
    <details><summary>View evidence</summary><dl><dt>Execution</dt><dd>${escape(x.execution)}</dd><dt>Expected revision</dt><dd><code>${escape(x.slot.sha)}</code></dd><dt>Environment</dt><dd>${escape(x.slot.environment)}</dd><dt>Rule input</dt><dd>${escape(x.slot.revision)}</dd><dt>Attempt</dt><dd>${escape(x.attempt ?? 'Not observed')}</dd><dt>Receipts</dt><dd>${x.proof.length ? x.proof.map(escape).join(', ') : 'None accepted'}</dd></dl></details>
  </article>`;
  const section = (id, label, content) => `<section id="${id}" aria-labelledby="${id}-title"><h2 id="${id}-title">${label}</h2><div class="grid">${content || '<p>Nothing to show in this snapshot.</p>'}</div></section>`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="description" content="CrewWard sample dashboard. No live connections or account data.">
<title>CrewWard | Dashboard preview</title><link rel="stylesheet" href="./styles.css"></head>
<body><a class="skip" href="#overview">Skip to dashboard</a>
<header class="bar"><div class="wrap bar-inner"><a class="brand" href="./" aria-label="CrewWard home"><span class="mark" aria-hidden="true">CW</span><span>CrewWard</span></a><div class="bar-tools"><a href="#meetings">Meetings</a><a href="./admin">Sign in</a><span class="tag">Sample data only</span></div></div></header>
<main class="wrap" id="overview">
  <div class="hero"><p class="kicker">MIDAS LAB · PRODUCT PREVIEW</p><h1>Mission control for your agent team.</h1><p class="intro">See what got done, what’s blocked, and who’s up next.</p>
  <p class="note">This preview replays fictional workflows. No live connections or real team data are shown in the preview.</p></div>
  <section id="private-pilot" class="controls" aria-labelledby="private-pilot-title">
    <h2 id="private-pilot-title">Try the private workspace</h2>
    <p>The sample below stays public. Only people with this site’s Midas administrator password can sign in to the separate pilot.</p>
    <p class="view-nav"><a href="./admin">Open the private pilot</a></p>
    <details>
      <summary>Try your first workflow</summary>
      <ol>
        <li>Under Get started, choose <strong>Start from scratch</strong> for a new task or <strong>Bring your team</strong> to enter a task you already track. Neither option imports or connects agents.</li>
        <li>Propose a handoff and record the recipient’s decision. CrewWard doesn’t notify them.</li>
        <li>If Ask Codex Manager is available after owner confirmation, send a harmless test question and check that its reply matches.</li>
      </ol>
      <p>Task and meeting records last only in this signed-in tab. Don’t put passwords, keys, or sensitive client details into tasks or messages.</p>
    </details>
  </section>
  <nav aria-label="CrewWard views" class="view-nav"><a href="#desk">Operations desk</a><a href="#meetings">Agents’ Meeting</a></nav>
  <nav class="metrics" aria-label="Dashboard sections">
    <a href="#attention"><strong>${attention.length}</strong><span>Needs attention or visibility</span></a>
    <a href="#decisions"><strong>${decisions.length}</strong><span>Founder decisions</span></a>
    <a href="#proof"><strong>${complete.length}</strong><span>Done with proof</span></a>
  </nav>
  <div class="controls" id="desk" tabindex="-1" data-controls hidden>
    <div class="controls-head"><h2>Operations desk</h2><button type="button" id="prepare-handoff" aria-controls="handoff-panel" aria-expanded="false">Prepare handoff</button></div>
    <p id="control-note">Filter this snapshot. The handoff contains only the visible decisions and follow-ups.</p>
    <div class="control-grid">
      <label>Workflow<select id="filter-workflow"><option value="">All workflows</option>${options([...new Set(rows.map(x => x.slot.workflow))])}</select></label>
      <label>Next operator<select id="filter-owner"><option value="">All operators</option>${options([...new Set(rows.map(x => x.next))])}</select></label>
      <label>Run status<select id="filter-status"><option value="">All statuses</option>${options(states)}</select></label>
    </div>
    <div class="controls-foot"><label class="away"><input id="away-mode" type="checkbox"> Founder-away view</label><button type="button" id="clear-filters">Reset view</button></div>
    <p id="away-note" hidden>Rehearsal only. Owner decisions stay with the founder; operational problems and visibility gaps stay with the on-duty lead. No notifications are sent.</p>
    <p id="filter-count" role="status" aria-live="polite"></p>
    <div id="handoff-panel" hidden>
      <label for="handoff-text">Handoff text</label>
      <p id="handoff-help">Select and copy this text. In the embedded preview, downloads are disabled; open the preview in its own tab for a file.</p>
      <textarea id="handoff-text" rows="8" readonly aria-describedby="handoff-help"></textarea>
      <div class="handoff-actions">
        <button type="button" id="select-handoff">Select text</button>
        <button type="button" id="download-handoff">Download text file</button>
      </div>
    </div>
  </div>
  <p id="filter-empty" class="note" hidden>No matches. Reset the view or broaden your filters.</p>
  <p class="snapshot">Sample workspace · Snapshot: <time datetime="${escape(data.asOf)}">${escape(time(data.asOf))}</time></p>
  ${section('decisions', 'Founder decisions', decisions.map(x => `<article class="run decision" ${rowAttrs(x)} data-decision><h3>${escape(x.decision.id)}</h3><p>Decision owner: <strong>${escape(x.decision.owner)}</strong> · Due ${escape(time(x.decision.due))}</p><p>Delivery follow-up stays with <strong data-route>${escape(normalOwners.get(x.slot.workflow) ?? x.next)}</strong>. A decision is not proof of delivery.</p></article>`).join(''))}
  ${section('attention', 'Needs attention or visibility', attention.map(card).join(''))}
  ${section('proof', 'Done with proof', complete.map(card).join(''))}
  ${section('other', 'Other runs', rows.filter(x => !attention.includes(x) && !complete.includes(x)).map(card).join(''))}
  ${meetingPanel()}
</main><footer class="wrap">CrewWard by Midas Lab · Evidence policy v${escape(data.ruleVersion)} · Read-only preview</footer><script type="module" src="./site/interactions.mjs"></script></body></html>`;
}
export function renderPreview() {
  const data = JSON.parse(readFileSync(fixture, 'utf8'));
  const {jobs} = JSON.parse(readFileSync(new URL('../fixtures/demo.json', import.meta.url), 'utf8'));
  return render(data, new Map(jobs.map(job => [job.id, job.owner]))).replace('href="./styles.css"', 'href="./site/styles.css"')
    .replace("</head>", "<link rel=\"stylesheet\" href=\"./site/admin.css\"></head>")
    .replace('</body>', `<template id="cw-admin-entry">${adminContent('./')}</template><script type="module" src="./site/admin-route.mjs"></script></body>`);
}
