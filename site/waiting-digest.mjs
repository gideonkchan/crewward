import {keepWorkloadDisclosureFocusVisible} from './owner-workload.mjs';

const absent=value=>typeof value!=='string'||!value.trim();
const display=value=>absent(value)?'Not recorded':value;
// Exclude direct link text as well as unreferenced evidence/transcript fields.
// This is not a secret scanner: the operator still reviews their selected text.
const redact=value=>display(value).replace(/(?:\b(?:https?:\/\/|www\.)|(?<![\w:/])\/\/)[^\s]+/giu,'[link omitted]');
const project=task=>({id:task.id,version:task.version,title:task.title,owner:task.owner,
  nextAction:task.nextAction,dueDate:task.dueDate,recipient:task.handoff?.to??null});
export function waitingDigestRows(tasks){
  const blocked=[],handoffs=[];
  for(const task of tasks){
    if(task.status==='blocked')blocked.push(project(task));
    if(task.status!=='done'&&task.handoff)handoffs.push({id:task.id,title:task.title,owner:task.owner,
      recipient:task.handoff.to,waiting:task.status==='blocked'});
  }
  return {blocked,handoffs};
}
export function missingWaitingDetails(row){
  return [absent(row.owner)&&'owner',absent(row.nextAction)&&'next action / unblock step',
    absent(row.dueDate)&&'due date'].filter(Boolean);
}
export function formatWaitingDigest(rows,selected){
  const chosen=rows.filter(row=>selected.get(row.id)===row.version);
  if(!chosen.length)return '';
  return ['Waiting tasks for review (from your notes; activity and ownership are not live verified).',
    'Selected '+chosen.length+' blocked task'+(chosen.length===1?'':'s')+'. Ready work and other handoffs are excluded.',
    ...chosen.map((row,i)=>[
      (i+1)+'. '+redact(row.title),
      'Recorded owner: '+redact(row.owner),
      'Recorded next action / unblock step: '+redact(row.nextAction),
      'Recorded due date: '+redact(row.dueDate)+(absent(row.dueDate)?'':' (date only; no exact time recorded)'),
      ...(row.recipient?[('Pending handoff to: '+redact(row.recipient)+'. Recorded owner is unchanged until acceptance is recorded.')]:[]),
      ...(missingWaitingDetails(row).length?['Missing details: '+missingWaitingDetails(row).join(', ')+'.']:[]),
    ].join('\n')),
    'Please confirm or correct missing details and the next unblock step. This is a prepared note, not an agent instruction or a sent message.'
  ].join('\n\n');
}

function scrub(node){
  for(const child of Array.from(node.childNodes??node.children??[]))scrub(child);
  if(node.nodeType===3){node.data='';return;}
  if(node.tagName==='INPUT'||node.tag==='input'){node.value='';node.checked=false;node.setAttribute('aria-label','');}
  if(node.tagName==='TEXTAREA'||node.tag==='textarea')node.value='';
  node.textContent='';
}

function setText(node,text){
  if(node.textContent===text)return;
  for(const child of Array.from(node.childNodes??[]))if(child.nodeType===3)child.data='';
  node.textContent=text;
}

export function mountWaitingDigest(root,doc){
  const node=(tag,text)=>{const el=doc.createElement(tag);if(text!==undefined)el.textContent=text;return el;};
  const details=node('details'),heading=node('summary','Waiting and escalation digest');
  // Local spacing leaves room for the desk's 3px outline + 4px offset.
  // Do not change shared desk styling or native disclosure/checkbox semantics.
  details.style.paddingInline='8px';details.style.minInlineSize='0';
  heading.style.marginBlockEnd='12px';
  const info=node('p','Only blocked tasks you select appear in the prepared note. Ready work and other handoffs are excluded. These are tasks you wrote down in this session, not verified agent activity or blame.');
  const counts=node('p');counts.setAttribute('aria-live','polite');
  const blockedList=node('ul'),handoffList=node('ul'),handoffHeading=node('h4','Pending handoffs (separate indicator)');
  const handoffNote=node('p','A proposed handoff is not proof of waiting or active work. The recorded owner is unchanged until acceptance is recorded.');
  const selectedCount=node('p');selectedCount.setAttribute('aria-live','polite');
  const feedback=node('p');feedback.setAttribute('role','status');
  const prepare=node('button','Prepare waiting digest');prepare.type='button';
  const clear=node('button','Clear selection and digest');clear.type='button';
  const review=node('div');review.hidden=true;
  const label=node('label'),labelText=node('span','Review and copy this waiting digest manually');
  label.style.display='grid';label.style.gap='12px';label.style.minInlineSize='0';
  label.style.paddingInline='8px';label.style.paddingBlockEnd='8px';
  const preview=node('textarea');preview.readOnly=true;preview.autocomplete='off';preview.rows=9;
  preview.style.display='block';preview.style.width='100%';preview.style.minInlineSize='0';preview.style.resize='vertical';
  preview.style.scrollMarginBlockStart='var(--cw-focus-scroll-start, 8px)';preview.style.scrollMarginBlockEnd=preview.style.scrollMarginInline='8px';label.append(labelText,preview);
  const warning=node('p','Nothing is sent or copied automatically. Check every line before relaying it to your lead or Chief Advisor. Evidence links and meeting transcripts are not included; explicit http/https, www and scheme-relative web links in selected text are omitted. Do not share private details.');
  review.append(label,warning);
  const actions=node('div');actions.style.display='flex';actions.style.flexWrap='wrap';actions.style.gap='16px';
  actions.style.padding='8px';actions.style.minInlineSize='0';
  for(const b of [prepare,clear]){b.style.margin='0';b.style.scrollMarginBlockStart='var(--cw-focus-scroll-start, 8px)';b.style.scrollMarginBlockEnd=b.style.scrollMarginInline='8px';}
  actions.append(prepare,clear);
  details.append(heading,info,counts,blockedList,handoffHeading,handoffNote,handoffList,selectedCount,actions,feedback,review);
  root.append(details);
  let disposed=false,revision=0,signature,rows={blocked:[],handoffs:[]};
  let checks=[];
  function unbindChecks(){
    for(const {check,change} of checks)check.removeEventListener?.('change',change);
    checks=[];
  }
  const selected=new Map();
  const cancelFocus=keepWorkloadDisclosureFocusVisible(heading,()=>disposed);
  function clearPreview(message=''){
    preview.value='';review.hidden=true;setText(feedback,message);
  }
  function updateCount(){
    setText(selectedCount,'Selected blocked tasks: '+selected.size);
    prepare.disabled=selected.size===0;
    clear.disabled=selected.size===0;
  }
  function clearRows(list){
    for(const child of Array.from(list.childNodes??list.children??[]))scrub(child);
    list.replaceChildren();
  }
  prepare.addEventListener('click',()=>{
    if(disposed||!selected.size)return;
    const text=formatWaitingDigest(rows.blocked,selected);
    if(!text){clearPreview('No current blocked tasks selected.');return;}
    preview.value=text;review.hidden=false;
    setText(feedback,'Prepared only. Review and copy it manually if appropriate.');
    preview.focus();
  });
  clear.addEventListener('click',()=>{
    if(disposed)return;
    selected.clear();for(const {check} of checks)check.checked=false;
    clearPreview('Selection and prepared note cleared.');updateCount();
  });
  return {
    render(tasks){
      if(disposed)return;
      const next=waitingDigestRows(tasks),nextSignature=JSON.stringify(next);
      if(signature===nextSignature)return;
      const prepared=Boolean(preview.value),hadSelection=selected.size;
      signature=nextSignature;rows=next;
      revision++;
      const priorSelected=new Map(selected);selected.clear();
      for(const row of next.blocked)if(priorSelected.get(row.id)===row.version)selected.set(row.id,row.version);
      clearPreview(prepared||hadSelection?'Task records changed. Review the selection and prepare again.':'');
      unbindChecks();clearRows(blockedList);clearRows(handoffList);
      setText(counts,next.blocked.length+' blocked · '+next.handoffs.length+' pending handoffs (separate; may overlap).');
      if(!next.blocked.length) blockedList.append(node('li','No blocked tasks are recorded in this session.'));
      for(const [index,row] of next.blocked.entries()){
        const li=node('li'),choice=node('label'),check=node('input');check.type='checkbox';check.checked=selected.has(row.id);
        choice.style.display='grid';choice.style.gridTemplateColumns='max-content minmax(0, 1fr)';
        choice.style.alignItems='start';choice.style.columnGap='12px';choice.style.padding='8px';choice.style.minInlineSize='0';
        check.style.margin='0';check.style.scrollMarginBlockStart='var(--cw-focus-scroll-start, 8px)';check.style.scrollMarginBlockEnd=check.style.scrollMarginInline='8px';
        check.setAttribute('aria-label','Include blocked task '+(index+1)+': '+display(row.title)+' (recorded owner: '+display(row.owner)+')');
        const mountedRevision=revision;
        const change=()=>{
          if(disposed||revision!==mountedRevision)return;
          if(check.checked)selected.set(row.id,row.version);else selected.delete(row.id);
          clearPreview('Selection changed. Prepare again.');updateCount();
        };
        check.addEventListener('change',change);
        choice.append(check,node('span',' Include '+display(row.title)));
        li.append(choice,node('p','Recorded owner: '+display(row.owner)),
          node('p','Recorded next action / unblock step: '+display(row.nextAction)),
          node('p','Recorded due date: '+display(row.dueDate)+(absent(row.dueDate)?'':' (date only)')));
        const missing=missingWaitingDetails(row);
        if(missing.length)li.append(node('p','Missing details: '+missing.join(', ')+'.'));
        if(row.recipient)li.append(node('p','Pending handoff to: '+row.recipient+' (recorded owner unchanged).'));
        checks.push({check,change});blockedList.append(li);
      }
      if(!next.handoffs.length)handoffList.append(node('li','No pending handoffs recorded.'));
      for(const row of next.handoffs)
        handoffList.append(node('li',display(row.title)+' · '+(row.waiting?'Blocked · ':'Not recorded as blocked · ')+
          'Recorded owner: '+display(row.owner)+' · Proposed recipient: '+display(row.recipient)));
      updateCount();
    },
    dispose(){
      if(disposed)return;
      disposed=true;revision++;cancelFocus();selected.clear();rows={blocked:[],handoffs:[]};signature=undefined;unbindChecks();
      clearPreview();clearRows(blockedList);clearRows(handoffList);scrub(counts);scrub(selectedCount);scrub(feedback);
      details.open=false;
    },
  };
}
