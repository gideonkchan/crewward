import {keepMeetingFocusVisible} from './meeting-followup.mjs';
import {clearRenderedMeetingText} from './private-meetings.mjs';

const MAX_TOPICS=12;
const statusLabel=t=>t.status==='blocked'?'Waiting':'Open';

// Only explicitly chosen titles and recorded states enter the draft.
export function prepareAgenda(topics) {
  if(!Array.isArray(topics)||!topics.length||topics.length>MAX_TOPICS)return '';
  return ['MEETING AGENDA DRAFT — NOT SENT OR ACCEPTED',
    'Operator-recorded unfinished topics. Confirm current status during the meeting.',
    ...topics.map((topic,i)=>(i+1)+'. '+topic.title+' — '+statusLabel(topic)+' (operator recorded)'),
    '', 'For each topic: confirm the blocker or next action, who will own it, and any deadline.',
    'No meeting, assignment, acceptance, or approval has been recorded by this draft.'].join('\n');
}

export function mountMeetingAgenda(root,doc) {
  const node=(tag,text)=>{const el=doc.createElement(tag);if(text!==undefined)el.textContent=text;return el;};
  const button=(name,fn)=>{const el=node('button',name);el.type='button';el.addEventListener('click',fn);return el;};
  const section=node('section');section.className='cw-agenda-prep';section.setAttribute('aria-label','Prepare a meeting agenda');
  const notice=node('p','Choose only non-sensitive task titles you want to discuss. Nothing is selected or sent automatically. The draft includes only selected titles and their recorded open or waiting state; task details, owner names, evidence and meeting notes are excluded.');
  const label=node('label','Unfinished task ');
  const choice=node('select');choice.name='agenda-task';choice.autocomplete='off';
  label.append(choice);
  const preview=node('p');preview.id='cw-agenda-choice-preview';preview.className='cw-agenda-choice-preview';preview.dir='auto';preview.setAttribute('role','status');
  choice.setAttribute('aria-describedby',preview.id);
  let available=new Map(),selected=new Map(),disposed=false;
  const add=button('Add chosen topic',event=>change(true,event));
  const remove=button('Remove chosen topic',event=>change(false,event));
  const clear=button('Clear agenda topics',event=>{
    if(disposed)return;
    selected.clear();clearDraft();showRows();status.textContent='Agenda topics cleared.';
    if(event?.detail===0&&!choice.disabled)choice.focus();
  });
  const status=node('p');status.setAttribute('role','status');
  const count=node('p');count.setAttribute('aria-live','polite');
  const rows=node('ol');
  const prepare=button('Prepare agenda draft',()=>{
    if(disposed||!selected.size)return;
    const topics=[...selected].map(([id,version])=>available.get(id)?.version===version?available.get(id):null);
    if(topics.some(t=>!t)){clearDraft();status.textContent='A topic changed. Choose it again before preparing.';return;}
    output.value=prepareAgenda(topics);review.hidden=!output.value;
    status.textContent='Draft prepared. Review it before manually copying. Nothing was sent.';
  });
  const review=node('div');review.className='cw-agenda-review';review.hidden=true;
  const outLabel=node('label','Agenda draft (review, then copy manually) ');
  const output=node('textarea');output.name='agenda-draft';output.readOnly=true;output.autocomplete='off';output.rows=8;
  outLabel.append(output);
  const selectText=button('Select agenda text',()=>{if(!disposed&&output.value){output.focus();output.select?.();}});
  review.append(outLabel,selectText);
  const actions=node('div');actions.className='cw-agenda-actions';actions.append(add,remove,clear);
  section.append(node('h3','Prepare a meeting agenda'),notice,label,preview,actions,count,rows,prepare,status,review);
  root.append(section);
  for(const control of [choice,add,remove,clear,prepare,output,selectText])keepMeetingFocusVisible(control,()=>disposed);
  function clearDraft(){output.value='';review.hidden=true;}
  function scrubChildren(container){
    for(const child of Array.from(container.childNodes??container.children??[])){
      clearRenderedMeetingText(child);
      if(child.tagName==='OPTION'||child.tag==='option')child.value='';
    }
    container.replaceChildren();
  }
  function showRows(){
    scrubChildren(rows);
    for(const [id] of selected){
      const t=available.get(id);
      if(!t)continue;
      const row=node('li',t.title+' — '+statusLabel(t)+' (operator recorded)');row.dir='auto';rows.append(row);
    }
    count.textContent=selected.size+' of '+MAX_TOPICS+' agenda topics selected.';
    prepare.disabled=!selected.size;clear.disabled=!selected.size;
    updateButtons();
  }
  function updateButtons(){
    const t=available.get(choice.value),already=selected.has(choice.value);
    // Clear the old real Text node before replacing it, including on refresh.
    clearRenderedMeetingText(preview);
    preview.textContent=t?'Chosen title: '+t.title+' — '+statusLabel(t)+' (operator recorded)':'No topic chosen.';
    add.disabled=!t||already||selected.size>=MAX_TOPICS;
    remove.disabled=!t||!already;
  }
  for(const eventName of ['input','change'])choice.addEventListener(eventName,()=>{if(!disposed)updateButtons();});
  function change(adding,event){
    if(disposed)return;
    const task=available.get(choice.value);
    if(!task)return;
    if(adding){
      if(selected.has(task.id)||selected.size>=MAX_TOPICS)return;
      selected.set(task.id,task.version);
    }else if(!selected.delete(task.id))return;
    clearDraft();showRows();
    status.textContent=adding?'Topic selected. Prepare a fresh draft when ready.':'Topic removed. Prepare a fresh draft when ready.';
    if(event?.detail===0)choice.focus();
    choice.value='';updateButtons();
  }
  function render(tasks){
    if(disposed)return;
    const incoming=new Map();
    for(const t of tasks??[])if(t.status==='open'||t.status==='blocked')incoming.set(t.id,{id:t.id,version:t.version,title:t.title,status:t.status});
    let changed=false;
    for(const [id,version] of selected)if(incoming.get(id)?.version!==version){selected.delete(id);changed=true;}
    const pick=choice.value;
    available=incoming;
    scrubChildren(choice);
    const placeholder=node('option','Choose a topic');placeholder.value='';choice.append(placeholder);
    for(const t of available.values()){
      const option=node('option',t.title+' — '+statusLabel(t));option.value=t.id;choice.append(option);
    }
    choice.value=available.has(pick)?pick:'';
    choice.disabled=!available.size;
    if(changed){clearDraft();status.textContent='A selected task changed or was completed. Review remaining topics and choose any changed task again.';}
    showRows();
  }
  render([]);
  return {render,dispose(){
    if(disposed)return;disposed=true;selected.clear();available.clear();clearDraft();scrubChildren(choice);scrubChildren(rows);
    count.textContent='';status.textContent='';clearRenderedMeetingText(preview);preview.textContent='';choice.value='';choice.disabled=true;
    for(const control of [add,remove,clear,prepare,selectText])control.disabled=true;
  }};
}
