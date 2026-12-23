import {keepMeetingFocusVisible} from './meeting-followup.mjs';

// Prepared text only: no delivery, acceptance, identity or evidence verification.
export function formatHandoffPacket(task, {includeEvidence=false}={}) {
  if (!task?.handoff || !['open','blocked'].includes(task.status) ||
      task.owner !== task.handoff.from || task.owner === task.handoff.to) return null;
  const plain = (value,max) => typeof value==='string' && value.length<=max &&
    !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(value)
      ? value.replace(/\s+/gu,' ').trim() : '';
  const title=plain(task.title,160), owner=plain(task.owner,80), to=plain(task.handoff.to,80),
    criterion=plain(task.doneWhen,1000), next=plain(task.nextAction,300), note=plain(task.handoff.note,600);
  if(!title||!owner||!to||!criterion) return null;
  const lines=[
    'CrewWard • Handoff request (operator-recorded; not sent or accepted)',
    'Task: '+title,
    'Current owner: '+owner,
    'Proposed recipient: '+to,
    'Recorded task state: '+(task.status==='blocked'?'Waiting':'Open'),
    'Done when: '+criterion,
    'Next action / unblock step: '+(next||'Not recorded'),
    'Handoff note: '+(note||'Not recorded'),
  ];
  const date=task.dueDate;
  let validDate=false;
  if(typeof date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(date)&&!date.startsWith('0000-')){
    const parsed=new Date(date+'T00:00:00Z');
    if(Number.isFinite(+parsed)&&parsed.toISOString().slice(0,10)===date){
      validDate=true;
      lines.push('Recorded due date: '+date+' (date only; no exact UTC deadline recorded in task)');
    }
  }
  if(!validDate) lines.push('Recorded due date: Not recorded');
  let evidence;
  if(includeEvidence===true && typeof task.evidenceUrl==='string' && task.evidenceUrl.length<=2048 &&
    /^https:\/\//i.test(task.evidenceUrl)&&!/[\s\\?#]/u.test(task.evidenceUrl)){
    try{
      const u=new URL(task.evidenceUrl);
      if(u.hostname&&u.protocol==='https:'&&!u.username&&!u.password&&
          !task.evidenceUrl.slice(8).split('/')[0].includes('@')) evidence=u.href;
    }catch{}
  }
  lines.push(evidence?'Unverified evidence link: '+evidence:
    task.evidenceUrl?'Evidence link recorded; omitted from this packet.':'Evidence link: Not recorded');
  lines.push('Please confirm acceptance or return through the existing authorized channel. '+owner+
    ' remains responsible until acceptance is recorded. Acceptance is not completion.');
  return lines.join('\n');
}
export function mountHandoffPacket(task, {node,button}) {
  let active=true;
  const details=node('details');details.className='cw-handoff-packet';
  details.append(node('summary','Prepare handoff packet'));
  const body=node('div');body.className='cw-handoff-packet-body';
  body.append(node('p','Review before copying into the named recipient’s existing authorized conversation. Nothing is sent; no acceptance is inferred. Exclude private client data and secrets.'));
  const evidenceCheck=node('input');evidenceCheck.type='checkbox';evidenceCheck.autocomplete='off';
  evidenceCheck.name='handoff-packet-evidence';
  const choice=node('label');choice.append(evidenceCheck,node('span',' Include the unverified HTTPS evidence link (no query or fragment)'));
  choice.hidden=!task.evidenceUrl;body.append(choice);
  const output=node('textarea');output.name='handoff-packet';output.readOnly=true;output.rows=9;output.autocomplete='off';
  const label=node('label','Review and copy this packet ');label.append(output);label.hidden=true;
  const notice=node('p');notice.setAttribute('role','status');
  const prepare=button('Prepare packet',()=>{
    if(!active)return;
    const result=formatHandoffPacket(task,{includeEvidence:evidenceCheck.checked});
    output.value=result??'';label.hidden=clear.hidden=!result;
    notice.textContent=!result?'This handoff is unavailable. Reopen the current task.':
      evidenceCheck.checked&&!result.split('\n').some(line=>line.startsWith('Unverified evidence link: '))?'Prepared only; evidence link omitted for safety. Nothing was sent.':
      'Prepared only. Nothing was sent.';
    if(result){
      output.focus();
      // Start review at the first line, not the end of the generated text.
      output.setSelectionRange?.(0,0);output.scrollTop=0;
    }
  });
  function invalidate(){
    output.value='';label.hidden=clear.hidden=true;notice.textContent='';
  }
  const clear=button('Clear packet',()=>{
    if(!active)return;
    invalidate();evidenceCheck.checked=false;prepare.focus();
  });
  clear.hidden=true;
  evidenceCheck.addEventListener('change',()=>{if(active)invalidate();});
  body.append(prepare,notice,label,clear);
  for(const control of [details.children[0],evidenceCheck,prepare,output,clear])
    keepMeetingFocusVisible(control,()=>!active);
  details.append(body);
  return {details,dispose(){active=false;invalidate();evidenceCheck.checked=false;}};
}
