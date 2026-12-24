import {keepMeetingFocusVisible} from './meeting-followup.mjs';
const normalize=value=>String(value??'').normalize('NFKC').trim().toLocaleLowerCase('en-US');
const windows=new Set(['any','overdue','today','future','undated']);
export function taskSearchTerms(query){
 if(typeof query!=='string'||query.length>160||/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(query))return null;
 return normalize(query).split(/\s+/u).filter(Boolean);
}
export function matchesTaskFinder(task,terms,window,today){
 if(!Array.isArray(terms)||!windows.has(window))return false;
 const fields=[task.title,task.key,task.owner].map(normalize);
 if(!terms.every(term=>fields.some(field=>field.includes(term))))return false;
 if(window==='any')return true;
 if(task.status==='done')return false;
 const due=task.dueDate||'';
 if(window==='undated')return !due;
 if(!due)return false;
 return window==='overdue'?due<today:window==='today'?due===today:due>today;
}
export function mountTaskFinder(root,doc,onApply){
 const node=(tag,text)=>{const n=doc.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
 const form=node('form');form.className='cw-task-finder';form.autocomplete='off';form.setAttribute('aria-label','Find tasks');
 const query=node('input');query.name='task-finder-query';query.type='search';query.autocomplete='off';query.placeholder='Task ID, title or owner';
 const qlabel=node('label','Find tasks by ID, title or owner ');qlabel.append(query);
 const due=node('select');due.name='task-finder-due';
 const dlabel=node('label','Due window (unfinished tasks) ');
 for(const [value,text] of [['any','Any due date'],['overdue','Overdue'],['today','Due today'],['future','Due later'],['undated','No due date']]){
  const option=node('option',text);option.value=value;due.append(option);
 }
 due.value='any';dlabel.append(due);
 const actions=node('div');actions.className='cw-task-finder-actions';
 const apply=node('button','Apply task filters');apply.type='submit';
 const clear=node('button','Reset all task filters');clear.type='button';actions.append(apply,clear);
 const feedback=node('p');feedback.setAttribute('role','status');
 const result=node('p');result.setAttribute('aria-live','polite');
 form.append(qlabel,dlabel,actions,feedback,result);root.append(form);
 let applied={terms:[],window:'any'},disposed=false;
 for(const control of [query,due,apply,clear])keepMeetingFocusVisible(control,()=>disposed);
 function submit(e){
  e.preventDefault();if(disposed)return;
  const terms=taskSearchTerms(query.value);
  if(terms===null||!windows.has(due.value)){feedback.textContent='Enter up to 160 characters without control characters. Previous filters remain applied.';return;}
  applied={terms,window:due.value};
  feedback.textContent='Filters applied.';onApply(false);
 }
 function changed(){if(!disposed)feedback.textContent='Edits are not applied yet. Select Apply task filters.';}
 function reset(){applied={terms:[],window:'any'};query.value='';due.value='any';feedback.textContent='';}
 function clearAll(){if(disposed)return;reset();onApply(true);query.focus();}
 form.addEventListener('submit',submit);query.addEventListener('input',changed);due.addEventListener('change',changed);clear.addEventListener('click',clearAll);
 return {
  matches(task,today){return matchesTaskFinder(task,applied.terms,applied.window,today);},
  isActive(){return applied.terms.length>0||applied.window!=='any';},
  count(shown,total){if(!disposed)result.textContent='Showing '+shown+' of '+total+' recorded tasks after filters.';},
  reset,
  dispose(){if(disposed)return;disposed=true;reset();result.textContent='';form.removeEventListener('submit',submit);
   query.removeEventListener('input',changed);due.removeEventListener('change',changed);clear.removeEventListener('click',clearAll);
   query.disabled=due.disabled=apply.disabled=clear.disabled=true;}
 };
}
