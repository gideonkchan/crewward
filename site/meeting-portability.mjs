// Owner-reviewed, text-only meeting notes. No provider proof, IDs, task links,
// role identities, receipts, permissions, persistence, or automatic copying.
import {keepMeetingFocusVisible} from './meeting-followup.mjs';
export const MAX_MEETING_BACKUP_RECORDS=20;
export const MAX_MEETING_BACKUP_CHARS=1500000;
export const MEETING_LIMITS={title:120,summary:1600,decisions:2200,recap:6500,transcript:24000};
const schema=1,kind='crewward-recorded-meeting-notes';
const core=['title','summary','decisions'],details=['recap','transcript'],all=[...core,...details];
const object=x=>x&&typeof x==='object'&&!Array.isArray(x);
const exact=(x,keys)=>object(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const unsafe=/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ud800-\udfff]/u;
function plain(value,key,optional=false){
 return typeof value==='string'&&value===value.trim()&&value.length<=MEETING_LIMITS[key]&&
  (optional||value.length>0)&&!unsafe.test(value)&&!value.includes('\r')&&
  (key!=='title'||!/[\n\t]/u.test(value));
}
function checkRecord(record){
 if(!object(record)||!core.every(k=>Object.hasOwn(record,k))||Object.keys(record).some(k=>!all.includes(k)))return false;
 return core.every(k=>plain(record[k],k,k==='decisions'))&&details.every(k=>!Object.hasOwn(record,k)||plain(record[k],k));
}
const normalize=record=>{
 const clean={title:record.title,summary:record.summary,decisions:record.decisions};
 for(const key of details)if(Object.hasOwn(record,key))clean[key]=record[key];
 return clean;
};
function checkRecords(records){
 if(!Array.isArray(records)||records.length<1||records.length>MAX_MEETING_BACKUP_RECORDS)return {ok:false,code:'size'};
 for(const record of records)if(!checkRecord(record))return {ok:false,code:'invalid'};
 const clean=records.map(normalize);
 const identities=clean.map(({title,summary,decisions})=>JSON.stringify([title,summary,decisions]));
 if(new Set(identities).size!==identities.length)return {ok:false,code:'duplicate'};
 return {ok:true,records:clean};
}
const packet=records=>({schema,kind,records});
function counts(records){
 return {count:records.length,recaps:records.filter(r=>Object.hasOwn(r,'recap')).length,transcripts:records.filter(r=>Object.hasOwn(r,'transcript')).length};
}
export function createMeetingBackup(records,{includeRecap=false,includeTranscript=false}={}){
 if(!Array.isArray(records)||records.length<1||records.length>MAX_MEETING_BACKUP_RECORDS)return {ok:false,code:'size'};
 if(typeof includeRecap!=='boolean'||typeof includeTranscript!=='boolean')return {ok:false,code:'invalid'};
 const selected=[];
 for(const record of records){
   if(!exact(record,all))return {ok:false,code:'invalid'};
   const row={title:record.title,summary:record.summary,decisions:record.decisions};
   if(includeRecap&&record.recap!=='')row.recap=record.recap;
   if(includeTranscript&&record.transcript!=='')row.transcript=record.transcript;
   selected.push(row);
 }
 const checked=checkRecords(selected);if(!checked.ok)return checked;
 const text=JSON.stringify(packet(checked.records),null,2);
 if(text.length>MAX_MEETING_BACKUP_CHARS)return {ok:false,code:'size'};
 return {ok:true,text,...counts(checked.records)};
}
export function parseMeetingBackup(source){
 if(typeof source!=='string'||source.length>MAX_MEETING_BACKUP_CHARS)return {ok:false,code:'size'};
 let raw;try{raw=JSON.parse(source);}catch{return {ok:false,code:'invalid'};}
 if(!exact(raw,['schema','kind','records'])||raw.schema!==schema||raw.kind!==kind)return {ok:false,code:'invalid'};
 const checked=checkRecords(raw.records);if(!checked.ok)return checked;
 const text=source.replace(/\r\n/gu,'\n').trim(),canonical=packet(checked.records);
 if(text!==JSON.stringify(canonical,null,2)&&text!==JSON.stringify(canonical))return {ok:false,code:'noncanonical'};
 return {...checked,...counts(checked.records)};
}
const messages={
 size:'Use a backup with 1–20 meetings and no more than 1,500,000 characters.',
 invalid:'The selected notes are not portable or this is not a valid CrewWard meeting backup. No records changed.',
 duplicate:'Two records have the same title, executive summary and decisions. Select or restore distinct records only.',
 noncanonical:'Paste the exact CrewWard-exported backup without editing its JSON.',
};
const countText=r=>r.count+' meeting notes · '+r.recaps+' detailed recaps · '+r.transcripts+' transcripts';
export function mountMeetingPortability(root,doc,{readRecords,hasDraft,onRestore,scrub}){
 const node=(tag,text)=>{const n=doc.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
 const button=text=>{const b=node('button',text);b.type='button';return b;};
 const box=node('details');box.className='cw-meeting-portability';
 if(box.style)Object.assign(box.style,{minInlineSize:'0',overflowWrap:'anywhere',padding:'8px',border:'1px solid #7599b5',borderRadius:'.75rem',marginBlock:'16px'});
 const summary=node('summary','Local meeting notes backup');if(summary.style)summary.style.fontWeight='700';
 const help=node('p','Select the recorded meetings you want to keep. By default, the backup contains titles, executive summaries and decisions only. Detailed recaps and transcripts may be sensitive; include them only if necessary. Keep copied notes private. Nothing is copied, saved or sent automatically.');
 const list=node('div');list.className='cw-meeting-backup-selection';
 list.setAttribute('aria-label','Choose recorded meetings to back up');
 const recap=node('input');recap.type='checkbox';recap.name='meeting-backup-include-recap';recap.autocomplete='off';
 const transcript=node('input');transcript.type='checkbox';transcript.name='meeting-backup-include-transcript';transcript.autocomplete='off';
 const rlabel=node('label');rlabel.append(recap,node('span',' Include detailed recaps (may be private)'));
 const tlabel=node('label');tlabel.append(transcript,node('span',' Include transcripts (may be private)'));
 const prepare=button('Review meeting backup'),clearExport=button('Clear meeting backup preview');
 const actions=node('div');actions.className='cw-meeting-backup-actions';actions.append(prepare,clearExport);
 const exportStatus=node('p');exportStatus.setAttribute('role','status');
 const output=node('textarea');output.name='meeting-backup-output';output.rows=6;output.readOnly=true;output.autocomplete='off';output.spellcheck=false;
 const outputLabel=node('label','Review and copy the backup JSON ');outputLabel.append(output);outputLabel.hidden=true;
 const importTitle=node('h4','Restore meeting notes');
 const importHelp=node('p','Restore only into an empty meeting session with no unsaved meeting draft. These are owner-entered notes, not a verified meeting or approval. Existing task records, roles, handoffs and old meeting IDs are never restored or linked. New local follow-ups can be created deliberately afterward.');
 const input=node('textarea');input.name='meeting-backup-input';input.rows=6;input.autocomplete='off';input.spellcheck=false;
 const inputLabel=node('label','Paste the exact backup JSON ');inputLabel.append(input);
 const review=button('Review meeting restore'),clearInput=button('Clear pasted meeting backup');
 const importActions=node('div');importActions.className='cw-meeting-backup-actions';importActions.append(review,clearInput);
 const status=node('p');status.setAttribute('role','status');
 const preview=node('div');preview.className='cw-meeting-backup-review';preview.hidden=true;
 const previewTitle=node('p');previewTitle.setAttribute('aria-live','polite');
 const previewRows=node('ol');preview.append(previewTitle,previewRows);
 const confirm=button('Restore reviewed meeting notes');confirm.disabled=true;
 for(const el of [actions,importActions])if(el.style)Object.assign(el.style,{display:'flex',flexWrap:'wrap',gap:'16px',minInlineSize:'0',marginBlock:'12px'});
 for(const el of [output,input])if(el.style)Object.assign(el.style,{display:'block',boxSizing:'border-box',width:'100%',minInlineSize:'0',maxInlineSize:'100%',resize:'vertical',whiteSpace:'pre-wrap',overflowWrap:'anywhere',marginBlock:'12px 16px'});
 for(const el of [recap,transcript])if(el.style)el.style.flexShrink='0';
 for(const el of [rlabel,tlabel])if(el.style)Object.assign(el.style,{display:'flex',gap:'12px',alignItems:'start',marginBlock:'12px'});
 if(previewRows.style)Object.assign(previewRows.style,{paddingInlineStart:'1.5rem',overflowWrap:'anywhere',whiteSpace:'pre-wrap'});
 box.append(summary,help,list,rlabel,tlabel,actions,exportStatus,outputLabel,importTitle,importHelp,inputLabel,importActions,status,preview,confirm);root.append(box);
 let disposed=false,reviewed=null,choices=[],choiceListeners=[];
 const handlers=[];
 const listen=(el,event,fn)=>{el.addEventListener(event,fn);handlers.push([el,event,fn]);};
 const setText=(el,text)=>{scrub(el);el.textContent=text;};
 const keep=el=>{if(el.style)keepMeetingFocusVisible(el,()=>disposed);};
 function clearOutput(message=''){output.value='';outputLabel.hidden=true;clearExport.disabled=true;setText(exportStatus,message);}
 function clearReview(message=''){
   reviewed=null;confirm.disabled=true;preview.hidden=true;setText(previewTitle,'');scrub(previewRows);previewRows.replaceChildren();setText(status,message);
 }
 function retireChoices(){
   for(const [control,fn] of choiceListeners){control.removeEventListener('change',fn);control.checked=false;control.value='';control.disabled=true;}
   choiceListeners=[];choices=[];scrub(list);list.replaceChildren();
 }
 function selected(){return choices.filter(c=>c.control.checked).map(c=>c.record);}
 function selectionChanged(){if(!disposed){clearOutput('Selection changed. Review again before copying.');prepare.disabled=selected().length===0;}}
 function refresh(){
   if(disposed)return;
   const hadDraft=!!input.value;input.value='';clearOutput();clearReview(hadDraft?'Meeting list changed. Pasted backup cleared.':'');
   retireChoices();recap.checked=false;transcript.checked=false;
   const records=readRecords();
   for(const [i,record] of records.entries()){
     const control=node('input');control.type='checkbox';control.name='meeting-backup-choice';control.value=String(i);control.autocomplete='off';if(control.style)control.style.flexShrink='0';
     const label=node('label');if(label.style)Object.assign(label.style,{display:'flex',gap:'12px',alignItems:'start',marginBlock:'12px',overflowWrap:'anywhere'});label.append(control,node('span',record.title));list.append(label);
     const entry={control,record};choices.push(entry);
     const change=()=>{if(!disposed&&choices.includes(entry))selectionChanged();};
     control.addEventListener('change',change);choiceListeners.push([control,change]);keep(control);
   }
   if(!records.length)list.append(node('p','No meeting notes recorded yet.'));
   recap.disabled=transcript.disabled=!records.length;prepare.disabled=true;
   input.disabled=review.disabled=records.length>0;
 }
 listen(recap,'change',selectionChanged);listen(transcript,'change',selectionChanged);
 listen(prepare,'click',()=>{
   if(disposed)return;clearOutput();const selectedRecords=selected();
   const result=createMeetingBackup(selectedRecords,{includeRecap:recap.checked,includeTranscript:transcript.checked});
   if(!result.ok){setText(exportStatus,messages[result.code]);return;}
   output.value=result.text;outputLabel.hidden=false;clearExport.disabled=false;
   setText(exportStatus,countText(result)+'. Review this private text before copying.');
   output.focus?.();output.setSelectionRange?.(0,0);output.scrollTop=0;
 });
 listen(clearExport,'click',()=>{if(!disposed)clearOutput('Backup preview cleared.');});
 const changed=()=>{if(!disposed)clearReview('Review the pasted backup before restoring.');};
 listen(input,'input',changed);listen(input,'change',changed);
 listen(clearInput,'click',()=>{if(!disposed){input.value='';clearReview('Pasted backup cleared.');}});
 listen(review,'click',()=>{
   if(disposed)return;clearReview();
   if(readRecords().length){setText(status,'Restore only into an empty meeting session. Existing notes are not overwritten.');return;}
   if(hasDraft()){setText(status,'Finish or clear the unsaved meeting draft before restoring.');return;}
   const source=input.value,result=parseMeetingBackup(source);
   if(!result.ok){setText(status,messages[result.code]);return;}
   reviewed={source};setText(status,'Reviewed only. Confirm to restore the entire list as unverified notes.');
   setText(previewTitle,countText(result));preview.hidden=false;
   for(const [i,record] of result.records.entries()){
     const row=node('li');row.dir='auto';
     row.append(node('strong','Record '+(i+1)+': '+record.title),node('p','Executive summary: '+record.summary),
       node('p','Decisions: '+(record.decisions||'Not recorded')),
       node('p','Detailed recap: '+(Object.hasOwn(record,'recap')?'Included':'Omitted')+' · Transcript: '+(Object.hasOwn(record,'transcript')?'Included':'Omitted')));
     previewRows.append(row);
   }
   confirm.disabled=false;
 });
 listen(confirm,'click',()=>{
   if(disposed||!reviewed||confirm.disabled)return;
   if(input.value!==reviewed.source||readRecords().length||hasDraft()){clearReview('Meeting notes, draft or backup changed. Review again; nothing was restored.');return;}
   const result=parseMeetingBackup(input.value);
   if(!result.ok){clearReview('Invalid backup. Nothing was restored.');return;}
   input.value='';clearReview();
   if(onRestore(result.records)!==true){setText(status,'Nothing was restored. Review again.');return;}
   setText(status,result.count+' meeting notes restored, source unverified. No task or handoff links were restored.');
 });
 listen(box,'toggle',()=>{
   if(!disposed&&!box.open){input.value='';clearReview();clearOutput();for(const c of choices)c.control.checked=false;recap.checked=false;transcript.checked=false;prepare.disabled=true;}
 });
 for(const control of [summary,recap,transcript,prepare,clearExport,output,input,review,clearInput,confirm])keep(control);
 refresh();
 return {refresh,dispose(){
   if(disposed)return;disposed=true;input.value='';clearReview();clearOutput();retireChoices();recap.checked=transcript.checked=false;
   for(const [el,event,fn] of handlers.splice(0))el.removeEventListener(event,fn);
   for(const control of [recap,transcript,prepare,clearExport,output,input,review,clearInput,confirm])control.disabled=true;
   box.open=false;box.remove();
 }};
}
