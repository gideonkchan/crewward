import {clearRenderedMeetingText} from './private-meetings.mjs';
import {keepMeetingFocusVisible} from './meeting-followup.mjs';

export const maxDecisionRequests=100;
const control=/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u;
const multilineControl=/[\x00-\x09\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u;
function field(value,max,{optional=false,multiline=false}={}){
  if(typeof value!=='string'||value.length>max||(multiline?multilineControl:control).test(value))return null;
  const clean=value.trim();return optional||clean?clean:null;
}
function date(value){
  const clean=field(value,10,{optional:true});
  if(clean==='')return '';
  if(!clean||!/^\d{4}-\d\d-\d\d$/u.test(clean)||clean.startsWith('0000-'))return null;
  const time=Date.parse(clean+'T00:00:00.000Z');
  return Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===clean?clean:null;
}
function sourceLink(value){
  const clean=field(value,2048,{optional:true});
  if(clean==='')return '';
  if(!clean||!/^https:\/\//iu.test(clean)||/[\s\\?#]/u.test(clean)||clean.slice(8).split('/')[0].includes('@'))return null;
  try{const parsed=new URL(clean);return parsed.protocol==='https:'&&parsed.hostname&&!parsed.username&&!parsed.password?clean:null;}
  catch{return null;}
}
function checkedTasks(tasks){
  if(!Array.isArray(tasks)||tasks.length>200)return null;
  const found=new Map();
  for(const task of tasks){
    if(!task||typeof task.id!=='string'||!/^task-[1-9][0-9]{0,4}$/u.test(task.id)||found.has(task.id)||
      !Number.isSafeInteger(task.version)||task.version<1||!field(task.title,160)||!field(task.owner,80)||
      !['open','blocked','done'].includes(task.status))return null;
    // Drop every other task field at the queue boundary.
    found.set(task.id,{id:task.id,version:task.version,title:task.title,owner:task.owner,status:task.status});
  }
  return found;
}
const fail=code=>({ok:false,code});
const number=id=>id.slice('task-'.length);
const requestNumber=id=>id.slice('decision-'.length);
function freshness(record,tasks){
  const task=tasks.get(record.taskId);
  return !task?'missing':task.version===record.taskVersion&&task.status!=='done'?'current':'changed';
}

// Prioritize current requests by recorded date, never from a guessed time or an agent's activity.
export function orderDecisionRows(rows,today){
  if(!Array.isArray(rows)||rows.length>maxDecisionRequests)return null;
  const current=[],stale=[],history=[],seen=new Set();
  const validToday=date(today)||null;
  for(const record of rows){
    if(!record||typeof record.id!=='string'||!/^decision-[1-9][0-9]{0,4}$/u.test(record.id)||Number(requestNumber(record.id))>maxDecisionRequests||seen.has(record.id)||
       !['pending','answer-recorded','withdrawn'].includes(record.status)||!['current','changed','missing'].includes(record.freshness)||typeof record.dueDate!=='string'||date(record.dueDate)!==record.dueDate)return null;
    seen.add(record.id);
    if(record.status!=='pending'){history.push(record);continue;}
    if(record.freshness!=='current'){stale.push(record);continue;}
    const timing=!record.dueDate?'No date recorded':!validToday?'Device date unavailable; lateness unknown':
      record.dueDate<validToday?'Earlier than device date':record.dueDate===validToday?'Due on device date':'Later than device date';
    current.push({record,timing});
  }
  current.sort((a,b)=>(a.record.dueDate||'9999-99-99').localeCompare(b.record.dueDate||'9999-99-99')||Number(requestNumber(a.record.id))-Number(requestNumber(b.record.id)));
  return {current,stale,history};
}
function localDate(){
  const now=new Date();if(!Number.isFinite(now.getTime()))return '';
  return [String(now.getFullYear()).padStart(4,'0'),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
}

// This store is separate from the work inbox. It records owner observations
// only; no transition calls task, handoff, provider or approval APIs.
export function createDecisionQueue(){
  const records=new Map();
  let disposed=false,sequence=0;
  function create(tasks,input){
    if(disposed)return fail('disposed');
    const current=checkedTasks(tasks);
    if(!current)return fail('invalid-task-snapshot');
    const task=current.get(input?.taskId);
    if(!task)return fail('missing-task');
    if(task.version!==input.taskVersion)return fail('stale-task');
    if(task.status==='done')return fail('done-task');
    if([...records.values()].some(r=>r.taskId===task.id&&r.status==='pending'))return fail('pending-exists');
    if(records.size>=maxDecisionRequests)return fail('request-limit');
    const decisionOwner=field(input.decisionOwner,80),question=field(input.question,600,{multiline:true});
    const recommendation=field(input.recommendation,600,{multiline:true});
    const alternatives=field(input.alternatives,600,{optional:true,multiline:true}),dueDate=date(input.dueDate);
    if(!decisionOwner||!question||!recommendation||alternatives===null||dueDate===null||(!alternatives&&!dueDate))return fail('invalid-request');
    const record={id:'decision-'+(++sequence),version:1,taskId:task.id,taskVersion:task.version,taskTitle:task.title,taskOwner:task.owner,
      decisionOwner,question,recommendation,alternatives,dueDate,status:'pending',answer:'',sourceNote:'',sourceUrl:'',withdrawNote:''};
    records.set(record.id,record);return {ok:true,id:record.id};
  }
  function pending(id,version){
    const record=records.get(id);
    if(!record)return fail('missing-request');
    if(record.version!==version)return fail('stale-request');
    if(record.status!=='pending')return fail('not-pending');
    return {ok:true,record};
  }
  function recordAnswer(tasks,id,version,input){
    if(disposed)return fail('disposed');
    const result=pending(id,version);
    if(!result.ok)return result;
    const current=checkedTasks(tasks);
    if(!current)return fail('invalid-task-snapshot');
    if(freshness(result.record,current)!=='current')return fail('stale-task');
    const answer=field(input?.answer,800,{multiline:true}),sourceNote=field(input?.sourceNote,600,{multiline:true});
    const sourceUrl=sourceLink(input?.sourceUrl);
    if(!answer||!sourceNote||sourceUrl===null)return fail('invalid-answer');
    const record={...result.record,version:version+1,status:'answer-recorded',answer,sourceNote,sourceUrl};
    records.set(id,record);return {ok:true};
  }
  function withdraw(id,version,note){
    if(disposed)return fail('disposed');
    const result=pending(id,version);
    if(!result.ok)return result;
    const withdrawNote=field(note,600,{multiline:true});
    if(!withdrawNote)return fail('invalid-withdrawal');
    records.set(id,{...result.record,version:version+1,status:'withdrawn',withdrawNote});
    return {ok:true};
  }
  function read(tasks){
    if(disposed)return fail('disposed');
    const current=checkedTasks(tasks);
    if(!current)return fail('invalid-task-snapshot');
    const rows=[],counts={pendingCurrent:0,pendingStale:0,answerRecorded:0,withdrawn:0};
    const waiting=new Set();
    for(const record of records.values()){
      const fresh=freshness(record,current);
      if(record.status==='pending'){waiting.add(record.taskId);counts[fresh==='current'?'pendingCurrent':'pendingStale']++;}
      else if(record.status==='answer-recorded')counts.answerRecorded++;else counts.withdrawn++;
      rows.push({...record,freshness:fresh,taskExists:current.has(record.taskId),taskStatus:current.get(record.taskId)?.status??null});
    }
    const choices=[...current.values()].filter(t=>t.status!=='done'&&!waiting.has(t.id));
    return {ok:true,rows,counts,choices};
  }
  return {create,recordAnswer,withdraw,read,dispose(){disposed=true;records.clear();sequence=0;}};
}
// Only the request's explicit fields are eligible; never include underlying
// task evidence, handoff data, answer/source/withdrawal notes, or link fields.
const redact=value=>value.replace(/(?:\b(?:https?:\/\/|www\.|mailto:)|(?<![\w:/])\/\/)[^\s]+/giu,'[link omitted]');
export function formatDecisionRequest(record){
  if(record?.status!=='pending'||record.freshness!=='current')return '';
  return [
    'Decision request for review (operator prepared; not sent or approved).',
    'Task: '+redact(record.taskTitle)+' (session task #'+number(record.taskId)+')',
    'Recorded task owner: '+redact(record.taskOwner),
    'Requested decision owner (recorded label): '+redact(record.decisionOwner),
    'Question: '+redact(record.question),
    'Recommendation: '+redact(record.recommendation),
    'Alternatives: '+(record.alternatives?redact(record.alternatives):'Not recorded'),
    'Due date: '+(record.dueDate?record.dueDate+' (date only; no exact time recorded)':'Not recorded'),
    'Please confirm or correct this request. No task state, approval or handoff decision is implied.'
  ].join('\n');
}
const errors={
  'invalid-task-snapshot':'The current task records could not be checked.',
  'missing-task':'That task is no longer in this session.',
  'stale-task':'The task changed. Withdraw the stale request or select the current task again.',
  'done-task':'Use an unfinished task for a new request.',
  'pending-exists':'This task already has a pending request. Record an answer or withdraw it first.',
  'request-limit':'This session has its limit of 100 recorded requests.',
  'invalid-request':'Enter a named decision owner, question, recommendation, and either alternatives or a real due date within the limits.',
  'missing-request':'That decision request is no longer available.',
  'stale-request':'The request changed. Open its current record again.',
  'not-pending':'This request is no longer pending.',
  'invalid-answer':'Enter a reported answer and source note; an optional source link must be plain HTTPS without credentials, query or fragment.',
  'invalid-withdrawal':'Enter a reason for withdrawing this request.',
};
export function mountDecisionQueue(root,doc,{readTasks,openTask}){
  const store=createDecisionQueue();
  const node=(tag,text)=>{const el=doc.createElement(tag);if(text!==undefined)el.textContent=text;return el;};
  const button=(text,type='button')=>{const el=node('button',text);el.type=type;return el;};
  const panel=node('section');panel.className='cw-decision-queue';panel.setAttribute('aria-labelledby','cw-decisions-heading');
  const heading=node('h3','Decision request queue');heading.id='cw-decisions-heading';
  const note=node('p','Review current decisions first. All records are local and operator recorded: no identity, approval, delivery or evidence is verified. Use non-sensitive details only.');
  const requestForm=node('form');requestForm.autocomplete='off';
  const taskLabel=node('label','Existing unfinished task ');
  const taskChoice=node('select');taskChoice.name='decision-task';taskLabel.append(taskChoice);
  function input(label,name,{area=false,rows=3,type,required=false}={}){
    const box=node('label',label+' '),control=node(area?'textarea':'input');
    control.name=name;control.autocomplete='off';control.required=required;
    // Deliberately validate full submitted text; no maxlength paste truncation.
    if(area)control.rows=rows;else if(type)control.type=type;
    box.append(control);return {box,control};
  }
  const owner=input('Requested decision owner (up to 80 characters)','decision-owner',{required:true});
  const question=input('Decision question (up to 600 characters)','decision-question',{area:true,required:true});
  const recommendation=input('Recommendation (up to 600 characters)','decision-recommendation',{area:true,required:true});
  const alternatives=input('Alternatives (up to 600 characters, or record a due date)','decision-alternatives',{area:true});
  const due=input('Decision due date (date only, or record alternatives)','decision-due',{type:'date'});
  const add=button('Record decision request','submit');
  const fields=[owner,question,recommendation,alternatives,due];
  requestForm.append(taskLabel,...fields.map(f=>f.box),add);
  const composer=node('details');composer.open=false;composer.className='cw-decision-composer';
  const composerTitle=node('summary','Record a decision request');
  composer.append(composerTitle,node('p','Record against an existing unfinished task and a named decision-owner label. Prepare notes to copy manually, record reported answers, or withdraw requests. No request is sent and nothing changes task status, ownership, evidence, handoffs or releases. These session records are not included in task exports or backups.'),requestForm);
  const message=node('p');message.setAttribute('role','status');
  const totals=node('p');totals.setAttribute('aria-live','polite');
  const pendingRows=node('div'),staleRows=node('div'),historyRows=node('div');
  const pendingHeading=node('h4','Current pending requests');pendingHeading.id='cw-current-requests';
  const stale=node('details');stale.open=false;stale.hidden=true;
  const staleHeading=node('summary','Stale or missing task requests');staleHeading.id='cw-stale-requests';
  stale.append(staleHeading,staleRows);
  pendingRows.setAttribute('role','group');pendingRows.setAttribute('aria-labelledby',pendingHeading.id);
  staleRows.setAttribute('role','group');staleRows.setAttribute('aria-labelledby',staleHeading.id);
  pendingRows.className=staleRows.className=historyRows.className='cw-decision-rows';
  const history=node('details');const historyTitle=node('summary','Show recorded answers and withdrawals');history.append(historyTitle,historyRows);
  panel.append(heading,note,message,totals,node('p','Current requests are ordered by recorded date. Date comparisons use the device date at last render, not a verified deadline or exact hour. Reopen Decisions to refresh.'),pendingHeading,pendingRows,stale,composer,history);
  root.append(panel);
  let disposed=false,choices=new Map(),listeners=[];
  const setText=(el,text)=>{if(el.textContent!==text){clearRenderedMeetingText(el);el.textContent=text;}};
  for(const el of [taskChoice,...fields.map(f=>f.control),add,composerTitle,staleHeading,historyTitle])keepMeetingFocusVisible(el,()=>disposed);
  function error(code){setText(message,(errors[code]??'This decision request could not be recorded.')+' Nothing was sent or approved.');}
  function clearSelect(){
    taskChoice.value='';clearRenderedMeetingText(taskChoice);taskChoice.replaceChildren();choices.clear();
  }
  function scrubFields(root){
    const tag=root.tagName?.toLowerCase()??root.tag;
    if(['input','textarea','select'].includes(tag)){root.value='';root.disabled=true;}
    for(const child of Array.from(root.childNodes??root.children??[]))scrubFields(child);
  }
  function clearRows(){
    for(const {control,type,handler,retire} of listeners){retire();control.removeEventListener(type,handler);if(type==='click')control.disabled=true;}
    listeners=[];
    for(const list of [pendingRows,staleRows,historyRows]){scrubFields(list);clearRenderedMeetingText(list);list.replaceChildren();}
  }
  function bind(control,type,action){
    let live=true;
    const handler=event=>{if(!disposed&&live)action(event);};
    control.addEventListener(type,handler);
    listeners.push({control,type,handler,retire(){live=false;}});
    if(type==='click')keepMeetingFocusVisible(control,()=>disposed||!live);
    return ()=>disposed||!live;
  }
  function resetForm(){taskChoice.value='';for(const {control} of fields)control.value='';}
  function showCurrent(recordId,version){
    const next=store.read(readTasks());
    const record=next.ok?next.rows.find(r=>r.id===recordId):null;
    if(!record||record.version!==version||record.status!=='pending'||record.freshness!=='current'){
      render();error('stale-task');return null;
    }
    return record;
  }
  function renderRecord(record,timing){
    const {id,version,taskId,freshness:fresh,status}=record;
    const card=node('article');card.className='cw-decision-card';
    const title=node('h4','Request #'+requestNumber(id));title.id='cw-decision-title-'+id;title.tabIndex=-1;
    const ask=node('p','Question: '+record.question);ask.id='cw-decision-question-'+id;
    card.append(title,ask,node('p','Task #'+number(taskId)+' at request: '+record.taskTitle),node('p','Task owner at request: '+record.taskOwner),
      node('p','Requested decision owner: '+record.decisionOwner),node('p','Recommend: '+record.recommendation),
      node('p','Alternatives: '+(record.alternatives||'Not recorded')),node('p','Due date: '+(record.dueDate?record.dueDate+' (date only)':'Not recorded')));
    const label=status==='pending'?(fresh==='current'?'Pending · operator recorded':'Pending · stale or missing task; no current decision implied'):
      status==='answer-recorded'?'Answer recorded · unverified, not approval':'Withdrawn · operator recorded';
    card.append(node('p',label));
    const taskLabel={open:'Open · not reported done',blocked:'Blocked · operator recorded',done:'Done · operator recorded, not proof'}[record.taskStatus]??'Missing from this session';
    card.append(node('p','Current task record: '+taskLabel));
    if(timing)card.append(node('p',timing+' (device date at last render; not a verified deadline).'));
    if(status!=='pending'&&fresh!=='current')card.append(node('p','The task changed or is missing since this request. This local record is historical.'));
    if(record.taskExists){
      const open=button('Open task #'+number(taskId));open.setAttribute('aria-describedby',ask.id);
      bind(open,'click',()=>{
        if(!checkedTasks(readTasks())?.has(taskId)||!openTask(taskId)){render();error('missing-task');}
      });
      card.append(open,node('p','Open the task to see its recorded status, next action and any unverified evidence link.'));
    }
    if(status==='answer-recorded'){
      const detail=node('details');detail.append(node('summary','Show reported answer and unverified source'),
        node('p','Reported answer: '+record.answer),node('p','Source note (operator recorded): '+record.sourceNote),
        node('p','Unverified source link: '+(record.sourceUrl||'Not recorded')),
        node('p','This is not verified approval, delivery or a task update.'));
      card.append(detail);return card;
    }
    if(status==='withdrawn'){
      const detail=node('details');detail.append(node('summary','Show withdrawal note'),node('p',record.withdrawNote));card.append(detail);return card;
    }
    if(fresh==='current'){
      const prepare=button('Prepare request note'),clear=button('Clear request note');clear.hidden=true;
      const outputLabel=node('label','Review and copy this request manually ');
      const output=node('textarea');output.name='decision-packet';output.readOnly=true;output.rows=8;output.autocomplete='off';
      outputLabel.append(output);outputLabel.hidden=true;
      const clearPacket=()=>{output.value='';outputLabel.hidden=true;clear.hidden=true;};
      bind(prepare,'click',()=>{
        const current=showCurrent(id,version);if(!current)return;
        const packet=formatDecisionRequest(current);
        if(!packet){clearPacket();error('stale-task');return;}
        output.value=packet;outputLabel.hidden=false;clear.hidden=false;output.focus();
        // Start at the first line for review; never automatically select or copy.
        output.setSelectionRange?.(0,0);output.scrollTop=0;
        setText(message,'Prepared locally only. Review before copying manually; web links in selected text are omitted.');
      });
      bind(clear,'click',clearPacket);keepMeetingFocusVisible(output,()=>disposed);
      const copyActions=node('div');copyActions.className='cw-decision-actions';copyActions.append(prepare,clear);
      card.append(copyActions,outputLabel);
      const answerDetail=node('details');const answerSummary=node('summary','Record reported answer');answerDetail.append(answerSummary);
      const answerForm=node('form');answerForm.autocomplete='off';
      const answer=input('Reported answer (up to 800 characters)','decision-answer',{area:true,required:true});
      const source=input('Source note / where you saw it (up to 600 characters)','decision-source-note',{area:true,required:true});
      const url=input('Optional unverified plain HTTPS source link','decision-source-url',{type:'url'});
      const save=button('Record answer (unverified)','submit');
      answerForm.append(answer.box,source.box,url.box,save);
      answerDetail.append(node('p','Record what was reported, not whether it is authorized. Nothing is executed.'),answerForm);
      const expired=bind(answerForm,'submit',e=>{
        e.preventDefault();
        const current=showCurrent(id,version);if(!current)return;
        const result=store.recordAnswer(readTasks(),id,version,{answer:answer.control.value,sourceNote:source.control.value,sourceUrl:url.control.value});
        if(!result.ok){error(result.code);return;}
        render();setText(message,'Answer recorded locally, unverified. No approval, task or handoff state was changed.');
      });
      for(const control of [answerSummary,answer.control,source.control,url.control,save])keepMeetingFocusVisible(control,expired);
      card.append(answerDetail);
    }else card.append(node('p','The task version no longer matches the request. Withdraw this request and create a new one from the current task if needed; copying and answer recording are unavailable.'));
    const withdrawDetail=node('details'),withdrawSummary=node('summary','Withdraw request');
    const withdrawForm=node('form');withdrawForm.autocomplete='off';
    const why=input('Withdrawal reason (up to 600 characters)','decision-withdraw-note',{area:true,required:true});
    const withdraw=button('Record withdrawal','submit');withdrawForm.append(why.box,withdraw);
    withdrawDetail.append(withdrawSummary,withdrawForm);card.append(withdrawDetail);
    const expired=bind(withdrawForm,'submit',e=>{
      e.preventDefault();
      const result=store.withdraw(id,version,why.control.value);
      if(!result.ok){error(result.code);return;}
      render();setText(message,'Request withdrawn locally. The task and its recorded status were not changed.');
    });
    for(const control of [withdrawSummary,why.control,withdraw])keepMeetingFocusVisible(control,expired);
    return card;
  }
  function render(focusId){
    if(disposed)return;
    const previous=choices.get(taskChoice.value);
    clearRows();clearSelect();
    const snapshot=store.read(readTasks());
    const first=node('option','Choose an unfinished task');first.value='';taskChoice.append(first);
    if(!snapshot.ok){taskChoice.disabled=add.disabled=true;stale.hidden=true;stale.open=false;setText(staleHeading,'Stale or missing task requests');setText(totals,'Decision queue unavailable.');error(snapshot.code);return;}
    for(const task of snapshot.choices){
      const option=node('option','#'+number(task.id)+' · '+task.title+' · Owner: '+task.owner);option.value=task.id;
      choices.set(task.id,task);taskChoice.append(option);
    }
    taskChoice.value='';
    if(previous&&choices.get(previous.id)?.version===previous.version)taskChoice.value=previous.id;
    else if(previous)setText(message,'The selected task changed or has a pending request. Choose a current task again.');
    taskChoice.disabled=!choices.size;add.disabled=!choices.size;
    const c=snapshot.counts;
    setText(totals,c.pendingCurrent+' pending · '+c.pendingStale+' pending (stale/missing task) · '+c.answerRecorded+' answer'+(c.answerRecorded===1?'':'s')+' recorded (unverified) · '+c.withdrawn+' withdrawn');
    const ordered=orderDecisionRows(snapshot.rows,localDate());
    if(!ordered){taskChoice.disabled=add.disabled=true;clearSelect();stale.hidden=true;stale.open=false;setText(staleHeading,'Stale or missing task requests');setText(totals,'Decision queue unavailable.');return;}
    setText(staleHeading,'Stale or missing task requests ('+c.pendingStale+')');
    stale.hidden=!c.pendingStale;
    if(stale.hidden)stale.open=false;
    let focusTarget;
    for(const {record,timing} of ordered.current){
      const card=renderRecord(record,timing);pendingRows.append(card);
      if(focusId===record.id)focusTarget=card.children[0];
    }
    for(const record of ordered.stale)staleRows.append(renderRecord(record));
    for(const record of ordered.history)historyRows.append(renderRecord(record));
    if(!c.pendingCurrent)pendingRows.append(node('p','No current pending decision requests.'));
    if(!c.pendingStale)staleRows.append(node('p','No stale or missing task requests.'));
    if(!c.answerRecorded&&!c.withdrawn)historyRows.append(node('p','No answers or withdrawals recorded.'));
    // Focus only after every priority row is attached, preserving final layout.
    focusTarget?.focus();
  }
  function createRequest(event){
    event.preventDefault();if(disposed)return;
    const task=choices.get(taskChoice.value);
    if(!task){error('missing-task');return;}
    const result=store.create(readTasks(),{taskId:task.id,taskVersion:task.version,decisionOwner:owner.control.value,question:question.control.value,
      recommendation:recommendation.control.value,alternatives:alternatives.control.value,dueDate:due.control.value});
    if(!result.ok){error(result.code);return;}
    resetForm();composer.open=false;render(result.id);setText(message,'Decision request recorded locally. Nothing was sent or approved.');
  }
  requestForm.addEventListener('submit',createRequest);
  function hide(){
    if(disposed)return;
    resetForm();clearSelect();clearRows();setText(message,'');setText(totals,'');
    taskChoice.disabled=add.disabled=true;composer.open=false;stale.open=false;stale.hidden=true;setText(staleHeading,'Stale or missing task requests');history.open=false;
  }
  return {render,hide,dispose(){
    if(disposed)return;hide();disposed=true;store.dispose();requestForm.removeEventListener('submit',createRequest);
    taskChoice.disabled=add.disabled=true;for(const {control} of fields)control.disabled=true;
  }};
}
