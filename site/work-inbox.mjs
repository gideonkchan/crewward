// Session-only domain state. No persistence, network, or identity claims.
const statuses = new Set(['open', 'blocked', 'done']);
export const outcomeKinds=Object.freeze(['review','merge','release']);
export const maxOutcomeReceipts=12;
const control = /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u;
const multilineControl = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u;
function field(value, max, {optional = false, multiline = false} = {}) {
  if (optional && value == null) return '';
  if (typeof value !== 'string' || (multiline ? multilineControl : control).test(value)) return null;
  const clean = value.trim();
  return clean.length <= max && (optional || clean) ? clean : null;
}
const keyFor = (value) => value.normalize('NFKC').replace(/\s+/gu, ' ').toLowerCase();
function due(value) {
  const clean = field(value, 10, {optional: true});
  if (!clean || !/^\d{4}-\d\d-\d\d$/.test(clean)) return clean === '' ? '' : null;
  const ms = Date.parse(clean + 'T00:00:00.000Z');
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === clean && !clean.startsWith('0000-')
    ? clean : null;
}
function evidence(value) {
  const clean = field(value, 2048, {optional: true});
  if (!clean || !/^https:\/\//i.test(clean) || /[\s\\]/u.test(clean)) return clean === '' ? '' : null;
  try {
    const url = new URL(clean);
    const authority = clean.slice('https://'.length).split(/[/?#]/, 1)[0];
    if (url.protocol !== 'https:' || !url.hostname || authority.includes('@') ||
        url.username || url.password || url.href.length > 2048) return null;
    return url.href;
  } catch { return null; }
}

export function createWorkInbox() {
  const tasks = new Map();
  let sequence = 0;
  let disposed = false;
  const fail = (code) => ({ok: false, code});
  const clone = (task) => ({...task, handoff: task.handoff ? {...task.handoff} : null, history: task.history.map((event) => ({...event})),
    outcomeReceipts:task.outcomeReceipts.map(receipt=>({...receipt}))});
  const activeDuplicate = (task) => task.status !== 'done' && [...tasks.values()].some(other =>
    other.id !== task.id && other.status !== 'done' && other.key === task.key);
  const result = (task) => ({
    ok: true,
    task: clone(task),
    warnings: activeDuplicate(task) ? ['duplicate-active-key'] : [],
  });
  function change(id, version, apply) {
    if (disposed) return fail('disposed');
    const task = tasks.get(id);
    if (!task) return fail('not-found');
    if (task.version !== version) return fail('stale-version');
    const next = clone(task);
    const error = apply(next);
    if (error) return fail(error);
    next.version++;
    tasks.set(id, next);
    return result(next);
  }
  function add(input = {}) {
    if (disposed) return fail('disposed');
    if (!input || typeof input !== 'object') return fail('invalid-task');
    if (tasks.size >= 200) return fail('inbox-full');
    const title = field(input.title, 160);
    const owner = field(input.owner, 80);
    const doneWhen = field(input.doneWhen, 1000, {multiline: true});
    const taskDue = due(input.dueDate);
    const evidenceUrl = evidence(input.evidenceUrl);
    const explicitKey = field(input.key, 160, {optional: true});
    if (!title || !owner || !doneWhen || explicitKey === null) return fail('invalid-task');
    if (taskDue === null) return fail('invalid-due-date');
    if (evidenceUrl === null) return fail('invalid-evidence-url');
    const task = {id: 'task-' + (++sequence), version: 1, title, owner, doneWhen, dueDate: taskDue,
      evidenceUrl, key: keyFor(explicitKey || title), nextAction: '', status: 'open', handoff: null, history: [], outcomeReceipts:[]};
    tasks.set(task.id, task);
    return result(task);
  }
  function revise(id, version, input) {
    return change(id, version, task => {
      if (task.status === 'done') return 'task-done';
      if (task.handoff) return 'handoff-pending';
      const doneWhen = field(input?.doneWhen, 1000, {multiline: true});
      const nextAction = field(input?.nextAction, 300, {optional:true});
      const dueDate = due(input?.dueDate);
      const evidenceUrl = evidence(input?.evidenceUrl);
      if (!doneWhen || nextAction === null) return 'invalid-task';
      if (dueDate === null) return 'invalid-due-date';
      if (evidenceUrl === null) return 'invalid-evidence-url';
      Object.assign(task,{doneWhen,nextAction,dueDate,evidenceUrl});
    });
  }
  // Add a missing link once without reopening or changing any recorded outcome.
  function fillCompletionEvidence(id,version,raw){
    return change(id,version,task=>{
      if(task.status!=='done')return 'not-completed';
      if(task.handoff)return 'handoff-pending';
      if(task.evidenceUrl)return 'evidence-already-recorded';
      if(typeof raw!=='string'||raw.length>2048||/[\s\\?#]/u.test(raw))return 'invalid-evidence-url';
      const link=evidence(raw);
      if(!link)return 'invalid-evidence-url';
      task.evidenceUrl=link;
    });
  }
  function propose(id, version, input) {
    return change(id, version, (task) => {
      const to = field(input?.to, 80);
      const note = field(input?.note, 600, {optional: true, multiline: true});
      if (!to || note === null || keyFor(to) === keyFor(task.owner)) return 'invalid-recipient';
      if (task.status === 'done') return 'task-done';
      if (task.handoff) return 'handoff-pending';
      task.handoff = {from: task.owner, to, note};
      record(task, {kind: 'proposed', from: task.owner, to, note});
    });
  }
  function record(task, event) {
    task.history = [...task.history.slice(-99), {...event, source: 'operator-recorded', operatorRecorded: true}];
  }
  function settle(id, version, input, accepted) {
    return change(id, version, (task) => {
      if (!task.handoff) return 'no-pending-handoff';
      const by = field(input?.by, 80);
      const note = field(input?.note, 600, {optional: true, multiline: true});
      if (!by || keyFor(by) !== keyFor(task.handoff.to)) return 'recipient-mismatch';
      if (note === null) return 'invalid-note';
      const {from, to} = task.handoff;
      if (accepted) task.owner = to;
      task.handoff = null;
      record(task, {kind: accepted ? 'accepted' : 'returned', from, to, by, note});
    });
  }
  // Receipt is a local observation, not completion evidence or a decision by either owner.
  // It is intentionally available during a pending handoff, while normal task edits remain locked.
  function recordOutcome(id, version, input) {
    return change(id, version, task => {
      if(task.status==='done'||!task.handoff)return 'no-pending-handoff';
      if(task.outcomeReceipts.length>=maxOutcomeReceipts)return 'outcome-limit';
      const kind=input?.kind,raw=input?.url;
      if(!outcomeKinds.includes(kind))return 'invalid-outcome-kind';
      const url=typeof raw==='string'&&!/[\s\\?#]/u.test(raw)?evidence(raw):null;
      if(!url)return 'invalid-outcome-link';
      const note=field(input?.note,300,{optional:true,multiline:true});
      if(note===null)return 'invalid-outcome-note';
      if(task.outcomeReceipts.some(receipt=>receipt.kind===kind&&receipt.url===url))return 'duplicate-outcome';
      task.outcomeReceipts.push({kind,url,note,source:'operator-recorded'});
    });
  }
  // Import only new, operator-recorded plans. Stage the entire batch first;
  // a duplicate, malformed row or capacity problem cannot change the live inbox.
  function previewImport(plans) {
    if (disposed) return fail('disposed');
    if (!Array.isArray(plans)||!plans.length||plans.length>200) return fail('invalid-import-size');
    const remaining=200-tasks.size;
    const keys=new Set([...tasks.values()].map(t=>t.key));
    const pair=t=>JSON.stringify([keyFor(t.title),keyFor(t.owner)]);
    const pairs=new Set([...tasks.values()].map(pair));
    const staged=createWorkInbox(), rows=[], issues=[];
    for(const [index,input] of plans.entries()){
      const row=index+1;
      if(!input||typeof input.key!=='string'||!/^#?[A-Za-z0-9][A-Za-z0-9._/#-]{0,79}$/u.test(input.key)||
        input.key.includes('//')||input.key.endsWith('/')||
        !['open','blocked'].includes(input.status)){
        issues.push({row,code:'invalid-import-row'});continue;
      }
      const added=staged.add({key:input.key,title:input.title,owner:input.owner,doneWhen:input.doneWhen,dueDate:input.dueDate});
      if(!added.ok){issues.push({row,code:added.code});continue;}
      const edited=staged.revise(added.task.id,added.task.version,{doneWhen:input.doneWhen,dueDate:input.dueDate,nextAction:input.nextAction});
      if(!edited.ok){issues.push({row,code:edited.code});continue;}
      if(input.status==='blocked'&&!edited.task.nextAction){issues.push({row,code:'waiting-needs-action'});continue;}
      const task=input.status==='blocked'?staged.updateStatus(edited.task.id,edited.task.version,'blocked').task:edited.task;
      if(keys.has(task.key)||pairs.has(pair(task))){issues.push({row,code:'duplicate-import'});continue;}
      keys.add(task.key);pairs.add(pair(task));
      rows.push({row,key:task.key,title:task.title,owner:task.owner,doneWhen:task.doneWhen,dueDate:task.dueDate,nextAction:task.nextAction,status:task.status});
    }
    staged.dispose();
    return {ok:true,ready:!issues.length&&plans.length<=remaining,remaining,rows,issues,overflow:Math.max(0,plans.length-remaining)};
  }
  function importPlans(plans,snapshot) {
    if(disposed)return fail('disposed');
    if(snapshot!==importSnapshot())return fail('stale-import');
    const checked=previewImport(plans);
    if(!checked.ok||!checked.ready)return fail('invalid-import');
    // Every row is normalized and checked as a whole; allocate IDs only after
    // successful validation. Existing task identities, versions and state remain intact.
    for(const {row,...plan} of checked.rows){
      const task={...plan,id:'task-'+(++sequence),version:1,evidenceUrl:'',handoff:null,history:[],outcomeReceipts:[]};
      tasks.set(task.id,task);
    }
    return {ok:true,count:checked.rows.length};
  }
  const importSnapshot=()=>JSON.stringify([...tasks.values()].map(t=>[t.id,t.version]));
  // Reconcile *only* existing uniquely identified plans. Keys alone are not
  // provenance or identity: require exact current title, owner and done condition
  // from the same session. Do not infer work activity or import closure/handoffs.
  function previewReconciliation(plans) {
    if (disposed) return fail('disposed');
    if (!Array.isArray(plans)||!plans.length||plans.length>200) return fail('invalid-reconciliation-size');
    const byKey=new Map();
    for(const task of tasks.values()){
      const group=byKey.get(task.key)??[];
      group.push(task);byKey.set(task.key,group);
    }
    const seen=new Set(),rows=[],issues=[];
    for(const [index,input] of plans.entries()){
      const row=index+1;
      const reject=code=>issues.push({row,code});
      if(!input||typeof input.key!=='string'||!/^#?[A-Za-z0-9][A-Za-z0-9._/#-]{0,79}$/u.test(input.key)||
        input.key.includes('//')||input.key.endsWith('/')||!['open','blocked'].includes(input.status)||
        typeof input.dueDate!=='string'||typeof input.nextAction!=='string'){
        reject('invalid-reconciliation-row');continue;
      }
      if(seen.has(input.key)){reject('duplicate-reconciliation-row');continue;}
      seen.add(input.key);
      const matches=byKey.get(input.key)??[];
      if(!matches.length){reject('reconciliation-not-found');continue;}
      if(matches.length!==1){reject('reconciliation-ambiguous');continue;}
      const task=matches[0];
      if(input.title!==task.title||input.owner!==task.owner||input.doneWhen!==task.doneWhen){
        reject('reconciliation-identity-mismatch');continue;
      }
      if(task.status==='done'){reject('task-done');continue;}
      if(task.handoff){reject('handoff-pending');continue;}
      const dueDate=due(input.dueDate),nextAction=field(input.nextAction,300,{optional:true});
      if(dueDate===null){reject('invalid-due-date');continue;}
      if(nextAction===null){reject('invalid-next-action');continue;}
      if(input.status==='blocked'&&!nextAction){reject('waiting-needs-action');continue;}
      const before={dueDate:task.dueDate,status:task.status,nextAction:task.nextAction};
      const after={dueDate,status:input.status,nextAction};
      const changed=Object.keys(before).some(key=>before[key]!==after[key]);
      rows.push({row,id:task.id,key:task.key,title:task.title,owner:task.owner,doneWhen:task.doneWhen,before,after,changed});
    }
    return {ok:true,ready:!issues.length&&rows.some(row=>row.changed),rows,issues};
  }
  function reconcilePlans(plans,snapshot) {
    if(disposed)return fail('disposed');
    if(snapshot!==importSnapshot())return fail('stale-reconciliation');
    const checked=previewReconciliation(plans);
    if(!checked.ok||!checked.ready)return fail('invalid-reconciliation');
    const ids=[];
    // Full validation precedes the first write. Never create or remove tasks;
    // unchanged rows do not bump versions or clear operator activity reports.
    for(const row of checked.rows){
      if(!row.changed)continue;
      const task=tasks.get(row.id);
      tasks.set(row.id,{...task,...row.after,version:task.version+1});
      ids.push(row.id);
    }
    return {ok:true,count:ids.length,ids};
  }
  function restorePlans(plans) {
    if (disposed) return fail('disposed');
    if (tasks.size) return fail('nonempty-inbox');
    if (!Array.isArray(plans) || !plans.length || plans.length>200) return fail('invalid-task-backup');
    // Stage every row through the normal validators before mutating the live inbox.
    const staged=createWorkInbox();
    for (const input of plans) {
      if (!input || !['open','blocked'].includes(input.status)) return fail('invalid-task-backup');
      const {title,owner,doneWhen,dueDate,nextAction}=input;
      const added=staged.add({title,owner,doneWhen,dueDate});
      if (!added.ok) return fail('invalid-task-backup');
      const edited=staged.revise(added.task.id,added.task.version,{doneWhen,dueDate,nextAction});
      if (!edited.ok) return fail('invalid-task-backup');
      if (input.status==='blocked') staged.updateStatus(edited.task.id,edited.task.version,'blocked');
    }
    const restored=staged.list();
    for (const task of restored) tasks.set(task.id,task);
    sequence=restored.length;
    return {ok:true,count:restored.length};
  }
  return {
    list: () => [...tasks.values()].map(clone),
    add, propose, revise, fillCompletionEvidence, recordOutcome, restorePlans, previewImport, importPlans, importSnapshot, previewReconciliation, reconcilePlans,
    accept: (id, version, input) => settle(id, version, input, true),
    returnHandoff: (id, version, input) => settle(id, version, input, false),
    updateStatus: (id, version, status) => change(id, version, (task) => {
      if (!statuses.has(status)) return 'invalid-status';
      if (status === 'done' && task.handoff) return 'handoff-pending';
      task.status = status;
    }),
    dispose() { disposed = true; tasks.clear(); sequence = 0; },
  };
}
