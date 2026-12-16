import { randomUUID } from 'node:crypto';

export class StarterInputError extends Error {}

const actions = {
  create: ['action', 'title', 'doneCondition'],
  propose: ['action', 'taskId', 'version', 'recipientId', 'evidenceUrl'],
  accept: ['action', 'taskId', 'version'],
  return: ['action', 'taskId', 'version', 'reason'],
};
const validId = (id) => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id);
const fail = (message) => { throw new StarterInputError(message); };
const escape = (value) => String(value).replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char]));

function field(fields, key, limit) {
  const allowsLines = key === 'doneCondition' || key === 'reason';
  const value = fields.get(key)?.trim().replace(/\r\n/g, '\n');
  const invalid = allowsLines ? /[\x00-\x09\x0b-\x1f\x7f]/ : /[\x00-\x1f\x7f]/;
  if (!value || value.length > limit || invalid.test(value)) {
    fail('Enter a valid ' + ({ title: 'title', doneCondition: 'definition of done', reason: 'reason', evidenceUrl: 'evidence link' }[key] ?? key) + '.');
  }
  return value;
}

function parseEvidence(fields) {
  try {
    const raw = field(fields, 'evidenceUrl', 2048);
    const url = new URL(raw);
    if (!raw.startsWith('https://') || url.protocol !== 'https:' || url.username || url.password) throw Error();
    // User-provided evidence is displayed only as a link. Never fetch it server-side.
    return url.href;
  } catch {
    fail('Enter an HTTPS evidence link without embedded credentials.');
  }
}

export function applyStarterAction({ task = null, fields, actorId, recipients = [], now = () => new Date(), createId = randomUUID } = {}) {
  if (!validId(actorId) || !(fields instanceof URLSearchParams)) fail('Could not verify this request.');
  const action = fields.get('action');
  if (!Object.hasOwn(actions, action)) fail('Choose a valid task action.');
  const expected = actions[action];
  if ([...fields.keys()].some((k) => !expected.includes(k)) || expected.some((k) => fields.getAll(k).length !== 1)) {
    fail('This form was incomplete. Reload and try again.');
  }
  const when = new Date(now()).toISOString();
  if (action === 'create') {
    if (task) fail('A starter task already exists.');
    const id = createId();
    if (!validId(id)) throw Error('Invalid generated task ID');
    return {
      id, version: 1, title: field(fields, 'title', 120),
      doneCondition: field(fields, 'doneCondition', 400),
      ownerId: actorId, createdAt: when, updatedAt: when, handoff: null,
    };
  }
  if (!task || fields.get('taskId') !== task.id || fields.get('version') !== String(task.version)) {
    fail('The task changed. Reload before trying again.');
  }
  const next = { ...task, version: task.version + 1, updatedAt: when };
  if (action === 'propose') {
    if (task.ownerId !== actorId || task.handoff?.status === 'pending') fail('Only the current owner can send a new handoff.');
    const recipientId = fields.get('recipientId');
    if (!validId(recipientId) || recipientId === actorId || !recipients.some((member) => member.id === recipientId)) {
      fail('Choose a different active workspace member.');
    }
    next.handoff = {
      status: 'pending', fromId: actorId, recipientId, evidenceUrl: parseEvidence(fields),
      proposedAt: when, decidedAt: null, reason: null,
    };
    return next;
  }
  if (task.handoff?.status !== 'pending' || task.handoff.recipientId !== actorId) {
    fail('Only the named recipient can respond to this pending handoff.');
  }
  next.handoff = {
    ...task.handoff, status: action === 'accept' ? 'accepted' : 'returned',
    decidedAt: when, reason: action === 'return' ? field(fields, 'reason', 400) : null,
  };
  if (action === 'accept') next.ownerId = actorId;
  return next;
}

export function renderStarter({ task = null, actorId, recipients = [], error = '' } = {}) {
  const label = (id) => id === actorId ? 'You' : (recipients.find((member) => member.id === id)?.label ?? 'Workspace member');
  const form = (action, content) => '<form method="post" action="/workspace/starter">' +
    '<input type="hidden" name="action" value="' + action + '">' +
    (task ? '<input type="hidden" name="taskId" value="' + escape(task.id) + '">' +
      '<input type="hidden" name="version" value="' + escape(task.version) + '">' : '') +
    content + '</form>';
  let body;
  if (!task) {
    body = '<h3>Your first real task</h3>' + form('create',
      '<p><label>Task title <input name="title" required maxlength="120"></label></p>' +
      '<p><label>Definition of done <textarea name="doneCondition" required maxlength="400"></textarea></label></p>' +
      '<button type="submit">Create task</button>');
  } else {
    const h = task.handoff;
    const states = { pending: 'Awaiting acceptance', accepted: 'Accepted', returned: 'Returned to sender' };
    const href = h?.evidenceUrl;
    let evidence = '';
    if (href) {
      try {
        evidence = '<p><a href="' + escape(parseEvidence(new URLSearchParams({ evidenceUrl: href }))) +
          '" target="_blank" rel="noopener noreferrer">Open linked evidence</a> (not verified by CrewWard)</p>';
      } catch { evidence = '<p>Evidence link unavailable.</p>'; }
    }
    body = '<h3>Your first real task</h3><h3>' + escape(task.title) + '</h3>' +
      '<p><strong>Owner:</strong> ' + escape(label(task.ownerId)) + '</p>' +
      '<p><strong>Definition of done:</strong> ' + escape(task.doneCondition) + '</p>' +
      (h ? '<h3>Handoff</h3><p><strong>Status:</strong> ' + escape(states[h.status] ?? 'Unknown') +
        ' · <strong>To:</strong> ' + escape(label(h.recipientId)) + '</p>' + evidence +
        (h.reason ? '<p><strong>Return reason:</strong> ' + escape(h.reason) + '</p>' : '') : '');
    if (h?.status === 'pending' && h.recipientId === actorId) {
      body += form('accept', '<button type="submit">Accept handoff</button>') +
        form('return', '<p><label>Reason for returning <textarea name="reason" maxlength="400" required></textarea></label></p>' +
          '<button type="submit">Return handoff</button>');
    } else if (task.ownerId === actorId && h?.status !== 'pending') {
      const options = recipients.filter(({ id }) => validId(id) && id !== actorId).map(({ id, label }) =>
        '<option value="' + escape(id) + '">' + escape(label) + '</option>').join('');
      body += options ? form('propose',
        '<p><label>Hand off to <select name="recipientId" required><option value="">Choose a member</option>' + options + '</select></label></p>' +
        '<p><label>Evidence link <input name="evidenceUrl" type="url" required maxlength="2048" placeholder="https://"></label></p>' +
        '<button type="submit">Propose handoff</button>') :
        '<p>A second active member is needed for a real handoff. You can still create your task and define what done means.</p>';
    }
  }
  return '<section aria-label="Start from scratch"><h2>Start from scratch</h2>' +
    '<p>No AI account or repository needed. Role templates describe responsibilities; they don’t start agents.</p>' +
    '<details><summary>Starter role template</summary><dl>' +
    '<dt>Owner</dt><dd>Chooses the outcome and assigns the work.</dd>' +
    '<dt>Builder</dt><dd>Does the work and links the result.</dd>' +
    '<dt>Reviewer</dt><dd>Accepts or returns the handoff against the definition of done.</dd></dl></details>' +
    '<details><summary>See a sample handoff</summary><p><strong>Example only:</strong> Draft an FAQ. It is done when three questions have approved answers and all links work. The builder links the draft; the reviewer accepts or returns it with a reason. This example is not saved to your workspace.</p></details>' +
    (error ? '<p role="alert">' + escape(error) + '</p>' : '') + body + '</section>';
}

