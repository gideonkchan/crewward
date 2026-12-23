import {disposeMeetingFollowUp,findMeetingFollowUp,keepMeetingFocusVisible} from './meeting-followup.mjs';

const FIELDS = [
  {key:'title', label:'Meeting title', limit:120, required:true},
  {key:'summary', label:'Executive summary', limit:1600, required:true, rows:3},
  {key:'decisions', label:'Decisions and next actions (optional)', limit:2200, rows:3},
  {key:'recap', label:'Detailed recap (optional)', limit:6500, rows:4},
  {key:'transcript', label:'Transcript (optional)', limit:24000, rows:5},
];
const MAX_RECORDS = 20;

function element(doc, tag, text) {
  const node = doc.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function textBlock(doc, value) {
  const node = element(doc, 'p', value);
  node.style.whiteSpace = 'pre-wrap';
  node.style.overflowWrap = 'anywhere';
  node.dir = 'auto';
  return node;
}

/** Mounted only inside the signed-in workspace. No persistence, network, or sample data. */
export function mountPrivateMeetings(root, doc, onRecorded, attachProgress) {
  const section = element(doc, 'section');
  section.setAttribute('aria-label', 'Agents’ Meeting');
  const title = element(doc, 'h2', 'Agents’ Meeting');
  const notice = element(doc, 'p', 'Meeting notes are kept in this tab for this session only. Signing out, reloading, or closing this page clears them. Nothing is sent to other agents.');
  const entry = element(doc, 'details');
  const entryTitle = element(doc, 'summary', 'Record a meeting');
  const form = element(doc, 'form');
  form.autocomplete = 'off';
  const controls = new Map();
  for (const {key, label, limit, required, rows} of FIELDS) {
    const wrapper = element(doc,'p');
    const field = element(doc,'label');
    const control = element(doc, rows ? 'textarea' : 'input');
    control.name = key;
    control.maxLength = limit;
    control.required = Boolean(required);
    control.autocomplete = 'off';
    if (rows) control.rows = rows;
    else control.type = 'text';
    field.append(element(doc,'span',label), element(doc,'br'), control);
    wrapper.append(field);
    form.append(wrapper);
    controls.set(key, control);
  }
  const save = element(doc, 'button', 'Save meeting for this session');
  save.type = 'submit';
  form.append(save);
  entry.append(entryTitle, form);
  const status = element(doc, 'p');
  status.setAttribute('role','status');
  const empty = element(doc,'p','No meetings recorded in this session.');
  const records = element(doc,'div');
  section.append(title, notice, entry, status, empty, records);
  root.append(section);

  let disposed = false, nextNumber = 0;
  const followUpListeners = [];
  function submit(event) {
    event.preventDefault();
    if (disposed) return;
    if (records.childElementCount >= MAX_RECORDS) {
      status.textContent = 'This session already has 20 meetings. No new meeting was saved.';
      return;
    }
    const data = Object.create(null);
    for (const {key, limit, required, label} of FIELDS) {
      const control = controls.get(key);
      const value = control.value.trim();
      if ((required && !value) || value.length > limit) {
        status.textContent = required && !value ? `${label} is required.` : `${label} is too long.`;
        control.focus();
        return;
      }
      data[key] = value;
    }

    const article = element(doc, 'article');
    const heading = element(doc, 'h3', data.title);
    heading.tabIndex = -1;
    heading.style.overflowWrap = 'anywhere';
    heading.dir = 'auto';
    article.append(heading, element(doc, 'h4', 'Executive summary'), textBlock(doc, data.summary));
    const meetingNumber = ++nextNumber;
    if (data.decisions) {
      article.append(element(doc,'h4','Decisions and next actions'), textBlock(doc,data.decisions));
      if (findMeetingFollowUp(root)) {
        const prepare = element(doc,'button','Prepare follow-up task');
        prepare.type = 'button';
        keepMeetingFocusVisible(prepare,()=>disposed);
        const feedback = element(doc,'p');
        feedback.setAttribute('role','status');
        const open = () => {
          if (!disposed) feedback.textContent = findMeetingFollowUp(root)?.({number:meetingNumber,heading}) ?? '';
        };
        prepare.addEventListener('click',open);
        followUpListeners.push([prepare,open]);
        article.append(prepare,feedback);
        attachProgress?.(article,meetingNumber);
      }
    }
    for (const [caption, value] of [['Detailed recap',data.recap],['Transcript',data.transcript]]) {
      if (!value) continue;
      const detail = element(doc,'details');
      detail.append(element(doc,'summary',caption), textBlock(doc,value));
      article.append(detail);
    }

    records.prepend(article);
    onRecorded?.({title:data.title, summary:data.summary, heading});
    empty.hidden = true;
    form.reset();
    entry.open = false;
    const atLimit = records.childElementCount >= MAX_RECORDS;
    save.disabled = atLimit;
    status.textContent = atLimit
      ? 'Meeting saved. This session has reached its 20-meeting limit.'
      : 'Meeting saved for this session.';
    entryTitle.focus();
  }
  form.addEventListener('submit',submit);

  return function cleanup() {
    if (disposed) return;
    disposed = true;
    disposeMeetingFollowUp(root);
    form.removeEventListener('submit',submit);
    for (const [control,open] of followUpListeners.splice(0)) control.removeEventListener('click',open);
    form.reset();
    for (const control of controls.values()) control.value = '';
    controls.clear();
    const overview=meetingOverviews.get(root);
    meetingOverviews.delete(root);
    if (overview) clearRenderedMeetingText(overview);
    clearRenderedMeetingText(records);
    records.replaceChildren();
    status.textContent = '';
    section.remove();
  };
}

// Empty real Text nodes themselves before removal, so a retained child reference
// cannot read old meeting copy. This is DOM cleanup, not process-memory erasure.
export function clearRenderedMeetingText(root) {
  if (root.nodeType === 3 || root.nodeType === 4) {
    root.data = '';
    return;
  }
  for (const child of Array.from(root.childNodes ?? root.children ?? [])) clearRenderedMeetingText(child);
  // The lightweight fixture stores leaf text directly instead of using Text nodes.
  if (!root.childNodes && typeof root.textContent === 'string') root.textContent = '';
}

// Capture the companion overview node, not the meeting strings. The existing
// meeting disposer clears both surfaces when the private desk session ends.
const meetingOverviews = new WeakMap();
export function registerMeetingOverview(meetingRoot, overviewRoot) {
  meetingOverviews.set(meetingRoot, overviewRoot);
}
