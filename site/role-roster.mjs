import {keepMeetingFocusVisible} from './meeting-followup.mjs';
import {clearRenderedMeetingText} from './private-meetings.mjs';

import {PROVIDERS,MAX_ROLES,CAPABILITIES,AVAILABILITY,cleanRole,cleanImportedRole,roleKey} from './role-labels.mjs';
import {mountRoleImport} from './role-import.mjs';
import {mountRoleBackup} from './role-backup-view.mjs';
import {validateRosterSnapshot} from './role-backup.mjs';
import {projectRoleFinder} from './role-find.mjs';
import {recordedRecipientReadiness} from './handoff-readiness.mjs';
const emptyDetails=()=>({team:'',managerId:null,backupId:null,capability:'unknown',availability:'unknown'});
// These are locally recorded relationships and categories, never authenticated
// identity, upstream permissions, provider health or verified reporting lines.
export function validateRoleDetails(roles,id,input){
 if(!roles.has(id)||!input||typeof input.team!=='string')return {ok:false,code:'invalid-details'};
 const rawTeam=input.team.trim(),team=rawTeam?cleanRole(rawTeam):'';
 if(rawTeam&&!team)return {ok:false,code:'invalid-team'};
 if(!Object.hasOwn(CAPABILITIES,input.capability)||!Object.hasOwn(AVAILABILITY,input.availability))
  return {ok:false,code:'invalid-category'};
 const reference=value=>{
  if(value==='')return null;
  if(typeof value!=='string'||!/^\d+$/.test(value))return undefined;
  const parsed=Number(value);
  return Number.isSafeInteger(parsed)&&String(parsed)===value&&parsed!==id&&roles.has(parsed)?parsed:undefined;
 };
 const managerId=reference(input.manager),backupId=reference(input.backup);
 if(managerId===undefined||backupId===undefined)return {ok:false,code:'invalid-reference'};
 // Reporting lines must not close a self/cyclic chain; a backup is only a
 // nominated role for manual follow-up, not an assignment or automatic transfer.
 const seen=new Set([id]);
 for(let next=managerId;next!=null;next=roles.get(next)?.managerId??null){
  if(seen.has(next))return {ok:false,code:'manager-cycle'};
  seen.add(next);
 }
 return {ok:true,details:{team,managerId,backupId,capability:input.capability,availability:input.availability}};
}
function setText(node,text){
 if(node.textContent===text)return;
 clearRenderedMeetingText(node);node.textContent=text;
}
function scrubChoices(control){
 for(const child of Array.from(control.childNodes??control.children??[])){
  if(child.nodeType!==3)child.value='';
  clearRenderedMeetingText(child);
 }
 control.value='';control.replaceChildren();
}
export function manualRoleGuide(name,provider){
 if(!cleanRole(name)||!PROVIDERS.includes(provider))return '';
 return ['MANUAL ROLE SETUP — NOT CONNECTED OR SENT',
  'Recorded role: '+name,'Recorded provider: '+provider,
  'Open your existing provider account and role session separately. Confirm you are in the named role before using it.',
  'Manually paste only instructions you have chosen to share. Ask the role to report verified progress and blockers in your usual workflow.',
  'CrewWard did not authenticate, connect, dispatch, assign, or record acceptance.'].join('\n');
}
export function mountRoleRoster(root,doc,{onChange=()=>{}}={}){
 const node=(tag,text)=>{const el=doc.createElement(tag);if(text!==undefined)el.textContent=text;return el;};
 let disposed=false,sequence=0,preparedId=null,generation=0,editingId=null;
 let roles=new Map();
 let roleHeadings=new Map();
 const section=node('section');section.className='cw-role-roster';section.setAttribute('aria-label','Manual role roster');
 const notice=node('p','Record short, non-sensitive role labels for your existing team. Manual only: these records do not connect providers, verify identities or report live agent activity. Recorded reporting lines, capabilities and session availability do not grant permissions. Do not enter credentials, links, addresses or private task data.');
 const form=node('form');form.autocomplete='off';
 const nameLabel=node('label','Role name ');const name=node('input');name.name='roster-name';name.maxLength=80;name.required=true;name.autocomplete='off';nameLabel.append(name);
 const providerLabel=node('label','Provider ');const provider=node('select');provider.name='roster-provider';provider.required=true;provider.autocomplete='off';providerLabel.append(provider);
 const placeholder=node('option','Choose provider');placeholder.value='';provider.append(placeholder);
 for(const p of PROVIDERS){const option=node('option',p);option.value=p;provider.append(option);}
 const add=node('button','Add manual role');add.type='submit';form.append(nameLabel,providerLabel,add);
 const status=node('p');status.setAttribute('role','status');
 const count=node('p');count.setAttribute('aria-live','polite');
 const rows=node('ul');rows.className='cw-role-lines';
 const finder=node('section');finder.className='cw-role-review';finder.setAttribute('aria-label','Find recorded roles');
 finder.append(node('h4','Find recorded roles'),node('p','Find role/team labels and review recorded session setup gaps. Filters never connect or verify a provider.'));
 const query=node('input');query.type='search';query.name='roster-find';query.maxLength=80;query.autocomplete='off';
 const findLabel=node('label','Find by role or team label');findLabel.append(query);finder.append(findLabel);
 const filter=(name,label,values)=>{const wrap=node('label',label),control=node('select');control.name=name;control.autocomplete='off';
  const all=node('option','All');all.value='';control.append(all);
  for(const [value,caption] of values){const item=node('option',caption);item.value=value;control.append(item);}
  wrap.append(control);finder.append(wrap);return control;};
 const findProvider=filter('roster-find-provider','Provider',PROVIDERS.map(p=>[p,p]));
 const findCapability=filter('roster-find-capability','Capability',Object.entries({unknown:'Unknown',build:'Build / code',review:'Review / QA',research:'Research',coordination:'Coordination',content:'Content',other:'Other'}));
 const findAvailability=filter('roster-find-availability','Recorded availability',Object.entries({unknown:'Unknown','manual-available':'Available','setup-needed':'Setup needed',unavailable:'Unavailable'}));
 const resetFinder=node('button','Clear role filters');resetFinder.type='button';finder.append(resetFinder);
 const matchCount=node('p');matchCount.setAttribute('role','status');finder.append(matchCount);
 const availabilityCount=node('p');finder.append(availabilityCount);
 const filters=[query,findProvider,findCapability,findAvailability,resetFinder];
 function clearFilters(){for(const control of filters.slice(0,4))control.value='';}
 function refreshFinder(){if(!disposed)renderRows();}
 query.addEventListener('input',refreshFinder);
 for(const control of filters.slice(1,4))control.addEventListener('change',refreshFinder);
 resetFinder.addEventListener('click',()=>{if(disposed)return;clearFilters();renderRows();query.focus();});
 const editor=node('section');editor.className='cw-role-review';editor.hidden=true;
 const editorHeading=node('h4','Edit recorded role details');
 const editorNote=node('p','Record optional non-sensitive team labels, exact recorded role relationships, a capability category and your understanding of provider session availability. Unknown is the default. These do not verify identity, connection, activity or permissions, change any task owner, or send a message.');
 const edit=node('form');edit.autocomplete='off';
 const editField=(label,control)=>{const wrap=node('label');wrap.append(node('span',label),control);edit.append(wrap);return control;};
 const team=node('input');team.name='roster-team';team.maxLength=80;team.autocomplete='off';
 editField('Recorded team label (optional)',team);
 const manager=node('select');manager.name='roster-manager';manager.autocomplete='off';editField('Recorded manager role',manager);
 const backup=node('select');backup.name='roster-backup';backup.autocomplete='off';editField('Recorded backup role',backup);
 const category=(name,label,options)=>{
  const control=node('select');control.name=name;control.autocomplete='off';
  for(const [value,text] of Object.entries(options)){const option=node('option',text);option.value=value;control.append(option);}
  return editField(label,control);
 };
 const capability=category('roster-capability','Recorded primary capability',CAPABILITIES);
 const availability=category('roster-availability','Recorded provider session availability',AVAILABILITY);
 const save=node('button','Save recorded role details');save.type='submit';
 const cancelEdit=node('button','Cancel role details');cancelEdit.type='button';
 const editActions=node('div');editActions.className='cw-role-actions';editActions.append(save,cancelEdit);edit.append(editActions);
 editor.append(editorHeading,editorNote,edit);
 const review=node('div');review.className='cw-role-review';review.hidden=true;
 const outputLabel=node('label','Manual guidance (review, then copy manually) ');const output=node('textarea');output.name='roster-guide';output.readOnly=true;output.autocomplete='off';output.rows=8;outputLabel.append(output);
 const selectText=node('button','Select guidance text');selectText.type='button';selectText.addEventListener('click',()=>{if(!disposed&&preparedId!=null&&output.value){output.focus();output.select?.();}});
 const clearGuide=node('button','Clear guidance');clearGuide.type='button';clearGuide.addEventListener('click',event=>{
  if(disposed)return;
  if(event?.detail===0)name.focus();
  clearDraft();status.textContent='Manual guidance cleared.';
 });
 review.append(outputLabel,selectText,clearGuide);
 section.append(node('h3','Manual role roster'),notice,form);
 const bulk=mountRoleImport(section,doc,{
  existingNames:()=>[...roles.values()].map(role=>role.name),
  commit(entries){
   if(disposed||!entries.length||roles.size+entries.length>MAX_ROLES)return false;
   const keys=new Set([...roles.values()].map(role=>roleKey(role.name))),staged=new Map(roles);
   let nextSequence=sequence;
   for(const entry of entries){
    if(cleanImportedRole(entry.name)!==entry.name||!PROVIDERS.includes(entry.provider))return false;
    const key=roleKey(entry.name);if(keys.has(key))return false;keys.add(key);
    staged.set(++nextSequence,{name:entry.name,provider:entry.provider,...emptyDetails()});
   }
   // All rows validated into an independent map; no partial writes or overwrites.
   roles=staged;sequence=nextSequence;render();
   status.textContent=entries.length+' manual roles recorded. No connection was made.';
   return true;
  },
 });
 const rosterBackup=mountRoleBackup(section,doc,{
  roles:()=>roles,
  restore(records){
   if(disposed||roles.size||!validateRosterSnapshot({schema:1,kind:'crewward-role-roster',roles:records}).ok)return false;
   const staged=new Map(),ids=new Map();
   let nextSequence=sequence;
   for(const record of records)ids.set(record.name,++nextSequence);
   for(const record of records)staged.set(ids.get(record.name),{name:record.name,provider:record.provider,team:record.team,
    managerId:record.manager===null?null:ids.get(record.manager),backupId:record.backup===null?null:ids.get(record.backup),
    capability:record.capability,availability:record.availability});
   // Every label and relation validated before the independent map is swapped.
   roles=staged;sequence=nextSequence;render();status.textContent=records.length+' recorded roles restored for this session. No connection was made.';
   return true;
  },
 });
 section.append(status,count,finder,rows,editor,review);root.append(section);
 for(const control of [name,provider,add,team,manager,backup,capability,availability,save,cancelEdit,output,selectText,clearGuide,...filters])keepMeetingFocusVisible(control,()=>disposed);
 function referenceOptions(control,previous){
  scrubChoices(control);
  const none=node('option','Not recorded / unknown');none.value='';control.append(none);
  for(const [id,role] of roles)if(id!==editingId){const option=node('option',role.name);option.value=String(id);control.append(option);}
  control.value=previous&&roles.has(Number(previous))&&Number(previous)!==editingId?previous:'';
 }
 function refreshReferences(){
  if(editingId===null)return;
  const m=manager.value,b=backup.value;
  referenceOptions(manager,m);referenceOptions(backup,b);
 }
 function clearEditor(){
  editingId=null;team.value='';scrubChoices(manager);scrubChoices(backup);
  capability.value='';availability.value='';setText(editorHeading,'Edit recorded role details');editor.hidden=true;
 }
 function openEditor(id){
  if(disposed||!roles.has(id))return;
  if(editingId!==null&&editingId!==id){status.textContent='Save or cancel the current role details before opening another role.';return;}
  if(editingId===id){team.focus();return;}
  const role=roles.get(id);editingId=id;
  setText(editorHeading,'Edit recorded details for '+role.name);
  team.value=role.team;referenceOptions(manager,role.managerId===null?'':String(role.managerId));
  referenceOptions(backup,role.backupId===null?'':String(role.backupId));
  capability.value=role.capability;availability.value=role.availability;editor.hidden=false;team.focus();
 }
 function saveDetails(event){
  event.preventDefault();if(disposed||editingId===null)return;
  const id=editingId,result=validateRoleDetails(roles,id,{team:team.value,manager:manager.value,backup:backup.value,capability:capability.value,availability:availability.value});
  if(!result.ok){
   status.textContent=({'invalid-team':'Use a short team label, not a link or credential.','invalid-reference':'Choose an existing different role, or leave the relationship unknown.',
    'manager-cycle':'That reporting line would create a cycle. Choose a different manager role.','invalid-category':'Choose a recorded category or unknown.'})[result.code]??'Check the recorded role details.';
   return;
  }
  roles.set(id,{...roles.get(id),...result.details});clearEditor();render();(roleHeadings.get(id)??query).focus();
  status.textContent='Role details recorded for this session. No connection or permission was verified.';
 }
 function cancelDetails(){
  if(disposed||editingId===null)return;
  const id=editingId;clearEditor();(roleHeadings.get(id)??query).focus();status.textContent='Unsaved role details cleared.';
 }
 edit.addEventListener('submit',saveDetails);cancelEdit.addEventListener('click',cancelDetails);
 function clearDraft(){preparedId=null;output.value='';review.hidden=true;}
 function scrubRows(){
  generation++;
  for(const child of Array.from(rows.childNodes??rows.children??[]))clearRenderedMeetingText(child);
  rows.replaceChildren();roleHeadings=new Map();
 }
 function render(){
  bulk.invalidate();rosterBackup.invalidate();
  renderRows();
  setText(count,roles.size+' of '+MAX_ROLES+' manual roles recorded.');
  refreshReferences();
  add.disabled=roles.size>=MAX_ROLES;
  onChange();
 }
 function renderRows(){
  const view=projectRoleFinder(roles,{query:query.value,provider:findProvider.value,capability:findCapability.value,availability:findAvailability.value});
  scrubRows();
  const version=generation;
  for(const [id,role] of view.rows){
   const row=node('li');row.className='cw-role-row';
   const heading=node('h4',role.name);heading.id='cw-roster-role-'+id;heading.dir='auto';heading.tabIndex=-1;roleHeadings.set(id,heading);
   const label=node('p',role.provider+' — Manual only / not connected');
   const nameFor=reference=>roles.get(reference)?.name??'Not recorded / unknown';
   const details=[node('p','Recorded team: '+(role.team||'Not recorded / unknown')),
    node('p','Recorded manager: '+nameFor(role.managerId)),node('p','Recorded backup: '+nameFor(role.backupId)),
    node('p','Recorded primary capability: '+CAPABILITIES[role.capability]),
    node('p','Recorded provider session availability: '+AVAILABILITY[role.availability]+' (not live verified)')];
   const modify=node('button','Edit recorded details');modify.type='button';modify.setAttribute('aria-describedby',heading.id);
   modify.addEventListener('click',()=>{if(!disposed&&generation===version)openEditor(id);});
   const prepare=node('button','Prepare manual guidance');prepare.type='button';prepare.setAttribute('aria-describedby',heading.id);
   prepare.addEventListener('click',()=>{
    if(disposed||generation!==version)return;
    const current=roles.get(id);if(!current)return;
    preparedId=id;output.value=manualRoleGuide(current.name,current.provider);review.hidden=false;status.textContent='Manual guidance prepared. Nothing was connected or sent.';
   });
   const remove=node('button','Remove role');remove.type='button';remove.setAttribute('aria-describedby',heading.id);
   remove.addEventListener('click',event=>{
    if(disposed||generation!==version||!roles.delete(id))return;
    if(preparedId===id)clearDraft();
    if(editingId===id)clearEditor();
    for(const [otherId,other] of roles){
     if(other.managerId===id||other.backupId===id)roles.set(otherId,{...other,
      managerId:other.managerId===id?null:other.managerId,backupId:other.backupId===id?null:other.backupId});
    }
    if(event?.detail===0)name.focus();
    render();status.textContent='Role removed from this session. References to that role were cleared where present.';
   });
   for(const control of [modify,prepare,remove])keepMeetingFocusVisible(control,()=>disposed||generation!==version);
   const actions=node('div');actions.className='cw-role-actions';actions.append(modify,prepare,remove);
   row.append(heading,label,...details,actions);rows.append(row);
  }
  setText(matchCount,'Showing '+view.rows.length+' of '+roles.size+' recorded roles.'+(roles.size&&!view.rows.length?' No matches. Clear or change filters.':''));
  const t=view.totals;setText(availabilityCount,'Entire roster (from your notes, not live verified): '+t['manual-available']+' session available; '+t['setup-needed']+' setup needed; '+t.unavailable+' unavailable; '+t.unknown+' unknown.');
 }
 function submit(event){
  event.preventDefault();
  if(disposed||roles.size>=MAX_ROLES)return;
  const label=cleanRole(name.value);
  if(!label||!PROVIDERS.includes(provider.value)){status.textContent='Enter a short role label and choose a provider. No links or credentials.';return;}
  if([...roles.values()].some(role=>roleKey(role.name)===roleKey(label))){status.textContent='That role label is already recorded. Use a clearly distinct role name.';return;}
  roles.set(++sequence,{name:label,provider:provider.value,...emptyDetails()});name.value='';provider.value='';render();
  status.textContent='Manual role recorded. No connection was made.';
 }
 form.addEventListener('submit',submit);render();
 const dispose=()=>{
  if(disposed)return;disposed=true;
  try { rosterBackup.dispose(); } finally {
  try { bulk.dispose(); } finally { roles.clear();clearEditor();clearDraft();scrubRows();name.value='';provider.value='';name.disabled=provider.disabled=add.disabled=selectText.disabled=clearGuide.disabled=true;
  for(const control of [team,manager,backup,capability,availability,save,cancelEdit])control.disabled=true;
  clearFilters();for(const control of filters)control.disabled=true;query.removeEventListener('input',refreshFinder);for(const control of filters.slice(1,4))control.removeEventListener('change',refreshFinder);setText(matchCount,'');setText(availabilityCount,'');
  setText(count,'');setText(status,'');form.removeEventListener('submit',submit);edit.removeEventListener('submit',saveDetails);cancelEdit.removeEventListener('click',cancelDetails);
  }
  }
 };
 dispose.recipientReadiness=name=>disposed?null:recordedRecipientReadiness(roles,name);
 return dispose;
}
