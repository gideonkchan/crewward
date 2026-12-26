import {AVAILABILITY,PROVIDERS} from './role-labels.mjs';
import {replaceStatusText} from './work-status-now.mjs';
import {keepMeetingFocusVisible} from './meeting-followup.mjs';

// Only exact operator-recorded labels count; a match never proves identity or permission.
export function recordedRecipientReadiness(roles,recipient){
 if(typeof recipient!=='string'||!recipient||!(roles instanceof Map))return null;
 const matches=[...roles.values()].filter(role=>role?.name===recipient);
 if(matches.length!==1)return null;
 const {provider,availability}=matches[0];
 if(!PROVIDERS.includes(provider)||!Object.hasOwn(AVAILABILITY,availability))return null;
 return {provider,availability};
}
export function mountRecipientReadiness(doc,{read,isCurrent,isVisible}){
 const box=doc.createElement('div');
 const button=doc.createElement('button');button.type='button';button.textContent='Check recorded recipient readiness';
 const note=doc.createElement('p');note.setAttribute('role','status');note.hidden=true;
 box.append(button,note);let disposed=false;
 function clear(){replaceStatusText(note,'');note.hidden=true;}
 function click(){
  if(disposed||button.disabled||!isVisible()||!isCurrent()||button.isConnected===false){clear();return;}
  const value=read();
  const category=value&&PROVIDERS.includes(value.provider)&&Object.hasOwn(AVAILABILITY,value.availability)?value:null;
  replaceStatusText(note,category?`Recorded provider: ${category.provider}. ${AVAILABILITY[category.availability]}. Not live verified; no contact or handoff change.`:
    'No exact recorded recipient readiness. Availability unknown; verify in your existing provider session. No contact or handoff change.');
  note.hidden=false;
 }
 button.addEventListener('click',click);
 keepMeetingFocusVisible(button,()=>disposed||!isVisible()||!isCurrent());
 return {box,button,clear,dispose(){if(disposed)return;disposed=true;clear();button.disabled=true;button.removeEventListener('click',click);replaceStatusText(button,'');}};
}
