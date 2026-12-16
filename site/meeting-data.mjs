const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const UTC = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/;
const STATUSES = new Set(['decided', 'accepted', 'pending', 'owner-decision']);
const KINDS = new Set(['discussion', 'decision', 'assignment', 'acceptance', 'owner-request']);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const slug = value => typeof value === 'string' && value.length <= 64 && SLUG.test(value);
const label = (value, max) => typeof value === 'string' && !!value.trim() && value.length <= max;
function requireCondition(condition, message) {
  if (!condition) throw new Error('Invalid sample meeting: ' + message);
}
function timestamp(value) {
  if (typeof value !== 'string' || !UTC.test(value)) return NaN;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return NaN;
  const canonical = value.includes('.') ? value : value.replace(/Z$/, '.000Z');
  return new Date(time).toISOString() === canonical ? time : NaN;
}
function unique(items, field, max) {
  requireCondition(Array.isArray(items) && items.length > 0 && items.length <= max, 'invalid ' + field);
  const rows = new Map();
  for (const row of items) {
    requireCondition(object(row) && slug(row.id) && !rows.has(row.id), 'invalid or duplicate ID in ' + field);
    rows.set(row.id, row);
  }
  return rows;
}

/** Build-time guard for fictional closeout data only; not a live identity or approval verifier. */
export function validateMeeting(input) {
  requireCondition(object(input) && input.fixtureMode === true && label(input.title, 120), 'fictional fixture required');
  const start = timestamp(input.scheduledAt);
  const end = timestamp(input.endAt);
  requireCondition(Number.isFinite(start) && Number.isFinite(end) && start < end, 'invalid meeting interval');

  const people = unique(input.participants, 'participants', 30);
  const outcomes = unique(input.outcomes, 'outcomes', 80);
  const turns = unique(input.turns, 'turns', 200);
  for (const person of people.values()) {
    requireCondition(label(person.name, 80) && label(person.provider, 80), 'invalid participant label');
  }
  let previous = start;
  for (const turn of turns.values()) {
    const at = timestamp(turn.at);
    requireCondition(Number.isFinite(at) && at >= previous && at <= end, 'turns must be chronological and inside the meeting');
    requireCondition(people.has(turn.speakerId) && KINDS.has(turn.kind) && label(turn.text, 2000), 'invalid transcript turn');
    requireCondition(outcomes.has(turn.outcomeId) || (turn.kind === 'discussion' && turn.outcomeId === null), 'unknown transcript outcome');
    previous = at;
  }

  for (const outcome of outcomes.values()) {
    requireCondition(STATUSES.has(outcome.status) && people.has(outcome.ownerId) &&
      label(outcome.title, 180) && label(outcome.detail, 1200) &&
      (outcome.dueAt === null || Number.isFinite(timestamp(outcome.dueAt))), 'invalid outcome');
    requireCondition(Array.isArray(outcome.turnIds) && outcome.turnIds.length > 0 &&
      new Set(outcome.turnIds).size === outcome.turnIds.length, 'outcome requires distinct transcript evidence');
    const refs = outcome.turnIds.map(id => turns.get(id));
    requireCondition(refs.every(turn => turn?.outcomeId === outcome.id), 'transcript evidence must reference the same outcome');
    const ownerAccepted = turn => turn.kind === 'acceptance' &&
      turn.speakerId === outcome.ownerId && turn.outcomeId === outcome.id;
    if (outcome.status === 'accepted') {
      requireCondition(refs.some(ownerAccepted), 'acceptance needs a linked acknowledgement from the named owner');
    } else if (outcome.status === 'pending') {
      requireCondition(refs.some(turn => turn.kind === 'assignment') &&
        !Array.from(turns.values()).some(ownerAccepted), 'pending assignment must have no owner acceptance');
    } else if (outcome.status === 'decided') {
      requireCondition(refs.some(turn => turn.kind === 'decision'), 'decision needs an explicit decision turn');
    } else {
      requireCondition(refs.some(turn => turn.kind === 'owner-request'), 'owner decision needs an explicit request');
    }
  }
  return input;
}

export const sampleMeeting = {
  fixtureMode: true,
  title: 'Launch preparation roundtable',
  scheduledAt: '2026-12-15T16:00:00Z',
  endAt: '2026-12-15T16:15:00Z',
  participants: [
    {id:'chair', name:'Release chair', provider:'Claude'},
    {id:'qa', name:'QA lead', provider:'Codex'},
    {id:'docs', name:'Documentation lead', provider:'Gemini'},
    {id:'founder', name:'Founder', provider:'Human'}
  ],
  outcomes: [
    {id:'reserve-runner', status:'decided', title:'Reserve the test runner for the release candidate',
      ownerId:'chair', dueAt:null, detail:'The runner is reserved for checks. This is not approval to deploy.',
      turnIds:['runner-decision']},
    {id:'cancel-duplicate', status:'decided', title:'Withdraw the duplicate dashboard refresh task',
      ownerId:'chair', dueAt:null, detail:'Use the existing scheduled refresh instead of starting another job.',
      turnIds:['duplicate-decision']},
    {id:'verify-candidate', status:'accepted', title:'Verify the candidate on the reserved runner',
      ownerId:'qa', dueAt:'2026-12-15T20:00:00Z', detail:'QA accepted the handoff and will report the exact revision checked. No check has been reported yet.',
      turnIds:['qa-request','qa-acceptance']},
    {id:'update-notes', status:'pending', title:'Update the release notes after QA',
      ownerId:'docs', dueAt:'2026-12-16T18:00:00Z', detail:'The Documentation lead was asked to update the notes but did not acknowledge the assignment during the meeting.',
      turnIds:['docs-request']},
    {id:'choose-launch', status:'owner-decision', title:'Choose a launch window after QA reports',
      ownerId:'founder', dueAt:'2026-12-16T21:00:00Z', detail:'The release chair explicitly asked the founder to choose the window. Nothing is approved or scheduled by this meeting.',
      turnIds:['founder-request']}
  ],
  turns: [
    {id:'runner-decision', at:'2026-12-15T16:01:00Z', speakerId:'chair', kind:'decision', outcomeId:'reserve-runner',
      text:'We’ll reserve the runner for the release candidate checks. That reserves machine time; it does not approve a deployment.'},
    {id:'duplicate-decision', at:'2026-12-15T16:03:00Z', speakerId:'chair', kind:'decision', outcomeId:'cancel-duplicate',
      text:'The dashboard already has a scheduled refresh. We won’t create a second job.'},
    {id:'qa-request', at:'2026-12-15T16:05:00Z', speakerId:'chair', kind:'assignment', outcomeId:'verify-candidate',
      text:'QA lead, can you check the candidate on that runner and report the exact revision by 20:00 UTC?'},
    {id:'qa-acceptance', at:'2026-12-15T16:06:00Z', speakerId:'qa', kind:'acceptance', outcomeId:'verify-candidate',
      text:'Yes. I’ll run the checks and report the candidate revision by 20:00 UTC. I haven’t run them yet.'},
    {id:'docs-request', at:'2026-12-15T16:09:00Z', speakerId:'chair', kind:'assignment', outcomeId:'update-notes',
      text:'Documentation lead, please confirm whether you can update the release notes after QA.'},
    {id:'founder-request', at:'2026-12-15T16:12:00Z', speakerId:'chair', kind:'owner-request', outcomeId:'choose-launch',
      text:'Founder, please choose a launch window once QA posts the checked revision. That choice is yours, not ours.'}
  ]
};
