import {parseTaskImport,maxImportChars} from './task-import.mjs';
import {clearRenderedMeetingText} from './private-meetings.mjs';
import {keepMeetingFocusVisible} from './meeting-followup.mjs';

const messages={
  size:'Paste no more than 300,000 characters.',
  lines:'Use at most 200 task rows and 201 physical lines, including any header or blank lines.',
  empty:'Paste at least one task.',
  columns:'Use exactly seven tab-separated columns, including empty optional cells.',
  row:'Status must be open or waiting; unsupported control characters are not accepted.',
  'invalid-reconciliation-row':'Use a valid short task ID and an open/waiting state.',
  'duplicate-reconciliation-row':'This ID appears more than once in the update list.',
  'reconciliation-not-found':'No current task has this exact ID. Reconciliation does not create tasks.',
  'reconciliation-ambiguous':'More than one current task has this ID. Resolve the ambiguity first.',
  'reconciliation-identity-mismatch':'Task title, current owner or done condition differs from the current record. Check the ID and exact current details.',
  'task-done':'Task is already done. Reopen separately before changing it.',
  'handoff-pending':'A handoff is pending. Record its decision separately before changing the plan.',
  'invalid-due-date':'Use a real YYYY-MM-DD date or leave it blank.',
  'invalid-next-action':'Next action must be at most 300 characters.',
  'waiting-needs-action':'A waiting task needs a next unblock step.',
};
const describeState=state=>state==='blocked'?'Waiting':'Open';
const dueText=value=>value||'Not recorded';
const actionText=value=>value||'Not recorded';
export function mountTaskReconcile(root,doc,inbox,onCommit){
  const node=(tag,text)=>{const el=doc.createElement(tag);if(text!==undefined)el.textContent=text;return el;};
  const detail=node('details');detail.className='cw-task-reconcile';
  const summary=node('summary','Reconcile recorded task plans');
  const help=node('p','Paste the same seven tab-separated columns as Import task list (Task ID, Task, Owner, Done when, Due date, Status, Next action). Use the exact short ID displayed on the current card, and its exact title, current owner and single-line done condition. Only due date, open/waiting status and next action can change. A blank date or next action clears that field; waiting requires an unblock step. Updates clear prior local activity reports for changed rows, not actual agent activity. No tasks, evidence, completion or handoff decisions are imported. Use non-sensitive text only.');
  const form=node('form');form.autocomplete='off';
  const label=node('label','Paste task updates ');
  const input=node('textarea');input.name='task-reconcile-input';input.rows=6;input.autocomplete='off';
  input.placeholder='Task ID\tTask\tOwner\tDone when\tDue date\tStatus\tNext action\nexample-1\tReview example\tReviewer\tReview recorded\t2027-01-02\twaiting\tAwait reviewer';
  label.append(input);
  const review=node('button','Review task updates');review.type='submit';
  const clear=node('button','Clear task updates');clear.type='button';
  const actions=node('div');actions.className='cw-task-reconcile-actions';actions.append(review,clear);form.append(label,actions);
  const status=node('p');status.setAttribute('role','status');
  const preview=node('div');preview.hidden=true;
  const totals=node('p');totals.id='cw-task-reconcile-total';totals.setAttribute('aria-live','polite');
  const rows=node('ol'),errors=node('ul');
  const confirm=node('button','Confirm task updates');confirm.type='button';confirm.disabled=true;confirm.setAttribute('aria-describedby',totals.id);
  preview.append(totals,node('h4','Review proposed changes'),rows,node('h4','Rows to fix'),errors,confirm);
  detail.append(summary,help,form,status,preview);root.append(detail);
  let disposed=false,reviewed;
  for(const control of [summary,input,review,clear,confirm])keepMeetingFocusVisible(control,()=>disposed);
  function setText(n,text){if(n.textContent!==text){clearRenderedMeetingText(n);n.textContent=text;}}
  function clearReview(message=''){
    reviewed=undefined;confirm.disabled=true;preview.hidden=true;
    clearRenderedMeetingText(rows);clearRenderedMeetingText(errors);
    rows.replaceChildren();errors.replaceChildren();setText(totals,'');setText(status,message);
  }
  function evaluate(source){
    const parse=parseTaskImport(source);
    if(!parse.ok)return {parse};
    const checked=parse.plans.length?inbox.previewReconciliation(parse.plans):null;
    return {parse,checked,ready:!parse.issues.length&&checked?.ready===true};
  }
  function reviewDraft(e){
    e.preventDefault();if(disposed)return;
    clearReview();
    const source=input.value,{parse,checked,ready}=evaluate(source);
    if(!parse.ok){setText(status,messages[parse.code]+' Nothing changed.');return;}
    const changed=checked?.rows?.filter(row=>row.changed).length??0;
    const unchanged=(checked?.rows?.length??0)-changed;
    const issues=parse.issues.length+(checked?.issues?.length??0);
    setText(totals,changed+' to update · '+unchanged+' unchanged · '+issues+' rows to fix');
    for(const issue of parse.issues)errors.append(node('li','Row '+issue.line+': '+messages[issue.code]));
    for(const issue of checked?.issues??[])errors.append(node('li','Row '+parse.sourceLines[issue.row-1]+': '+(messages[issue.code]??'Invalid task update.')));
    for(const row of checked?.rows??[]){
      const li=node('li');li.className='cw-task-reconcile-row';
      li.append(node('strong','Row '+parse.sourceLines[row.row-1]+': '+row.title),
        node('p','ID: '+row.key+' · Current owner: '+row.owner),node('p','Done when (unchanged): '+row.doneWhen));
      if(row.changed){
        for(const [key,label,format] of [['status','Status',describeState],['dueDate','Due',dueText],['nextAction','Next action',actionText]]){
          if(row.before[key]===row.after[key])continue;
          const change=node('p',label+':');
          change.append(node('span',' Before: '+format(row.before[key])),node('span',' After: '+format(row.after[key])));
          li.append(change);
        }
      }else li.append(node('p','No changes.'));
      rows.append(li);
    }
    if(!checked?.rows?.length)rows.append(node('li','No valid matching plans.'));
    if(!issues)errors.append(node('li','No rows to fix.'));
    preview.hidden=false;confirm.disabled=!ready;
    if(ready)reviewed={source,snapshot:inbox.importSnapshot()};
    setText(status,ready?'Reviewed only. Confirm to apply all changed rows together.':
      issues?'Fix the list and review again. Nothing changed.':'No updates to apply. Nothing changed.');
  }
  function changed(){if(!disposed)clearReview(input.value.length>maxImportChars?'Pasted list is too large. Nothing changed.':'List changed. Review again before confirming.');}
  function clearDraft(){if(!disposed){input.value='';clearReview('Pasted updates and review cleared.');}}
  function confirmDraft(){
    if(disposed||!reviewed||confirm.disabled)return;
    if(input.value!==reviewed.source||inbox.importSnapshot()!==reviewed.snapshot){
      clearReview('List or work inbox changed. Review again. Nothing changed.');return;
    }
    const {parse,ready}=evaluate(input.value);
    if(!ready){clearReview('Updates are not ready. Review again. Nothing changed.');return;}
    const result=inbox.reconcilePlans(parse.plans,reviewed.snapshot);
    if(!result.ok){clearReview('Updates were not applied. Review again. Nothing changed.');return;}
    input.value='';clearReview('Updated '+result.count+' recorded task plans. No completion, acceptance, or agent activity was imported.');
    onCommit(result.ids);input.focus();
  }
  form.addEventListener('submit',reviewDraft);input.addEventListener('input',changed);input.addEventListener('change',changed);
  clear.addEventListener('click',clearDraft);confirm.addEventListener('click',confirmDraft);
  return {
    invalidate(){if(!disposed&&reviewed&&inbox.importSnapshot()!==reviewed.snapshot)clearReview('Work inbox changed. Review the updates again.');},
    dispose(){if(disposed)return;disposed=true;input.value='';clearReview();detail.open=false;
      form.removeEventListener('submit',reviewDraft);input.removeEventListener('input',changed);input.removeEventListener('change',changed);
      clear.removeEventListener('click',clearDraft);confirm.removeEventListener('click',confirmDraft);input.disabled=review.disabled=clear.disabled=confirm.disabled=true;}
  };
}
