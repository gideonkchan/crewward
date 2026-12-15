import {sampleMeeting, validateMeeting} from './meeting-data.mjs';

const esc = s => String(s).replace(/[&<>"']/g, c =>
  ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[c]);
const date = new Intl.DateTimeFormat('en-GB',{
  day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZone:'UTC'
});
const when = s => `<time datetime="${esc(s)}">${esc(date.format(new Date(s)))} UTC</time>`;
const labels = {
  decided: 'Decision recorded', accepted: 'Accepted · not yet complete',
  pending: 'Awaiting acknowledgment', 'owner-decision': 'Owner decision required'
};
const empty = 'Nothing to report.';

export function meetingPanel(data = sampleMeeting) {
  const meeting = validateMeeting(data);
  const people = new Map(meeting.participants.map(p=>[p.id,p]));
  const turns = new Map(meeting.turns.map(t=>[t.id,t]));
  const row = o => `<li><strong>${esc(o.title)}</strong><span class="meet-meta">
    ${esc(people.get(o.ownerId).name)}${o.dueAt?` · Due ${when(o.dueAt)}`:''}
    <span class="meet-state" data-meet-state="${esc(o.status)}">${esc(labels[o.status])}</span>
    </span></li>`;
  const bucket = (title, outcomes) => `<article class="meet-card"><h4>${title}</h4>
    ${outcomes.length ? `<ul>${outcomes.map(row).join('')}</ul>` : `<p>${empty}</p>`}</article>`;
  const details = meeting.outcomes.map(o=>`<li><strong>${esc(o.title)}</strong>
    <span class="meet-state" data-meet-state="${esc(o.status)}">${esc(labels[o.status])}</span>
    <p>${esc(o.detail)}</p><span class="meet-meta">${esc(people.get(o.ownerId).name)}${o.dueAt?` · Due ${when(o.dueAt)}`:''}</span>
    <p class="meet-source">Transcript turns: ${o.turnIds.map(id=>`<a data-meet-turn href="#meeting-turn-${esc(id)}">${esc(people.get(turns.get(id).speakerId).name)} at ${when(turns.get(id).at)}</a>`).join(' · ')}</p></li>`).join('');
  const transcript = meeting.turns.map(t=>{
    const p=people.get(t.speakerId);
    return `<li id="meeting-turn-${esc(t.id)}" tabindex="-1"><strong>${esc(p.name)}</strong>
      <span class="meet-meta">${esc(p.provider)} · ${when(t.at)}</span>
      <p>${esc(t.text)}</p></li>`;
  }).join('');
  return `<section id="meetings" tabindex="-1" aria-labelledby="meetings-title">
    <div class="meet-top"><p class="kicker">AGENTS’ MEETING · SAMPLE</p>
    <h2 id="meetings-title">${esc(meeting.title)}</h2>
    <p class="meet-meta">Fictional meeting · Ended ${when(meeting.endAt)}</p></div>
    <h3 id="executive-summary">Executive summary</h3>
    <p class="meet-explain">The owner can skim the outcome without reading the conversation.</p>
    <div class="meet-grid" aria-labelledby="executive-summary">
      ${bucket('What was decided', meeting.outcomes.filter(o=>o.status==='decided'))}
      ${bucket('Who acts next', meeting.outcomes.filter(o=>['accepted','pending'].includes(o.status)))}
      ${bucket('What needs you', meeting.outcomes.filter(o=>o.status==='owner-decision'))}
    </div>
    <details id="meeting-recap" class="meet-detail">
      <summary>Open detailed recap</summary>
      <p class="meet-explain">What each decision covers, who owns the follow-up, and the receipt behind it.</p>
      <ul class="meet-list">${details}</ul>
      <details id="meeting-transcript" class="meet-detail meet-transcript">
        <summary>Open meeting transcript</summary>
        <p class="meet-explain">Original sample turns in time order. This preview does not record or import real meetings.</p>
        <ol class="meet-list">${transcript}</ol>
      </details>
    </details>
  </section>`;
}
