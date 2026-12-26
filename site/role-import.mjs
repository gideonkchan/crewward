import {PROVIDERS,MAX_ROLES,cleanImportedRole,roleKey} from './role-labels.mjs';
import {clearRenderedMeetingText} from './private-meetings.mjs';
import {keepMeetingFocusVisible} from './meeting-followup.mjs';

export const MAX_IMPORT_CHARS=16000;
export const MAX_IMPORT_LINES=200;
const isDuplicate=issue=>issue.kind.startsWith('duplicate');
function columns(line){
 const tab=line.includes('\t'),comma=line.includes(',');
 if(tab===comma)return null; // Exactly one kind of delimiter, two columns only.
 const values=line.split(tab?'\t':',');
 return values.length===2?values.map(value=>value.trim()):null;
}
export function parseRoleImport(input,existingNames=[]){
 const remaining=Math.max(0,MAX_ROLES-existingNames.length);
 const result={valid:[],issues:[],remaining,overflow:0,ready:false};
 // Raw invalid pasted text is never included in issues or preview output.
 if(typeof input!=='string'||input.length>MAX_IMPORT_CHARS){
  result.issues.push({line:null,kind:'invalid-size'});return result;
 }
 const lines=input.split(/\r\n|\n/);
 if(lines.length>MAX_IMPORT_LINES){result.issues.push({line:null,kind:'invalid-lines'});return result;}
 const existing=new Set(existingNames.map(roleKey)),seen=new Set();
 let first=true;
 for(const [index,line] of lines.entries()){
  if(!line.trim())continue;
  const pair=columns(line),lineNumber=index+1;
  if(first&&pair?.[0]==='Role name'&&pair?.[1]==='Provider'){first=false;continue;}
  first=false;
  if(!pair){result.issues.push({line:lineNumber,kind:'invalid-columns'});continue;}
  const name=cleanImportedRole(pair[0]),provider=pair[1];
  if(!name){result.issues.push({line:lineNumber,kind:'invalid-label'});continue;}
  if(!PROVIDERS.includes(provider)){result.issues.push({line:lineNumber,kind:'invalid-provider'});continue;}
  const key=roleKey(name);
  if(existing.has(key)){result.issues.push({line:lineNumber,kind:'duplicate-existing'});continue;}
  if(seen.has(key)){result.issues.push({line:lineNumber,kind:'duplicate-input'});continue;}
  seen.add(key);result.valid.push({line:lineNumber,name,provider});
 }
 if(!result.valid.length&&!result.issues.length)result.issues.push({line:null,kind:'invalid-empty'});
 result.overflow=Math.max(0,result.valid.length-remaining);
 result.ready=result.valid.length>0&&!result.issues.length&&!result.overflow;
 return result;
}
const explanations={
 'invalid-size':'Paste up to '+MAX_IMPORT_CHARS+' characters.',
 'invalid-lines':'Use at most '+MAX_IMPORT_LINES+' physical lines, including blank lines and the optional header.',
 'invalid-empty':'Paste at least one role and provider.',
 'invalid-columns':'Use exactly two columns separated by one tab or comma; do not include other fields.',
 'invalid-label':'Role label is invalid or looks like a link or credential. Enter a short non-sensitive label.',
 'invalid-provider':'Provider must be exactly Codex, Claude or Other.',
 'duplicate-existing':'Duplicate of a role already recorded.',
 'duplicate-input':'Duplicate within this pasted list.',
};
function setText(node,text){
 if(node.textContent===text)return;
 clearRenderedMeetingText(node);node.textContent=text;
}

export function mountRoleImport(root,doc,{existingNames,commit}){
 const node=(tag,text)=>{const el=doc.createElement(tag);if(text!==undefined)el.textContent=text;return el;};
 const details=node('details');details.style.paddingInline='8px';details.style.minInlineSize='0';
 const heading=node('summary','Import existing roles in bulk');heading.style.marginBlockEnd='12px';
 const note=node('p','Paste two columns only: a role label and provider (Codex, Claude, or Other), separated by a tab or comma. One role per line; optional first header Role name,Provider. Do not paste names of real people, URLs, passwords, tokens, instructions or private task data. Review first; confirmation adds the whole list only if every row is valid and fits. Each imported role starts with unknown team, relationships, capability and availability. Limits: 100 roles per session, 200 pasted lines and 16,000 characters. Nothing is connected or sent.');
 const form=node('form');form.autocomplete='off';
 const label=node('label'),labelText=node('span','Pasted role list');
 const input=node('textarea');input.name='roster-bulk-input';input.autocomplete='off';input.rows=7;
 // Do not set maxlength: browsers may silently truncate a paste to a valid prefix.
 // Validate the complete text and reject every oversized list instead.
 input.placeholder='[Team] Example builder, Codex\n[Team] Example reviewer, Claude';
 label.append(labelText,input);form.append(label);
 const actions=node('div');actions.className='cw-role-actions';
 const review=node('button','Review role import');review.type='submit';
 const clear=node('button','Clear role import');clear.type='button';actions.append(review,clear);form.append(actions);
 const status=node('p');status.setAttribute('role','status');
 const preview=node('div');preview.hidden=true;preview.className='cw-role-review';
 const summary=node('p');summary.id='cw-role-import-preview-count';summary.setAttribute('aria-live','polite');
 const validList=node('ul'),issueList=node('ul');
 const confirm=node('button','Confirm import');confirm.type='button';confirm.disabled=true;confirm.setAttribute('aria-describedby',summary.id);
 preview.append(summary,node('h4','Valid new roles'),validList,node('h4','Rows to fix'),issueList,confirm);
 details.append(heading,note,form,status,preview);root.append(details);
 let disposed=false,reviewed=null;
 for(const control of [heading,input,review,clear,confirm])keepMeetingFocusVisible(control,()=>disposed);
 function clearRows(list){
  for(const child of Array.from(list.childNodes??list.children??[]))clearRenderedMeetingText(child);
  list.replaceChildren();
 }
 function clearReview(message=''){
  reviewed=null;confirm.disabled=true;preview.hidden=true;
  clearRows(validList);clearRows(issueList);setText(summary,'');setText(status,message);
 }
 function renderResult(result){
  const duplicates=result.issues.filter(isDuplicate).length,invalid=result.issues.length-duplicates;
  setText(summary,result.valid.length+' valid new roles · '+invalid+' invalid · '+duplicates+' duplicate · '+result.remaining+' places left of '+MAX_ROLES+
   (result.overflow?' · '+result.overflow+' above capacity':''));
  for(const row of result.valid)validList.append(node('li','Row '+row.line+': '+row.name+' — '+row.provider));
  if(!result.valid.length)validList.append(node('li','No valid new roles.'));
  for(const issue of result.issues)issueList.append(node('li',(issue.line===null?'':'Row '+issue.line+': ')+explanations[issue.kind]));
  if(result.overflow)issueList.append(node('li','Not enough remaining places. Shorten the list or remove roles deliberately before reviewing again.'));
  if(!result.issues.length&&!result.overflow)issueList.append(node('li','No rows to fix. Check the labels and providers before confirming.'));
  preview.hidden=false;confirm.disabled=!result.ready;
 }
 function reviewDraft(event){
  event.preventDefault();if(disposed)return;
  clearReview();
  const names=existingNames(),source=input.value,result=parseRoleImport(source,names);
  // Store only a currently eligible reviewed snapshot; invalid raw input stays
  // solely in the editable textarea, never in the review state.
  if(result.ready)reviewed={source,names:JSON.stringify(names),count:result.valid.length};
  renderResult(result);
  setText(status,result.ready?'Reviewed only. No roles added. Confirm the entire list if appropriate.':'Fix the list and review again. Nothing was added.');
 }
 function changed(){if(!disposed)clearReview(input.value.length>MAX_IMPORT_CHARS?'Pasted list exceeds '+MAX_IMPORT_CHARS+' characters. Shorten or clear it. Nothing was added.':'Pasted list changed. Review again before importing.');}
 function clearDraft(){if(disposed)return;input.value='';clearReview('Pasted list and preview cleared.');}
 function confirmDraft(){
  if(disposed||!reviewed||confirm.disabled)return;
  const names=existingNames();
  if(input.value!==reviewed.source||JSON.stringify(names)!==reviewed.names){
   clearReview('List or roster changed. Review again. Nothing was added.');return;
  }
  const result=parseRoleImport(input.value,names);
  if(!result.ready||result.valid.length!==reviewed.count||!commit(result.valid)){
   clearReview('The import was not applied. Review the current list and capacity again.');return;
  }
  input.value='';clearReview('Recorded '+result.valid.length+' manual roles. No connection was made.');
  input.focus();
 }
 form.addEventListener('submit',reviewDraft);input.addEventListener('input',changed);input.addEventListener('change',changed);
 clear.addEventListener('click',clearDraft);confirm.addEventListener('click',confirmDraft);
 return {
  invalidate(){if(!disposed&&(reviewed||!preview.hidden))clearReview('Roster changed. Review the pasted list again.');},
  dispose(){
   if(disposed)return;
   disposed=true;input.value='';clearReview();details.open=false;
   form.removeEventListener('submit',reviewDraft);input.removeEventListener('input',changed);input.removeEventListener('change',changed);
   clear.removeEventListener('click',clearDraft);confirm.removeEventListener('click',confirmDraft);
   input.disabled=review.disabled=clear.disabled=confirm.disabled=true;
  },
 };
}
