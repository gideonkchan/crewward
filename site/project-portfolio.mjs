import {clearRenderedMeetingText} from './private-meetings.mjs';
import {keepMeetingFocusVisible} from './meeting-followup.mjs';

export const maxProjects=40;
const maxName=80;
const reserved='unassigned';
const nameKey=value=>value.normalize('NFKC').replace(/\s+/gu,' ').trim().toLowerCase();
const control=/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const text=(value,max)=>typeof value==='string'&&!!value.trim()&&value.length<=max&&!control.test(value);
// Existing inbox labels may contain legitimate joiners (for example emoji).
// Keep that domain's validated single-line label boundary for projection.
const taskText=(value,max)=>typeof value==='string'&&!!value.trim()&&value.length<=max&&!/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value);
function checkedTasks(tasks){
  if(!Array.isArray(tasks)||tasks.length>200)return null;
  const found=new Map();
  for(const task of tasks){
    if(!task||typeof task.id!=='string'||!/^task-[1-9][0-9]{0,4}$/u.test(task.id)||found.has(task.id)||
      !Number.isSafeInteger(task.version)||task.version<1||!taskText(task.title,160)||!taskText(task.owner,80)||
      !['open','blocked','done'].includes(task.status)||typeof task.evidenceUrl!=='string'||
      (task.handoff!==null&&(!task.handoff||typeof task.handoff!=='object'||task.status==='done'||task.handoff.from!==task.owner||!taskText(task.handoff.to,80))))return null;
    found.set(task.id,task);
  }
  return found;
}
function classification(task){
  if(task.status==='open')return ['open','Open'];
  if(task.status==='blocked')return ['waiting','Waiting'];
  return task.evidenceUrl?['doneWithLink','Done · link unverified']:['doneNoLink','Done · no evidence link'];
}
function bucket(id,name){
  return {id,name,counts:{open:0,waiting:0,doneNoLink:0,doneWithLink:0,pendingHandoffs:0},rows:[]};
}

// Session-only annotations keyed by the inbox's internal immutable task ID.
// Project labels are not provider/project identity, and never change the task.
export function createProjectPortfolio(){
  const projects=new Map(),tags=new Map();
  let disposed=false,sequence=0;
  const fail=code=>({ok:false,code});
  function prune(current){
    for(const [id,project] of tags)if(!current.has(id)||!projects.has(project))tags.delete(id);
  }
  function add(raw){
    if(disposed)return fail('disposed');
    const name=typeof raw==='string'?raw.trim():null;
    // Check controls before trim so a newline or bidi marker cannot disappear.
    if(!name||raw.length>maxName||!text(name,maxName)||control.test(raw)||nameKey(name)===reserved)return fail('invalid-name');
    if([...projects.values()].some(existing=>nameKey(existing)===nameKey(name)))return fail('duplicate-name');
    if(projects.size>=maxProjects)return fail('project-limit');
    const project={id:'project-'+(++sequence),name};
    projects.set(project.id,name);return {ok:true,project};
  }
  function assign(tasks,input){
    if(disposed)return fail('disposed');
    const current=checkedTasks(tasks);
    if(!current)return fail('invalid-task-snapshot');
    prune(current);
    const task=current.get(input?.id);
    if(!task)return fail('missing-task');
    if(task.version!==input.version)return fail('stale-task');
    const previous=tags.get(task.id)??null;
    if(previous!==input.expectedProject)return fail('stale-project');
    const next=input.projectId;
    if(next!==null&&!projects.has(next))return fail('missing-project');
    if(previous===next)return {ok:true,changed:false};
    if(next===null)tags.delete(task.id);else tags.set(task.id,next);
    return {ok:true,changed:true};
  }
  function read(tasks){
    if(disposed)return fail('disposed');
    const current=checkedTasks(tasks);
    if(!current)return fail('invalid-task-snapshot');
    prune(current);
    const groups=new Map([...projects].map(([id,name])=>[id,bucket(id,name)]));
    groups.set(null,bucket(null,'Unassigned'));
    const choices=[];
    for(const task of [...current.values()].sort((a,b)=>Number(a.id.slice(5))-Number(b.id.slice(5)))){
      const projectId=tags.get(task.id)??null,group=groups.get(projectId);
      const [kind,label]=classification(task),handoff=Boolean(task.handoff);
      group.counts[kind]++;
      if(handoff)group.counts.pendingHandoffs++;
      const row={id:task.id,version:task.version,title:task.title,owner:task.owner,projectId,label,handoff};
      // No evidence URL, handoff recipient/note, done condition, history,
      // receipt, draft, provider detail or actual activity in the projection.
      group.rows.push(row);choices.push(row);
    }
    return {ok:true,projects:[...projects].map(([id,name])=>({id,name})),groups:[...groups.values()],choices,total:current.size};
  }
  return {add,assign,read,dispose(){disposed=true;projects.clear();tags.clear();sequence=0;}};
}

const errorMessages={
  'invalid-name':'Enter a single-line project name up to 80 characters, other than Unassigned.',
  'duplicate-name':'A matching project name is already registered.',
  'project-limit':'This session has its limit of 40 projects.',
  'missing-task':'That task is no longer in the current inbox. Choose a current task.',
  'stale-task':'That task changed. Choose it again before tagging.',
  'stale-project':'Its project tag changed. Choose the task again.',
  'missing-project':'Choose a registered project or Unassigned.',
  'invalid-task-snapshot':'Project counts unavailable: the current task records could not be checked.',
};
const number=id=>id.slice('task-'.length);
const plural=(count,word)=>count+' '+word+(count===1?'':'s');
export function mountProjectPortfolio(root,doc,{readTasks,openTask}){
  const state=createProjectPortfolio();
  const node=(tag,value)=>{const el=doc.createElement(tag);if(value!==undefined)el.textContent=value;return el;};
  const button=(value)=>{const el=node('button',value);el.type='button';return el;};
  const panel=node('section');panel.className='cw-project-portfolio';panel.setAttribute('aria-labelledby','cw-projects-heading');
  const heading=node('h3','Project portfolio');heading.id='cw-projects-heading';
  const note=node('p','Register project labels and explicitly tag recorded tasks. Each task has at most one project tag. Tags do not change task ownership, handoffs, evidence or completion and do not link a repository or provider. Everything is local to this workspace session; project labels and tags are not included in task backups or spreadsheets. Use non-sensitive names.');
  const register=node('form');register.autocomplete='off';
  const nameLabel=node('label','Project name ');
  const name=node('input');name.name='project-name';name.autocomplete='off';name.required=true;
  nameLabel.append(name);
  const add=button('Register project');add.type='submit';register.append(nameLabel,add);
  const editor=node('form');editor.autocomplete='off';
  const taskLabel=node('label','Recorded task ');
  const taskChoice=node('select');taskChoice.name='portfolio-task';taskLabel.append(taskChoice);
  const projectLabel=node('label','Project tag ');
  const projectChoice=node('select');projectChoice.name='portfolio-project';projectLabel.append(projectChoice);
  const selectedInfo=node('p');selectedInfo.id='cw-portfolio-selected';selectedInfo.setAttribute('aria-live','polite');
  const apply=button('Apply project tag');apply.type='submit';apply.disabled=true;
  apply.setAttribute('aria-describedby',selectedInfo.id);
  editor.append(taskLabel,projectLabel,selectedInfo,apply);
  const status=node('p');status.setAttribute('role','status');
  const countsHeading=node('h4','Recorded work by project');
  const countNote=node('p','Each task is counted once as open, waiting, done with no evidence link, or done with an unverified link. Pending handoffs are a separate count. Open is not evidence of active agent work.');
  const totals=node('p');totals.setAttribute('aria-live','polite');
  const groups=node('div');groups.className='cw-project-groups';
  panel.append(heading,note,register,node('h4','Tag an existing task'),editor,status,countsHeading,countNote,totals,groups);root.append(panel);
  let disposed=false,selection=null,choices=new Map(),projectNames=new Map(),groupViews=new Map(),listeners=[];
  for(const control of [name,add,taskChoice,projectChoice,apply])keepMeetingFocusVisible(control,()=>disposed);
  function setText(el,value){if(el.textContent!==value){clearRenderedMeetingText(el);el.textContent=value;}}
  function option(select,value,label){const opt=node('option',label);opt.value=value;select.append(opt);}
  const tagValue=id=>id??reserved;
  function clearSelect(select){
    select.value='';clearRenderedMeetingText(select);select.replaceChildren();
  }
  function clearGroups(){
    for(const {control,handler,retire} of listeners){retire();control.removeEventListener('click',handler);control.disabled=true;}
    listeners=[];
    clearRenderedMeetingText(groups);groups.replaceChildren();groupViews.clear();
  }
  function bindRow(button,handler){
    let live=true;
    const click=()=>{if(!disposed&&live)handler();};
    button.addEventListener('click',click);keepMeetingFocusVisible(button,()=>disposed||!live);
    listeners.push({control:button,handler:click,retire(){live=false;}});
  }
  function clearSelection(){
    selection=null;taskChoice.value='';projectChoice.value='';projectChoice.disabled=true;apply.disabled=true;
    setText(selectedInfo,'Choose an existing recorded task to tag, move or unassign.');
  }
  function choose(id){
    const row=choices.get(id);
    if(!row){clearSelection();return false;}
    selection={id:row.id,version:row.version,expectedProject:row.projectId};
    taskChoice.value=row.id;projectChoice.disabled=false;projectChoice.value=tagValue(row.projectId);apply.disabled=true;
    setText(selectedInfo,'Current tag: '+(row.projectId===null?'Unassigned':projectNames.get(row.projectId))+'. Choose a different tag and apply it.');
    return true;
  }
  function error(code){setText(status,(errorMessages[code]??'The project tag was not recorded.')+' No task state was changed.');}
  function render(){
    if(disposed)return;
    const expanded=new Set([...groupViews].filter(([,details])=>details.open).map(([id])=>id));
    // Only preserve an unsubmitted choice while the selected record and tag are identical.
    const oldSelection=selection,oldTarget=projectChoice.value;
    clearGroups();clearSelect(taskChoice);clearSelect(projectChoice);
    choices.clear();projectNames.clear();
    const snapshot=state.read(readTasks());
    option(taskChoice,'','Choose a recorded task');
    option(projectChoice,'','Choose a project tag');
    option(projectChoice,reserved,'Unassigned');
    clearSelection();
    if(!snapshot.ok){
      taskChoice.disabled=true;setText(totals,'Project counts unavailable.');error(snapshot.code);return;
    }
    taskChoice.disabled=!snapshot.choices.length;
    for(const row of snapshot.choices){
      choices.set(row.id,row);option(taskChoice,row.id,'#'+number(row.id)+' · '+row.title+' · Owner: '+row.owner);
    }
    for(const project of snapshot.projects){projectNames.set(project.id,project.name);option(projectChoice,project.id,project.name);}
    if(oldSelection){
      const row=choices.get(oldSelection.id);
      if(row?.version===oldSelection.version&&row.projectId===oldSelection.expectedProject){
        choose(row.id);
        if(oldTarget===reserved||projectNames.has(oldTarget)){projectChoice.value=oldTarget;targetChanged();}
      }else setText(status,'The selected task or tag changed. Choose it again before applying a tag.');
    }
    setText(totals,plural(snapshot.projects.length,'registered project')+' · '+plural(snapshot.total,'recorded task'));
    for(const group of snapshot.groups){
      const article=node('article');article.className='cw-project-group';
      const title=node('h4',group.name);title.className='cw-project-name';
      const c=group.counts;
      const count=node('p',plural(group.rows.length,'task')+' · '+c.open+' open · '+c.waiting+' waiting · '+c.doneNoLink+
        ' done (no evidence link) · '+c.doneWithLink+' done (link unverified) · '+plural(c.pendingHandoffs,'pending handoff')+' (separate)');
      count.className='cw-project-counts';
      article.append(title,count);
      if(group.rows.length){
        const details=node('details'),summary=node('summary','Show recorded tasks'),list=node('ol');
        details.open=expanded.has(group.id);
        keepMeetingFocusVisible(summary,()=>disposed);
        groupViews.set(group.id,details);
        for(const row of group.rows){
          const li=node('li'),id=row.id,version=row.version,projectId=row.projectId;
          const taskTitle=node('p',row.title);taskTitle.id='cw-portfolio-title-'+id;taskTitle.className='cw-portfolio-task-title';
          const owner=node('p','Owner: '+row.owner);
          const label=node('p',row.label+' (operator recorded)'+(row.handoff?' · handoff pending':''));
          const actionRow=node('div');actionRow.className='cw-portfolio-row-actions';
          const open=button('Open task #'+number(id));open.setAttribute('aria-describedby',taskTitle.id);
          const tag=button('Choose tag #'+number(id));tag.setAttribute('aria-describedby',taskTitle.id);
          function currentRow(){
            const fresh=state.read(readTasks());
            const current=fresh.ok?fresh.choices.find(t=>t.id===id):null;
            if(!current||current.version!==version||current.projectId!==projectId){
              render();setText(status,'The task or project tag changed. Choose the current record again.');return false;
            }
            return true;
          }
          bindRow(open,()=>{if(currentRow()&&!openTask(id))setText(status,'The task could not be opened. Review the current inbox.');});
          bindRow(tag,()=>{if(currentRow()&&choose(id))projectChoice.focus();});
          actionRow.append(open,tag);li.append(taskTitle,owner,label,actionRow);list.append(li);
        }
        details.append(summary,list);article.append(details);
      }
      groups.append(article);
    }
  }
  function targetChanged(){
    if(disposed||!selection){apply.disabled=true;return;}
    const target=projectChoice.value;
    apply.disabled=!(target===reserved||projectNames.has(target))||target===tagValue(selection.expectedProject);
  }
  function taskChanged(){if(!disposed)choose(taskChoice.value);}
  function addProject(event){
    event.preventDefault();if(disposed)return;
    const result=state.add(name.value);
    if(!result.ok){error(result.code);return;}
    name.value='';render();setText(status,'Project label registered. No tasks were assigned automatically.');name.focus();
  }
  function applyTag(event){
    event.preventDefault();if(disposed||!selection||apply.disabled)return;
    if(taskChoice.value!==selection.id){clearSelection();error('stale-task');return;}
    const target=projectChoice.value;
    if(target!==reserved&&!projectNames.has(target)){error('missing-project');return;}
    const result=state.assign(readTasks(),{...selection,projectId:target===reserved?null:target});
    const id=selection.id;
    if(!result.ok){clearSelection();render();error(result.code);return;}
    clearSelection();render();choose(id);
    setText(status,result.changed?'Project tag recorded. Task ownership, status, evidence and handoffs are unchanged.':'Project tag was already recorded.');
    taskChoice.focus();
  }
  register.addEventListener('submit',addProject);editor.addEventListener('submit',applyTag);
  taskChoice.addEventListener('change',taskChanged);projectChoice.addEventListener('change',targetChanged);
  function hide(){
    if(disposed)return;
    // A hidden portfolio must not retain task titles outside the active view.
    // Keep only annotation state; rebuild from the current inbox on return.
    selection=null;name.value='';clearSelect(taskChoice);clearSelect(projectChoice);
    choices.clear();projectNames.clear();clearGroups();
    taskChoice.disabled=projectChoice.disabled=apply.disabled=true;
    setText(selectedInfo,'');setText(status,'');setText(totals,'');
  }
  return {
    render,hide,
    dispose(){
      if(disposed)return;disposed=true;selection=null;name.value='';clearSelect(taskChoice);clearSelect(projectChoice);
      choices.clear();projectNames.clear();clearGroups();setText(selectedInfo,'');setText(status,'');setText(totals,'');
      state.dispose();register.removeEventListener('submit',addProject);editor.removeEventListener('submit',applyTag);
      taskChoice.removeEventListener('change',taskChanged);projectChoice.removeEventListener('change',targetChanged);
      name.disabled=add.disabled=taskChoice.disabled=projectChoice.disabled=apply.disabled=true;
    }
  };
}
