import {clearRenderedMeetingText} from './private-meetings.mjs';
import {keepMeetingFocusVisible} from './meeting-followup.mjs';

export const maxImportChars=300000;
export const maxImportLines=201;
const header=['Task ID','Task','Owner','Done when','Due date','Status','Next action'];

export function parseTaskImport(raw) {
  if(typeof raw!=='string'||raw.length>maxImportChars)return {ok:false,code:'size'};
  const lines=raw.split(/\r\n|\n/u);
  // A spreadsheet clipboard often ends the last physical row with a newline.
  if(lines.at(-1)===''&&lines.length>1)lines.pop();
  if(lines.length>maxImportLines)return {ok:false,code:'lines'};
  const nonempty=lines.map((text,i)=>({text,line:i+1})).filter(x=>x.text.trim());
  if(!nonempty.length)return {ok:false,code:'empty'};
  if(nonempty[0].text===header.join('\t'))nonempty.shift();
  if(!nonempty.length||nonempty.length>200)return {ok:false,code:nonempty.length?'lines':'empty'};
  const plans=[],sourceLines=[],issues=[];
  for(const {text,line} of nonempty){
    const cols=text.split('\t');
    if(cols.length!==7){issues.push({line,code:'columns'});continue;}
    const [key,title,owner,doneWhen,dueDate,state,nextAction]=cols.map(x=>x.trim());
    // Do not normalize invalid control characters away by trimming. Only
    // horizontal separators are structural; all other controls are invalid.
    if(cols.some(x=>/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(x))||
        !['open','waiting'].includes(state)){
      issues.push({line,code:'row'});continue;
    }
    plans.push({key,title,owner,doneWhen,dueDate,status:state==='waiting'?'blocked':'open',nextAction});
    sourceLines.push(line);
  }
  return {ok:true,plans,sourceLines,issues};
}
const parseMessages={size:'Paste no more than 300,000 characters.',lines:'Use at most 200 task rows and 201 physical lines, including any header or blank lines.',empty:'Paste at least one task.',columns:'Use exactly seven tab-separated columns, including empty optional cells.',row:'Status must be open or waiting; unsupported control characters are not accepted.'};
const domainMessages={'invalid-import-row':'Use a valid task ID (letters, numbers, #, slash, dot, underscore or hyphen) and an open/waiting state.',
  'invalid-task':'Enter a task title, owner and done condition within the limits.', 'invalid-due-date':'Use a real YYYY-MM-DD date or leave it blank.',
  'waiting-needs-action':'A waiting task needs a next unblock step.', 'duplicate-import':'The ID or title/owner matches another recorded or pasted task.'};
export function mountTaskImport(root,doc,inbox,onCommit){
  const node=(tag,text)=>{const n=doc.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
  const detail=node('details');detail.className='cw-task-import';
  const summary=node('summary','Import existing tasks in bulk');
  const note=node('p','Paste seven tab-separated spreadsheet columns: Task ID, Task, Owner, Done when, Due date, Status, Next action. One task per line; the exact header is optional. Use open or waiting (waiting needs an unblock step); leave the date or open task’s next action blank if unknown. Use non-sensitive text only. The import creates local task plans, not live activity, handoffs or evidence. Nothing is sent.');
  const form=node('form');form.autocomplete='off';
  const box=node('label','Paste task list ');
  const input=node('textarea');input.name='task-import-input';input.rows=6;input.autocomplete='off';
  input.placeholder=header.join('\t')+'\nexample-1\tReview example\tReviewer\tReview recorded\t2027-01-02\topen\tCheck proof';
  box.append(input);const review=node('button','Review task import');review.type='submit';
  const clear=node('button','Clear task import');clear.type='button';
  const actions=node('div');actions.className='cw-task-import-actions';actions.append(review,clear);form.append(box,actions);
  const status=node('p');status.setAttribute('role','status');
  const preview=node('div');preview.hidden=true;
  const totals=node('p');totals.id='cw-task-import-total';totals.setAttribute('aria-live','polite');
  const rows=node('ol'),errors=node('ul');
  const confirm=node('button','Confirm task import');confirm.type='button';confirm.disabled=true;confirm.setAttribute('aria-describedby',totals.id);
  preview.append(totals,node('h4','Review task plans'),rows,node('h4','Rows to fix'),errors,confirm);
  detail.append(summary,note,form,status,preview);root.append(detail);
  let disposed=false,reviewed;
  for(const control of [summary,input,review,clear,confirm])keepMeetingFocusVisible(control,()=>disposed);
  function setText(n,text){if(n.textContent!==text){clearRenderedMeetingText(n);n.textContent=text;}}
  function clearReview(message=''){
    reviewed=undefined;confirm.disabled=true;preview.hidden=true;
    clearRenderedMeetingText(rows);clearRenderedMeetingText(errors);
    rows.replaceChildren();errors.replaceChildren();setText(totals,'');setText(status,message);
  }
  function evaluate(source) {
    const parse=parseTaskImport(source);
    if(!parse.ok)return {parse};
    const checked=parse.plans.length?inbox.previewImport(parse.plans):null;
    return {parse,checked,ready:!parse.issues.length&&checked?.ready===true};
  }
  function reviewDraft(e){
    e.preventDefault();if(disposed)return;
    clearReview();const source=input.value,{parse,checked,ready}=evaluate(source);
    if(!parse.ok){setText(status,parseMessages[parse.code]+' Nothing was added.');return;}
    let issueCount=parse.issues.length+(checked?.issues?.length??0);
    setText(totals,(checked?.rows?.length??0)+' valid new tasks · '+issueCount+' rows to fix · '+(checked?.remaining??Math.max(0,200-inbox.list().length))+' places left'+(checked?.overflow?' · '+checked.overflow+' above capacity':''));
    for(const issue of parse.issues)errors.append(node('li','Row '+issue.line+': '+parseMessages[issue.code]));
    for(const issue of checked?.issues??[])errors.append(node('li','Row '+parse.sourceLines[issue.row-1]+': '+(domainMessages[issue.code]??'Invalid task.')));
    if(checked?.overflow)errors.append(node('li','The entire list must fit. Shorten it before reviewing again.'));
    for(const item of checked?.rows??[]){
      const li=node('li');li.className='cw-task-import-row';
      li.append(node('strong','Row '+parse.sourceLines[item.row-1]+': '+item.title),node('p','ID: '+item.key+' · Owner: '+item.owner),
        node('p','Done when: '+item.doneWhen),node('p','Status: '+(item.status==='blocked'?'Waiting':'Open')+' · Due: '+(item.dueDate||'Not recorded')),node('p','Next action: '+(item.nextAction||'Not recorded')));
      rows.append(li);
    }
    if(!checked?.rows?.length)rows.append(node('li','No valid new task plans.'));
    if(ready)errors.append(node('li','No rows to fix. Check all details before confirming.'));
    preview.hidden=false;confirm.disabled=!ready;
    if(ready)reviewed={source,snapshot:inbox.importSnapshot()};
    setText(status,ready?'Reviewed only. Confirm to add the entire list.':'Fix the list and review again. Nothing was added.');
  }
  function changed(){if(!disposed)clearReview(input.value.length>maxImportChars?'Pasted list is too large. Nothing was added.':'List changed. Review again before importing.');}
  function clearDraft(){if(!disposed){input.value='';clearReview('Pasted task list and review cleared.');}}
  function confirmDraft(){
    if(disposed||!reviewed||confirm.disabled)return;
    if(input.value!==reviewed.source||inbox.importSnapshot()!==reviewed.snapshot){clearReview('List or work inbox changed. Review again. Nothing was added.');return;}
    const {parse,ready}=evaluate(input.value);
    if(!ready){clearReview('Import is not ready. Nothing was added.');return;}
    const result=inbox.importPlans(parse.plans,reviewed.snapshot);
    if(!result.ok){clearReview('Import was not applied. Review again. Nothing was added.');return;}
    input.value='';clearReview('Recorded '+result.count+' task plans. No handoffs, active work or completion were imported.');
    onCommit();input.focus();
  }
  form.addEventListener('submit',reviewDraft);input.addEventListener('input',changed);input.addEventListener('change',changed);
  clear.addEventListener('click',clearDraft);confirm.addEventListener('click',confirmDraft);
  return {
    invalidate(){if(!disposed&&reviewed&&inbox.importSnapshot()!==reviewed.snapshot)clearReview('Work inbox changed. Review the list again.');},
    open({focusInput=true}={}){if(!disposed){detail.open=true;if(focusInput)input.focus();}},
    dispose(){if(disposed)return;disposed=true;input.value='';clearReview();detail.open=false;
      form.removeEventListener('submit',reviewDraft);input.removeEventListener('input',changed);input.removeEventListener('change',changed);
      clear.removeEventListener('click',clearDraft);confirm.removeEventListener('click',confirmDraft);input.disabled=review.disabled=clear.disabled=confirm.disabled=true;}
  };
}
