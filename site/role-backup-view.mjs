import {encodeRosterBackup,decodeRosterBackup,maxRosterBackupBytes} from './role-backup.mjs';
import {CAPABILITIES,AVAILABILITY,MAX_ROLES} from './role-labels.mjs';
import {clearRenderedMeetingText} from './private-meetings.mjs';
import {keepMeetingFocusVisible} from './meeting-followup.mjs';

const invalid={
 'oversize':'Roster backup exceeds the 128 KiB limit.',
 'invalid-json':'Roster backup is not valid JSON.',
 'duplicate-key':'Roster backup has ambiguous duplicate JSON fields.',
 'invalid-schema':'Roster backup schema or fields are not supported.',
 'invalid-count':'Roster backup must contain 1 to '+MAX_ROLES+' roles.',
 'invalid-role':'A role contains invalid fields or a label that looks like a link or credential.',
 'duplicate-label':'Roster backup contains duplicate role labels.',
 'invalid-reference':'Roster backup contains an invalid manager or backup reference.',
 'manager-cycle':'Roster backup contains a cyclic manager reporting line.',
};
function setText(node,text){
 if(node.textContent===text)return;
 clearRenderedMeetingText(node);node.textContent=text;
}
export function mountRoleBackup(root,doc,{roles,restore}){
 const node=(tag,text)=>{const el=doc.createElement(tag);if(text!==undefined)el.textContent=text;return el;};
 const details=node('details');details.style.paddingInline='8px';details.style.minInlineSize='0';
 const heading=node('summary','Back up and restore recorded role roster');heading.style.marginBlockEnd='12px';
 const warning=node('p','Optional local roster file only. Not encrypted: keep it private. It contains recorded role labels, provider, team, manager/backup labels, capability and operator-described availability. No internal, user or provider IDs, credential fields, guidance, messages, evidence, tasks or verified connection data. Include only non-sensitive labels; review the file because this is not a secret scanner. Nothing is uploaded or automatically saved.');
 const status=node('p');status.setAttribute('role','status');
 const prepare=node('button','Prepare roster backup');prepare.type='button';
 const outputBox=node('label'),output=node('textarea');output.name='roster-backup-output';output.readOnly=true;output.rows=8;output.autocomplete='off';
 outputBox.append(node('span','Review this roster backup before downloading or copying manually'),output);outputBox.hidden=true;
 const download=node('a','Download role roster backup');download.download='crewward-role-roster-v1.json';download.hidden=true;
 const exportPanel=node('div');exportPanel.className='cw-role-review';exportPanel.append(prepare,outputBox,download);
 const restoreNote=node('p','Restore only into an EMPTY roster. Choose a saved JSON file or paste JSON, review the complete list, then explicitly confirm. Exact recorded labels are used for relationships; no connection, task assignment or verified identity is restored.');
 const fileBox=node('label'),file=node('input');file.type='file';file.name='roster-backup-file';file.accept='.json,application/json';fileBox.append(node('span','Choose local role roster backup'),file);
 const pasteBox=node('label'),paste=node('textarea');paste.name='roster-backup-paste';paste.rows=7;paste.autocomplete='off';pasteBox.append(node('span','Or paste role roster JSON'),paste);
 // No maxlength: a browser may truncate a paste. Validate intact UTF-8 size.
 const form=node('form');form.autocomplete='off';
 const actions=node('div');actions.className='cw-role-actions';
 const review=node('button','Review roster restore');review.type='submit';
 const clear=node('button','Clear roster restore');clear.type='button';actions.append(review,clear);form.append(fileBox,pasteBox,actions);
 const preview=node('div');preview.className='cw-role-review';preview.hidden=true;
 const count=node('p');count.id='cw-roster-restore-count';count.setAttribute('aria-live','polite');
 const rows=node('ul');
 const confirm=node('button','Confirm roster restore');confirm.type='button';confirm.disabled=true;confirm.setAttribute('aria-describedby',count.id);
 preview.append(count,rows,confirm);
 details.append(heading,warning,exportPanel,restoreNote,form,preview,status);root.append(details);
 let disposed=false,url=null,version=0,fileText=null,loadedFile=null,reviewed=null;
 for(const control of [heading,prepare,output,download,file,paste,review,clear,confirm])keepMeetingFocusVisible(control,()=>disposed);
 function clearExport(){
  const old=url;url=null;output.value='';outputBox.hidden=true;download.href='';download.removeAttribute?.('href');download.hidden=true;
  if(old)URL.revokeObjectURL(old);
 }
 function clearPreview(){
  reviewed=null;confirm.disabled=true;preview.hidden=true;
  for(const child of Array.from(rows.childNodes??rows.children??[]))clearRenderedMeetingText(child);
  rows.replaceChildren();setText(count,'');
 }
 function clearRestore(){
  version++;fileText=null;loadedFile=null;file.value='';paste.value='';clearPreview();
 }
 const empty=()=>roles().size===0;
 const blockNonempty=()=>{setText(status,'Restore requires an empty role roster. No roles were changed.');};
 function error(code){setText(status,(invalid[code]??'Roster backup was not accepted.')+' No roles were changed.');}
 function prepareExport(){
  if(disposed)return;
  clearExport();const result=encodeRosterBackup(roles());
  if(!result.ok){setText(status,result.code==='invalid-count'?'No recorded roles to back up.':'Could not prepare a safe roster backup. Check labels and references.');return;}
  output.value=result.text;outputBox.hidden=false;
  if(typeof URL.createObjectURL==='function'){
   url=URL.createObjectURL(new Blob([result.text],{type:'application/json'}));download.href=url;download.hidden=false;
  }
  setText(status,'Prepared '+result.count+' recorded roles. Review the unencrypted local backup; nothing was uploaded.');
  output.focus();
 }
 async function selectFile(){
  if(disposed)return;
  const selection=++version;fileText=null;loadedFile=null;paste.value='';clearPreview();
  const selected=file.files?.[0];
  if(!selected){setText(status,'No roster file selected.');return;}
  if(!empty()){file.value='';blockNonempty();return;}
  if(!Number.isSafeInteger(selected.size)||selected.size<0||selected.size>maxRosterBackupBytes){file.value='';error('oversize');return;}
  let text;
  try{text=await selected.text();}catch{}
  if(disposed||selection!==version)return;
  if(!empty()){file.value='';blockNonempty();return;}
  const result=decodeRosterBackup(text);
  if(!result.ok){file.value='';error(result.code);return;}
  fileText=text;loadedFile=selected;setText(status,'Valid roster file loaded locally. Review before restoring; no roles were added.');
 }
 function pasteChanged(){
  if(disposed)return;
  version++;fileText=null;loadedFile=null;file.value='';clearPreview();
  setText(status,paste.value.length>maxRosterBackupBytes?'Pasted roster exceeds the size limit. Clear it or paste a smaller backup.':'Pasted roster changed. Review before restoring.');
 }
 function source(){
  if(fileText!==null&&(paste.value||file.files?.[0]!==loadedFile))return null;
  return fileText!==null?{kind:'file',text:fileText}:{kind:'paste',text:paste.value};
 }
 function reviewRestore(event){
  event.preventDefault();if(disposed)return;
  clearPreview();
  if(!empty()){blockNonempty();return;}
  const selected=source();
  if(!selected){setText(status,'Choose either one file or one pasted backup.');return;}
  const result=decodeRosterBackup(selected.text);
  if(!result.ok){if(selected.kind==='file'){fileText=null;loadedFile=null;file.value='';}error(result.code);return;}
  reviewed={kind:selected.kind,text:selected.text,count:result.roles.length};
  setText(count,result.roles.length+' valid recorded roles · empty target roster · ready for your explicit confirmation.');
  for(const role of result.roles){
   const li=node('li');
   li.append(node('h4',role.name+' — '+role.provider),
    node('p','Recorded team: '+(role.team||'Not recorded / unknown')),
    node('p','Recorded manager: '+(role.manager??'Not recorded / unknown')+' · Recorded backup: '+(role.backup??'Not recorded / unknown')),
    node('p','Recorded capability: '+CAPABILITIES[role.capability]+' · Recorded provider session availability: '+AVAILABILITY[role.availability]+' (not live verified)'));
   rows.append(li);
  }
  preview.hidden=false;confirm.disabled=false;
  setText(status,'Reviewed only. No roles were added.');
 }
 function confirmRestore(){
  if(disposed||!reviewed||confirm.disabled)return;
  if(!empty()){clearPreview();blockNonempty();return;}
  const selected=source();
  if(!selected||selected.kind!==reviewed.kind||selected.text!==reviewed.text){clearPreview();setText(status,'Backup changed. Review again. No roles were changed.');return;}
  const result=decodeRosterBackup(selected.text);
  if(!result.ok||result.roles.length!==reviewed.count||!restore(result.roles)){
   clearPreview();setText(status,'Roster restore was not applied. Review again.');return;
  }
  clearRestore();setText(status,'Restored '+result.roles.length+' recorded roles for this session. No connection was made.');
 }
 function clearDraft(){if(disposed)return;clearRestore();setText(status,'Roster restore draft cleared.');}
 prepare.addEventListener('click',prepareExport);file.addEventListener('change',selectFile);paste.addEventListener('input',pasteChanged);paste.addEventListener('change',pasteChanged);
 form.addEventListener('submit',reviewRestore);confirm.addEventListener('click',confirmRestore);clear.addEventListener('click',clearDraft);
 return {
  invalidate(){
   if(disposed)return;
   const had=Boolean(output.value||fileText||paste.value||reviewed||file.value);
   try{clearExport();}finally{clearRestore();}
   if(had)setText(status,'Roster changed. Prepare a fresh backup or review a new restore.');
  },
  dispose(){
   if(disposed)return;disposed=true;
   try{clearExport();}finally{
    clearRestore();setText(status,'');details.open=false;
    prepare.removeEventListener('click',prepareExport);file.removeEventListener('change',selectFile);paste.removeEventListener('input',pasteChanged);paste.removeEventListener('change',pasteChanged);
    form.removeEventListener('submit',reviewRestore);confirm.removeEventListener('click',confirmRestore);clear.removeEventListener('click',clearDraft);
    for(const control of [prepare,output,file,paste,review,confirm,clear])control.disabled=true;
   }
  },
 };
}
