import {parseTaskImport,maxImportChars} from './task-import.mjs';
import {clearRenderedMeetingText} from './private-meetings.mjs';
import {keepMeetingFocusVisible} from './meeting-followup.mjs';

const header=['Task ID','Task','Owner','Done when','Due date','Status','Next action'];
const scopeLabels={all:'All unfinished (open and waiting)',open:'Open only',waiting:'Waiting only'};
const reasonLabels={
  done:'Completed tasks',
  pending:'Pending handoffs',
  outside:'Outside selected status scope',
  ambiguousId:'Ambiguous task ID (duplicate in current inbox)',
  ambiguousPair:'Duplicate title and owner (normalized import match)',
  nonportable:'Nonportable ID or task text, invalid date, or missing waiting step',
  unsafeLiteral:'Unsafe spreadsheet formula or leading quote',
};
const shortKey=/^#?[A-Za-z0-9][A-Za-z0-9._/#-]{0,79}$/u;
const forbidden=/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const keyFor=value=>value.normalize('NFKC').replace(/\s+/gu,' ').toLowerCase();
const pairFor=task=>typeof task.title==='string'&&typeof task.owner==='string'?JSON.stringify([keyFor(task.title),keyFor(task.owner)]):null;
function plain(value,max,optional=false){
  return typeof value==='string'&&value.length<=max&&(optional||!!value)&&value===value.trim()&&!forbidden.test(value);
}
function date(value){
  if(value==='')return true;
  if(!/^\d{4}-\d\d-\d\d$/u.test(value)||value.startsWith('0000-'))return false;
  const time=Date.parse(value+'T00:00:00.000Z');
  return Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===value;
}
// Conservative plain-TSV boundary. Don't prepend apostrophes or otherwise
// transform content: that would change the recorded fields on re-import.
const unsafe=value=>/^[=+\-@'"]/u.test(value.normalize('NFKC').trimStart());
function countMatches(tasks,identity){
  const counts=new Map();
  for(const task of tasks){
    if(!task||typeof task!=='object')continue;
    const key=identity(task);
    if(key!==null)counts.set(key,(counts.get(key)??0)+1);
  }
  return counts;
}

// The complete session inbox is input, not the current search/status view.
// Every omitted task has exactly one reason. Never emit a truncated list.
export function exportTaskPlans(tasks,scope='all'){
  if(!Object.hasOwn(scopeLabels,scope)||!Array.isArray(tasks)||tasks.length>200)return {ok:false,code:'invalid-scope-or-size'};
  const byKey=countMatches(tasks,t=>typeof t.key==='string'?keyFor(t.key):null);
  const byPair=countMatches(tasks,pairFor);
  const excluded=Object.fromEntries(Object.keys(reasonLabels).map(reason=>[reason,0]));
  const rows=[];
  for(const task of tasks){
    if(!task||typeof task!=='object'){excluded.nonportable++;continue;}
    if(task.status==='done'){excluded.done++;continue;}
    if(task.handoff){excluded.pending++;continue;}
    if(!['open','blocked'].includes(task.status)){excluded.nonportable++;continue;}
    if(scope!=='all'&&task.status!==(scope==='waiting'?'blocked':'open')){excluded.outside++;continue;}
    const {key,title,owner,doneWhen,dueDate,nextAction,status}=task;
    if(typeof key==='string'&&(byKey.get(keyFor(key))??0)>1){excluded.ambiguousId++;continue;}
    const pair=pairFor(task);
    if(pair!==null&&(byPair.get(pair)??0)>1){excluded.ambiguousPair++;continue;}
    if(!plain(key,80)||!shortKey.test(key)||key.includes('//')||key.endsWith('/')||key!==keyFor(key)||
      !plain(title,160)||!plain(owner,80)||!plain(doneWhen,1000)||!plain(dueDate,10,true)||!date(dueDate)||
      !plain(nextAction,300,true)||(status==='blocked'&&!nextAction)){
      excluded.nonportable++;continue;
    }
    const row=[key,title,owner,doneWhen,dueDate,status==='blocked'?'waiting':'open',nextAction];
    if(row.some(unsafe)){excluded.unsafeLiteral++;continue;}
    rows.push(row);
  }
  const count=rows.length,total=tasks.length;
  if(!count)return {ok:true,text:'',count,total,excluded};
  const text=[header,...rows].map(row=>row.join('\t')).join('\n');
  if(text.length>maxImportChars)return {ok:false,code:'too-large',count,total,excluded};
  // Fail closed if the shared import reader could change even one field.
  const parsed=parseTaskImport(text);
  if(!parsed.ok||parsed.issues.length||parsed.plans.length!==count||parsed.plans.some((row,i)=>
    JSON.stringify([row.key,row.title,row.owner,row.doneWhen,row.dueDate,row.status==='blocked'?'waiting':row.status,row.nextAction])!==JSON.stringify(rows[i])))
    return {ok:false,code:'not-roundtrippable',count,total,excluded};
  return {ok:true,text,count,total,excluded};
}

export function mountTaskPlanExport(root,doc,inbox){
  const node=(tag,text)=>{const el=doc.createElement(tag);if(text!==undefined)el.textContent=text;return el;};
  const detail=node('details');detail.className='cw-task-plan-export';
  const summary=node('summary','Prepare task update spreadsheet (TSV)');
  const help=node('p','Review a local seven-column list for importing into an empty inbox. If Reconcile recorded task plans is available, this is also an exact update template. Scope uses all recorded session tasks, not the visible inbox filters. Completed work, pending handoffs, duplicate IDs or title/owner matches, nonportable rows and unsafe spreadsheet literals are omitted; exact omissions are counted. Plan text may be private: only use non-sensitive entries, keep copied text private. Nothing is saved, sent or copied automatically.');
  const scopeLabel=node('label','Export scope ');
  const scope=node('select');scope.name='task-export-scope';
  for(const [value,label] of Object.entries(scopeLabels)){
    const option=node('option',label);option.value=value;scope.append(option);
  }
  scope.value='all';scopeLabel.append(scope);
  const prepare=node('button','Review task spreadsheet');prepare.type='button';
  const clear=node('button','Clear task spreadsheet');clear.type='button';
  const actions=node('div');actions.className='cw-task-plan-export-actions';actions.append(prepare,clear);
  const status=node('p');status.setAttribute('role','status');
  const resultPanel=node('div');resultPanel.hidden=true;
  const totals=node('p');totals.id='cw-task-export-total';totals.setAttribute('aria-live','polite');
  const reasons=node('ul');
  const note=node('p','Copy the reviewed text manually. For a spreadsheet, set all seven columns to Plain text before pasting to preserve IDs and dates; keep the YYYY-MM-DD format and empty cells. Do not let the spreadsheet convert values. Clipboard text kept outside this session is your local copy, not live CrewWard data.');
  const outputLabel=node('label','Review and copy the exact TSV ');
  const output=node('textarea');output.name='task-export-output';output.rows=8;output.readOnly=true;output.autocomplete='off';output.setAttribute('aria-describedby',totals.id);
  output.spellcheck=false;
  outputLabel.append(output);outputLabel.hidden=true;note.hidden=true;
  resultPanel.append(totals,reasons,note,outputLabel);
  detail.append(summary,help,scopeLabel,actions,status,resultPanel);root.append(detail);
  let disposed=false,reviewed;
  for(const control of [summary,scope,prepare,clear,output])keepMeetingFocusVisible(control,()=>disposed);
  function setText(n,text){if(n.textContent!==text){clearRenderedMeetingText(n);n.textContent=text;}}
  function scrub(message=''){
    reviewed=undefined;output.value='';outputLabel.hidden=true;note.hidden=true;resultPanel.hidden=true;
    clearRenderedMeetingText(reasons);reasons.replaceChildren();setText(totals,'');setText(status,message);
  }
  function review(){
    if(disposed)return;
    scrub();
    const selected=scope.value,result=exportTaskPlans(inbox.list(),selected);
    reviewed={scope:selected,snapshot:inbox.importSnapshot()};
    if(result.excluded){
      setText(totals,scopeLabels[selected]+': '+result.count+' portable rows · '+(result.total-result.count)+' omitted · '+result.total+' recorded tasks');
      for(const [reason,count] of Object.entries(result.excluded)){
        if(count)reasons.append(node('li',reasonLabels[reason]+': '+count));
      }
      if(result.total===result.count)reasons.append(node('li','No rows omitted.'));
      resultPanel.hidden=false;
    }
    if(!result.ok){
      setText(status,result.code==='too-large'?'The entire selected portable list exceeds the paste limit. Choose a smaller status scope or use the separate JSON planning backup. No TSV was prepared.':'Could not prepare a round-trippable task spreadsheet. No TSV was prepared.');
      return;
    }
    if(!result.count){setText(status,'No portable rows in this scope. No TSV was prepared.');return;}
    output.value=result.text;outputLabel.hidden=false;note.hidden=false;
    setText(status,'Prepared '+result.count+' recorded plans. Review before copying manually; nothing was sent.');
    output.focus();
  }
  function scopeChanged(){if(!disposed)scrub('Scope changed. Review again before copying.');}
  function clearDraft(){if(!disposed)scrub('Prepared spreadsheet cleared.');}
  function closed(){if(!disposed&&!detail.open) scrub();}
  prepare.addEventListener('click',review);clear.addEventListener('click',clearDraft);
  scope.addEventListener('change',scopeChanged);detail.addEventListener('toggle',closed);
  return {
    invalidate(){if(!disposed&&reviewed&&(scope.value!==reviewed.scope||inbox.importSnapshot()!==reviewed.snapshot))scrub('Work inbox or scope changed. Review a fresh spreadsheet.');},
    hide(){if(!disposed)scrub();},
    dispose(){if(disposed)return;disposed=true;scrub();detail.open=false;scope.value='all';
      prepare.removeEventListener('click',review);clear.removeEventListener('click',clearDraft);scope.removeEventListener('change',scopeChanged);detail.removeEventListener('toggle',closed);
      scope.disabled=prepare.disabled=clear.disabled=output.disabled=true;}
  };
}
