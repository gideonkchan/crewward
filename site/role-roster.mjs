import {keepMeetingFocusVisible} from './meeting-followup.mjs';
import {clearRenderedMeetingText} from './private-meetings.mjs';

const PROVIDERS=['Codex','Claude','Other'];
const MAX_ROLES=40;
function cleanRole(raw){
 if(typeof raw!=='string')return '';
 const name=raw.trim();
 // A role label, never a credential, URL, contact address or free-form instruction.
 return name.length>0&&name.length<=80&&/[\p{L}\p{N}]/u.test(name)&&/^[\p{L}\p{N}\p{M} ._&()\[\]'\-]+$/u.test(name)&&!/(?:^|\s)(?:www\.|sk-|ghp_|github_pat_|xox[baprs]-)|\b[a-z0-9-]+\.(?:com|org|net|io|ai|app|co|hk|dev)\b/i.test(name)?name:'';
}
const roleKey=name=>name.normalize('NFKC').toLowerCase().replace(/\s+/gu,' ');
export function manualRoleGuide(name,provider){
 if(!cleanRole(name)||!PROVIDERS.includes(provider))return '';
 return ['MANUAL ROLE SETUP — NOT CONNECTED OR SENT',
  'Recorded role: '+name,'Recorded provider: '+provider,
  'Open your existing provider account and role session separately. Confirm you are in the named role before using it.',
  'Manually paste only instructions you have chosen to share. Ask the role to report verified progress and blockers in your usual workflow.',
  'CrewWard did not authenticate, connect, dispatch, assign, or record acceptance.'].join('\n');
}
export function mountRoleRoster(root,doc){
 const node=(tag,text)=>{const el=doc.createElement(tag);if(text!==undefined)el.textContent=text;return el;};
 let disposed=false,sequence=0,preparedId=null,generation=0;
 const roles=new Map();
 const section=node('section');section.className='cw-role-roster';section.setAttribute('aria-label','Manual role roster');
 const notice=node('p','Record short, non-sensitive role labels for your existing team. Manual only: these records do not connect providers, verify identities or report live agent activity. Do not enter credentials, links, addresses or private task data.');
 const form=node('form');form.autocomplete='off';
 const nameLabel=node('label','Role name ');const name=node('input');name.name='roster-name';name.maxLength=80;name.required=true;name.autocomplete='off';nameLabel.append(name);
 const providerLabel=node('label','Provider ');const provider=node('select');provider.name='roster-provider';provider.required=true;provider.autocomplete='off';providerLabel.append(provider);
 const placeholder=node('option','Choose provider');placeholder.value='';provider.append(placeholder);
 for(const p of PROVIDERS){const option=node('option',p);option.value=p;provider.append(option);}
 const add=node('button','Add manual role');add.type='submit';form.append(nameLabel,providerLabel,add);
 const status=node('p');status.setAttribute('role','status');
 const count=node('p');count.setAttribute('aria-live','polite');
 const rows=node('ul');rows.className='cw-role-lines';
 const review=node('div');review.className='cw-role-review';review.hidden=true;
 const outputLabel=node('label','Manual guidance (review, then copy manually) ');const output=node('textarea');output.name='roster-guide';output.readOnly=true;output.autocomplete='off';output.rows=8;outputLabel.append(output);
 const selectText=node('button','Select guidance text');selectText.type='button';selectText.addEventListener('click',()=>{if(!disposed&&preparedId!=null&&output.value){output.focus();output.select?.();}});
 const clearGuide=node('button','Clear guidance');clearGuide.type='button';clearGuide.addEventListener('click',event=>{
  if(disposed)return;
  if(event?.detail===0)name.focus();
  clearDraft();status.textContent='Manual guidance cleared.';
 });
 review.append(outputLabel,selectText,clearGuide);
 section.append(node('h3','Manual role roster'),notice,form,status,count,rows,review);root.append(section);
 for(const control of [name,provider,add,output,selectText,clearGuide])keepMeetingFocusVisible(control,()=>disposed);
 function clearDraft(){preparedId=null;output.value='';review.hidden=true;}
 function scrubRows(){
  generation++;
  for(const child of Array.from(rows.childNodes??rows.children??[]))clearRenderedMeetingText(child);
  rows.replaceChildren();
 }
 function render(){
  scrubRows();
  const version=generation;
  for(const [id,role] of roles){
   const row=node('li');row.className='cw-role-row';
   const heading=node('h4',role.name);heading.id='cw-roster-role-'+id;heading.dir='auto';
   const label=node('p',role.provider+' — Manual only / not connected');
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
    if(event?.detail===0)name.focus();
    render();status.textContent='Role removed from this session.';
   });
   for(const control of [prepare,remove])keepMeetingFocusVisible(control,()=>disposed||generation!==version);
   const actions=node('div');actions.className='cw-role-actions';actions.append(prepare,remove);
   row.append(heading,label,actions);rows.append(row);
  }
  count.textContent=roles.size+' of '+MAX_ROLES+' manual roles recorded.';
  add.disabled=roles.size>=MAX_ROLES;
 }
 function submit(event){
  event.preventDefault();
  if(disposed||roles.size>=MAX_ROLES)return;
  const label=cleanRole(name.value);
  if(!label||!PROVIDERS.includes(provider.value)){status.textContent='Enter a short role label and choose a provider. No links or credentials.';return;}
  if([...roles.values()].some(role=>roleKey(role.name)===roleKey(label))){status.textContent='That role label is already recorded. Use a clearly distinct role name.';return;}
  roles.set(++sequence,{name:label,provider:provider.value});name.value='';provider.value='';render();
  status.textContent='Manual role recorded. No connection was made.';
 }
 form.addEventListener('submit',submit);render();
 return ()=>{
  if(disposed)return;disposed=true;roles.clear();clearDraft();scrubRows();name.value='';provider.value='';name.disabled=provider.disabled=add.disabled=selectText.disabled=clearGuide.disabled=true;
  count.textContent='';status.textContent='';form.removeEventListener('submit',submit);
 };
}
