import {encodeTaskBackup,decodeTaskBackup,maxBackupBytes} from './task-backup.mjs';

export function mountTaskBackup(root,doc,inbox,onRestore){
  const node=(tag,text)=>{const el=doc.createElement(tag);if(text!==undefined)el.textContent=text;return el;};
  const section=node('details');
  const status=node('p');status.setAttribute('role','status');
  const exportBox=node('label','Review and copy this backup ');
  const exportText=node('textarea');
  exportText.readOnly=true;exportText.rows=6;exportText.autocomplete='off';
  exportBox.append(exportText);exportBox.hidden=true;
  const download=node('a','Download task backup');
  download.download='crewward-task-backup.json';download.hidden=true;
  let downloadUrl,plans,version=0,disposed=false;
  function clearExport(){
    if(downloadUrl)URL.revokeObjectURL(downloadUrl);
    downloadUrl=undefined;download.removeAttribute?.('href');download.hidden=true;
    exportText.value='';exportBox.hidden=true;
  }
  const prepare=node('button','Prepare backup');prepare.type='button';
  prepare.addEventListener('click',()=>{
    if(disposed)return;
    clearExport();
    const tasks=inbox.list();
    if(!tasks.some(t=>t.status!=='done')){
      status.textContent='There are no unfinished tasks to back up.';return;
    }
    const backup=encodeTaskBackup(tasks);
    if(backup===null){
      status.textContent='This task list is too large for a restorable backup. No file was prepared.';
      return;
    }
    exportText.value=backup;exportBox.hidden=false;
    if(typeof URL.createObjectURL==='function'){
      downloadUrl=URL.createObjectURL(new Blob([exportText.value],{type:'application/json'}));
      download.href=downloadUrl;download.hidden=false;
    }
    status.textContent='Backup prepared. You can download it or save the text in a local JSON file.';
    exportText.focus();
  });
  const label=node('label','Choose a CrewWard task backup ');
  const fileInput=node('input');fileInput.type='file';fileInput.accept='.json,application/json';
  label.append(fileInput);
  const restore=node('button','Restore tasks into this session');restore.type='button';restore.disabled=true;
  restore.addEventListener('click',()=>{
    if(disposed||!plans)return;
    const result=inbox.restorePlans(plans);
    plans=undefined;restore.disabled=true;fileInput.value='';
    if(!result.ok){
      status.textContent=result.code==='nonempty-inbox'?'Restore needs an empty work inbox. No tasks were changed.':'Backup contains an invalid task. No tasks were changed.';
      return;
    }
    onRestore();
    status.textContent='Restored '+result.count+' task plan(s). No handoffs or live activity were restored.';
  });
  fileInput.addEventListener('change',async()=>{
    const selected=++version;
    plans=undefined;restore.disabled=true;
    const file=fileInput.files?.[0];
    if(disposed)return;
    if(!file){status.textContent='';return;}
    if(inbox.list().length){status.textContent='Restore needs an empty work inbox. No tasks were changed.';return;}
    if(file.size>maxBackupBytes){status.textContent='Backup is too large. No tasks were changed.';return;}
    let parsed;
    try{parsed=decodeTaskBackup(await file.text());}catch{}
    if(disposed||selected!==version)return;
    if(!parsed){status.textContent='This is not a supported CrewWard task backup. No tasks were changed.';return;}
    plans=parsed;restore.disabled=false;
    status.textContent='Found '+plans.length+' task plan(s). Choose Restore to add them to this session.';
  });
  section.append(node('summary','Back up unfinished tasks'),
    node('p','Save a local planning copy. It includes task text, owners, dates and ready/waiting status, but no completed work, evidence links, handoffs, meeting notes, message drafts or activity. Use non-sensitive entries only. Nothing is uploaded. Restore needs an empty work inbox.'),
    prepare,download,exportBox,label,restore,status);
  root.append(section);
  return ()=>{disposed=true;version++;plans=undefined;fileInput.value='';clearExport();};
}
