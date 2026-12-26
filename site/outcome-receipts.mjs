// Session-only receipt view. No link is fetched or copied into another view.
import {outcomeKinds,maxOutcomeReceipts} from './work-inbox.mjs';
import {keepMeetingFocusVisible} from './meeting-followup.mjs';
const names={review:'Review',merge:'Merge',release:'Release'};
const failure={
  'no-pending-handoff':'This handoff is no longer pending. Reopen the current task.',
  'stale-version':'The task changed. Reopen the current task before recording a receipt.',
  'outcome-limit':'Receipt limit reached for this task (12).',
  'invalid-outcome-kind':'Choose review, merge or release.',
  'invalid-outcome-link':'Enter a plain HTTPS link without credentials, query or fragment.',
  'invalid-outcome-note':'Use a note of at most 300 characters, with no unsupported control characters.',
  'duplicate-outcome':'This receipt type and link are already recorded on the task.',
};
function scrub(node){
  if(node.nodeType===3){node.data='';return;}
  for(const child of Array.from(node.childNodes??node.children??[]))scrub(child);
  node.textContent='';
}
export function mountOutcomeReceipts(task,doc,{node,button,record,open=false}){
  let active=true;
  const links=[];
  const details=node('details');details.className='cw-outcome-receipts';details.open=open;
  const summary=node('summary','Outcome receipts ('+task.outcomeReceipts.length+' · unverified)');
  const body=node('div');body.className='cw-outcome-receipts-body';
  body.append(node('p','Operator-recorded observations only. Review is not merge; merge is not release. Receipts do not satisfy the completion criterion, change status, accept a handoff or verify a real event.'));
  const list=node('ul');
  for(const receipt of task.outcomeReceipts){
    const li=node('li');
    const heading=node('strong',names[receipt.kind]+' receipt · link unverified');
    const link=node('a',receipt.url);link.href=receipt.url;link.target='_blank';link.rel='noopener noreferrer';link.referrerPolicy='no-referrer';
    link.addEventListener('click',event=>{if(!active)event.preventDefault();});
    links.push(link);
    li.append(heading,link);
    if(receipt.note){const note=node('p',receipt.note);note.dir='auto';li.append(note);}
    list.append(li);
  }
  if(task.outcomeReceipts.length)body.append(list);
  else body.append(node('p','No outcome receipts recorded for this task.'));
  let kind,url,note,notice;
  const controls=[summary,...links];
  if(task.handoff&&task.outcomeReceipts.length<maxOutcomeReceipts){
    const form=node('form');form.autocomplete='off';
    const kindLabel=node('label','Receipt type ');
    kind=node('select');kind.name='outcome-kind';kind.required=true;
    for(const [value,caption] of [['','Choose a type'],...outcomeKinds.map(k=>[k,names[k]])]){
      const option=node('option',caption);option.value=value;kind.append(option);
    }
    kind.value='';kindLabel.append(kind);
    const urlLabel=node('label','Evidence link (plain HTTPS, no secrets, query or fragment) ');
    url=node('input');url.name='outcome-url';url.type='url';url.required=true;url.maxLength=2048;url.autocomplete='off';urlLabel.append(url);
    const noteLabel=node('label','Optional note (300 characters) ');
    note=node('textarea');note.name='outcome-note';note.maxLength=300;note.rows=3;note.autocomplete='off';noteLabel.append(note);
    const submit=node('button','Record outcome receipt');submit.type='submit';
    notice=node('p');notice.setAttribute('role','status');
    form.addEventListener('submit',event=>{
      event.preventDefault();if(!active)return;
      const result=record({kind:kind.value,url:url.value,note:note.value});
      if(!result?.ok)notice.textContent=failure[result?.code]??'Receipt was not recorded. Reopen the current task.';
    });
    form.append(kindLabel,urlLabel,noteLabel,submit,notice);body.append(form);
    controls.push(kind,url,note,submit);
  }else if(task.handoff)body.append(node('p','The 12-receipt limit for this task has been reached.'));
  else body.append(node('p','Recorded receipts stay with this task. New receipts can be recorded while a handoff is pending.'));
  details.append(summary,body);
  for(const control of controls)keepMeetingFocusVisible(control,()=>!active);
  return {details,summary,dispose(){
    if(!active)return;active=false;
    if(kind)kind.value=url.value=note.value='';
    for(const link of links){if(link.removeAttribute)link.removeAttribute('href');else link.href='';}
    scrub(details);
  }};
}
