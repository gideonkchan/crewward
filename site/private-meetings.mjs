import {disposeMeetingFollowUp,findMeetingFollowUp,keepMeetingFocusVisible} from './meeting-followup.mjs';
import {mountMeetingPortability,MAX_MEETING_BACKUP_RECORDS,MEETING_LIMITS} from './meeting-portability.mjs';

const FIELDS = [
  {key:'title', label:'Meeting title', limit:MEETING_LIMITS.title, required:true},
  {key:'summary', label:'Executive summary', limit:MEETING_LIMITS.summary, required:true, rows:3},
  {key:'decisions', label:'Decisions and next actions (optional)', limit:MEETING_LIMITS.decisions, rows:3},
  {key:'recap', label:'Detailed recap (optional)', limit:MEETING_LIMITS.recap, rows:4},
  {key:'transcript', label:'Transcript (optional)', limit:MEETING_LIMITS.transcript, rows:5},
];
const MAX_RECORDS = MAX_MEETING_BACKUP_RECORDS;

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
  const notice = element(doc, 'p', 'Meeting notes are kept in this tab for this session only. Signing out, reloading, or closing this page clears them. You can manually copy a reviewed local backup. Nothing is sent to other agents.');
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
  const portabilityRoot = element(doc,'div');
  section.append(title, notice, entry, status, portabilityRoot, empty, records);
  root.append(section);

  let disposed = false, nextNumber = 0;
  const followUpListeners = [], storedRecords = [];
  function submit(event) {
    event.preventDefault();
    if (disposed) return;
    if (storedRecords.length >= MAX_RECORDS) {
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

    const latest=appendRecord(data,false);
    onRecorded?.(latest);
    empty.hidden = true;
    form.reset();
    entry.open = false;
    const atLimit = storedRecords.length >= MAX_RECORDS;
    save.disabled = atLimit;
    status.textContent = atLimit
      ? 'Meeting saved. This session has reached its 20-meeting limit.'
      : 'Meeting saved for this session.';
    portability.refresh();
    entryTitle.focus();
  }
  function appendRecord(data,restored) {
    storedRecords.push(data);
    const article = element(doc, 'article');
    const heading = element(doc, 'h3', data.title);
    heading.tabIndex = -1;
    heading.style.overflowWrap = 'anywhere';
    heading.dir = 'auto';
    article.append(heading, element(doc, 'h4', 'Executive summary'), textBlock(doc, data.summary));
    const meetingNumber = ++nextNumber;
    if(restored) article.append(element(doc,'p','Restored notes · source unverified.'));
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
    return {title:data.title,summary:data.summary,heading};
  }
  const hasDraft=()=>[...controls.values()].some(control=>control.value!=='');
  const portability=mountMeetingPortability(portabilityRoot,doc,{
    readRecords:()=>storedRecords,hasDraft,scrub:clearRenderedMeetingText,
    onRestore(notes){
      if(disposed||storedRecords.length||hasDraft()||!notes.length||notes.length>MAX_RECORDS)return false;
      let latest;
      for(const record of notes){
        const data={title:record.title,summary:record.summary,decisions:record.decisions,recap:record.recap??'',transcript:record.transcript??''};
        latest=appendRecord(data,true);
      }
      onRecorded?.(latest);empty.hidden=true;save.disabled=storedRecords.length>=MAX_RECORDS;
      portability.refresh();return true;
    }
  });
  form.addEventListener('submit',submit);

  return function cleanup() {
    if (disposed) return;
    disposed = true;
    portability.dispose();storedRecords.length=0;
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
    clearRenderedMeetingText(status);status.textContent = '';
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
