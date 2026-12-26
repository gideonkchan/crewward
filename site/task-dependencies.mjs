import {clearRenderedMeetingText} from './private-meetings.mjs';
import {keepMeetingFocusVisible} from './meeting-followup.mjs';

export const maxDependencyLinks=400;
const fail=code=>({ok:false,code});
const idValid=id=>typeof id==='string'&&/^task-[1-9][0-9]{0,4}$/u.test(id);
const taskLabel=(value,max)=>typeof value==='string'&&!!value.trim()&&value.length<=max&&!/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value);
function project(tasks){
  if(!Array.isArray(tasks)||tasks.length>200)return null;
  const rows=new Map();
  for(const t of tasks){
    if(!t||!idValid(t.id)||rows.has(t.id)||!Number.isSafeInteger(t.version)||t.version<1||
       !taskLabel(t.title,160)||!taskLabel(t.owner,80)||!['open','blocked','done'].includes(t.status)||
       typeof t.evidenceUrl!=='string')return null;
    const status=t.status==='done'?(t.evidenceUrl?'doneUnverified':'doneNoLink'):t.status;
    rows.set(t.id,{id:t.id,version:t.version,title:t.title,owner:t.owner,status});
  }
  return rows;
}
const edgeKey=(from,to)=>from+'>'+to;
function paths(edges,origin,reverse=false){
  const adjacency=new Map();
  for(const {from,to} of edges){
    const head=reverse?to:from, tail=reverse?from:to;
    const neighbors=adjacency.get(head)??[];neighbors.push(tail);adjacency.set(head,neighbors);
  }
  // One shortest recorded route per distinct reachable task. No exponential
  // enumeration of paths in a large diamond-shaped dependency graph.
  const seen=new Map([[origin,[]]]),queue=[origin];
  for(let i=0;i<queue.length;i++){
    const head=queue[i];
    for(const next of adjacency.get(head)??[]){
      if(seen.has(next))continue;
      seen.set(next,[...seen.get(head),next]);queue.push(next);
    }
  }
  seen.delete(origin);
  return seen;
}

// Dependencies point from a downstream task to its recorded predecessor.
// IDs are internal session identities, never title/key matches. Neither
// completion, handoffs, readiness nor external evidence is changed or verified.
export function createTaskDependencies(){
  const links=new Map();
  let revision=0,disposed=false;
  function current(tasks){
    if(disposed)return fail('disposed');
    const rows=project(tasks);
    if(!rows)return fail('invalid-task-snapshot');
    // Inbox IDs do not recycle during a sign-in. Never reattach a lost edge.
    for(const [key,{from,to}] of links)if(!rows.has(from)||!rows.has(to)){links.delete(key);revision++;}
    return {ok:true,rows};
  }
  function mutate(tasks,input,remove){
    const r=current(tasks);
    if(!r.ok)return r;
    if(!input||!idValid(input.from)||!idValid(input.to))return fail('invalid-link');
    const from=r.rows.get(input.from),to=r.rows.get(input.to);
    if(!from||!to)return fail('missing-task');
    if(input.revision!==revision||from.version!==input.fromVersion||to.version!==input.toVersion)return fail('stale-link');
    if(from.id===to.id)return fail('self-link');
    const key=edgeKey(from.id,to.id);
    if(remove){
      if(!links.has(key))return fail('missing-link');
      links.delete(key);revision++;return {ok:true};
    }
    if(links.has(key))return fail('duplicate-link');
    if(links.size>=maxDependencyLinks)return fail('link-limit');
    if(paths(links.values(),to.id).has(from.id))return fail('cycle');
    links.set(key,{from:from.id,to:to.id});revision++;return {ok:true};
  }
  function read(tasks,selectedId){
    const r=current(tasks);
    if(!r.ok)return r;
    const selected=r.rows.get(selectedId)??null;
    const rows=[...r.rows.values()],edges=[...links.values()];
    const reachable=reverse=>selected?[...paths(edges,selected.id,reverse)]
      .map(([id,path])=>({task:r.rows.get(id),path})): [];
    const predecessors=reachable(false),downstream=reachable(true);
    return {ok:true,revision,rows,totalLinks:edges.length,selected,predecessors,downstream};
  }
  function readImpact(tasks){
    const r=current(tasks);if(!r.ok)return r;
    const reverse=new Map();
    for(const {from,to} of links.values()){
      const neighbors=reverse.get(to)??[];neighbors.push(from);reverse.set(to,neighbors);
    }
    const unfinished=t=>t.status==='open'||t.status==='blocked';
    const impact=[];
    for(const task of r.rows.values()){
      if(!unfinished(task))continue;
      const seen=new Set([task.id]),queue=[task.id];let count=0;
      for(let i=0;i<queue.length;i++)for(const next of reverse.get(queue[i])??[]){
        if(seen.has(next))continue;
        seen.add(next);queue.push(next);if(unfinished(r.rows.get(next)))count++;
      }
      if(count)impact.push({task,count});
    }
    impact.sort((a,b)=>b.count-a.count||Number(a.task.id.slice(5))-Number(b.task.id.slice(5)));
    return {ok:true,revision,impact:impact.slice(0,10)};
  }
  return {add:(tasks,input)=>mutate(tasks,input,false),remove:(tasks,input)=>mutate(tasks,input,true),read,readImpact,
    dispose(){disposed=true;links.clear();revision=0;}};
}
const stateLabels={open:'Open · not recorded done',blocked:'Waiting · not recorded done',doneNoLink:'Done recorded · no evidence link',doneUnverified:'Done recorded · evidence link unverified'};
const errors={'invalid-link':'Choose two current task records.','missing-task':'A selected task is no longer available.','stale-link':'The task or dependency graph changed. Choose the current records again.','self-link':'A task cannot depend on itself.','duplicate-link':'That dependency is already recorded.','missing-link':'That dependency no longer exists.','link-limit':'This session has reached its limit of 400 dependency links.','cycle':'That link would form a dependency cycle.','invalid-task-snapshot':'Current task records could not be checked.'};
const taskNumber=id=>id.slice(5);
const label=t=>'#'+taskNumber(t.id)+' · '+t.title+' · Owner: '+t.owner;
function scrub(root,retire=false){
  // Wipe actual text nodes and form values before detaching; old controls
  // cannot retain local labels or act on the next session.
  const kind=(root.tagName??root.tag??'').toLowerCase();
  if(['select','option','button'].includes(kind)){
    if(kind!=='button'){
      root.value='';root.removeAttribute?.('value');
      if('defaultValue' in root)root.defaultValue='';
      if('selected' in root)root.selected=false;
    }
    if(retire)root.disabled=true;
  }
  for(const child of Array.from(root.children??[]))scrub(child,retire);
  clearRenderedMeetingText(root);
}

export function mountTaskDependencies(root,doc,{readTasks,openTask,canUseSession=()=>true}){
  const state=createTaskDependencies();
  const node=(tag,text)=>{const el=doc.createElement(tag);if(text!==undefined)el.textContent=text;return el;};
  const panel=node('details');panel.className='cw-task-dependencies';
  const summary=node('summary','Task dependencies (recorded)');
  const body=node('div');Object.assign(body.style,{display:'grid',gap:'16px',minInlineSize:'0',padding:'8px',overflowWrap:'anywhere'});
  const note=node('p','Link existing task records to their predecessors and review downstream work. Links reflect your records, not verified provider or agent status. They last in this workspace session only, are omitted from backups and exports, and never change task status, ownership, handoffs or evidence.');
  const selected=node('select');selected.name='dependency-task';selected.autocomplete='off';
  const predecessor=node('select');predecessor.name='dependency-predecessor';predecessor.autocomplete='off';
  function choice(caption,select){
    const field=node('div');Object.assign(field.style,{display:'grid',gap:'12px',minInlineSize:'0'});
    const id='cw-'+select.name,captionNode=node('label',caption);
    captionNode.htmlFor=id;select.id=id;
    Object.assign(select.style,{width:'100%',minInlineSize:'0',margin:'0'});
    field.append(captionNode,select);return field;
  }
  const record=node('button','Record dependency');record.type='button';
  record.style.justifySelf='start';record.disabled=true;
  const status=node('p');status.setAttribute('role','status');
  const counts=node('p');counts.setAttribute('aria-live','polite');
  const projection=node('div');Object.assign(projection.style,{display:'grid',gap:'16px',minInlineSize:'0'});
  const impactRows=node('div');impactRows.className='cw-dependency-impact';
  const impactHeading=node('h4','Recorded dependency impact');impactHeading.id='cw-dependency-impact-heading';
  impactRows.setAttribute('role','group');impactRows.setAttribute('aria-labelledby',impactHeading.id);
  body.append(note,counts,impactHeading,node('p','Up to ten unfinished prerequisites ranked by distinct unfinished downstream tasks (including indirect links). Recorded links only, not readiness or provider proof.'),impactRows,choice('Selected recorded task',selected),choice('This task depends on',predecessor),record,status,projection);
  panel.append(summary,body);root.append(panel);
  let disposed=false,workVisible=false,view=null,projectionEpoch=0,impactEpoch=0,selectedId='',handlers=[],rowHandlers=[],impactHandlers=[];
  function bind(control,event,fn){
    control.addEventListener(event,fn);handlers.push([control,event,fn]);
  }
  const clearText=el=>{clearRenderedMeetingText(el);};
  function setText(el,value){clearText(el);el.textContent=value;}
  function clearChoice(control){
    control.value='';
    for(const child of Array.from(control.children??[]))scrub(child,true);
    control.replaceChildren();
  }
  function clearProjection(){
    projectionEpoch++;
    for(const [control,handler] of rowHandlers)control.removeEventListener?.('click',handler);
    rowHandlers=[];
    scrub(projection,true);projection.replaceChildren();
  }
  function clearImpact(){
    impactEpoch++;
    for(const [control,handler] of impactHandlers)control.removeEventListener?.('click',handler);
    impactHandlers=[];scrub(impactRows,true);impactRows.replaceChildren();
  }
  const visible=()=>!disposed&&workVisible&&panel.open&&canUseSession();
  function clearHidden(){
    view=null;clearChoice(selected);clearChoice(predecessor);record.disabled=true;
    selected.disabled=predecessor.disabled=true;clearProjection();clearImpact();setText(counts,'');setText(status,'');
  }
  function requireVisible(){if(visible())return true;if(!disposed)clearHidden();return false;}
  function recover(message,wasFocused){
    render();if(visible())setText(status,message);
    if(wasFocused&&visible())(selected.disabled?summary:selected).focus();
  }
  function openControl(task,caption,epoch){
    const control=node('button',caption+' #'+taskNumber(task.id));control.type='button';control.style.justifySelf='start';
    const click=()=>{
      if(!requireVisible())return;
      if(projectionEpoch!==epoch||control.disabled||control.isConnected===false)return;
      const wasFocused=doc.activeElement===control;
      const fresh=state.read(readTasks(),selectedId),current=fresh.ok&&fresh.rows.find(t=>t.id===task.id);
      if(!current||current.version!==task.version||fresh.revision!==view?.revision||fresh.selected?.version!==view?.selected?.version){
        recover('Task or dependency records changed. Review the current links.',wasFocused);return;
      }
      if(openTask?.(task.id,task.version)!==true)recover('The current task could not be opened.',wasFocused);
    };
    control.addEventListener('click',click);rowHandlers.push([control,click]);
    keepMeetingFocusVisible(control,()=>!visible()||projectionEpoch!==epoch);return control;
  }
  function renderImpact(snapshot){
    clearImpact();if(!visible())return;
    const result=state.readImpact(snapshot),epoch=impactEpoch;
    if(!result.ok){impactRows.append(node('p','Dependency impact unavailable.'));return;}
    if(!result.impact.length){impactRows.append(node('p','No unfinished prerequisites with recorded unfinished downstream tasks.'));return;}
    for(const [rank,{task,count}] of result.impact.entries()){
      const row=node('div');Object.assign(row.style,{display:'grid',gap:'8px',minInlineSize:'0',paddingBlock:'8px'});
      const inspect=node('button','Inspect prerequisite #'+taskNumber(task.id));inspect.type='button';inspect.style.justifySelf='start';
      const click=()=>{
        if(!requireVisible())return;
        if(impactEpoch!==epoch||inspect.disabled||inspect.isConnected===false)return;
        const now=state.readImpact(readTasks()),same=now.ok&&now.impact[rank];
        if(!same||now.revision!==result.revision||same.task.id!==task.id||same.task.version!==task.version||same.count!==count){
          recover('Dependency impact changed. Review the current ranking.',doc.activeElement===inspect);return;
        }
        selectedId=task.id;setText(status,'Recorded prerequisite selected. No task state changed.');render();selected.focus();
      };
      inspect.addEventListener('click',click);impactHandlers.push([inspect,click]);keepMeetingFocusVisible(inspect,()=>!visible()||impactEpoch!==epoch);
      row.append(node('p',label(task)),node('p',count+' distinct unfinished downstream task(s)'),inspect);impactRows.append(row);
    }
  }
  function option(control,value,text){const opt=node('option',text);opt.value=value;control.append(opt);}
  function submitInput(to){
    return {from:view.selected.id,fromVersion:view.selected.version,to:to.id,toVersion:to.version,revision:view.revision};
  }
  function message(r,removed=false){
    setText(status,r.ok?(removed?'Dependency link removed.':'Dependency link recorded.')+' No task state changed.':
      (errors[r.code]??'The dependency was not recorded.')+' No task state changed.');
  }
  function renderProjection(){
    clearProjection();
    if(!view?.ok||!view.selected)return;
    const epoch=projectionEpoch;
    const route=path=>{const hop=view.rows.find(row=>row.id===path[0]);return '#'+taskNumber(path[0])+(hop?' · '+hop.title:'')+(path.length>2?' and '+(path.length-2)+' more linked step(s)':'');};
    projection.append(node('p','Selected task: '+stateLabels[view.selected.status]+'.'),openControl(view.selected,'Open selected task',epoch));
    const openCount=view.predecessors.filter(r=>r.task.status==='open'||r.task.status==='blocked').length;
    const direct=view.predecessors.filter(r=>r.path.length===1);
    projection.append(node('h4','Recorded predecessors'),node('p',openCount+' not recorded done · '+(view.predecessors.length-openCount)+' recorded done. No count proves readiness or external completion.'));
    if(!direct.length)projection.append(node('p','No direct predecessor link recorded.'));
    for(const {task,path} of view.predecessors){
      const row=node('div');Object.assign(row.style,{display:'grid',gap:'12px',minInlineSize:'0',paddingBlock:'8px'});
      row.append(node('p',label(task)),node('p',stateLabels[task.status]+(path.length===1?' · Direct predecessor':' · Indirect via '+route(path))),openControl(task,'Open predecessor task',epoch));
      if(path.length===1){
        const remove=node('button','Remove predecessor link #'+taskNumber(task.id));remove.type='button';
        remove.style.justifySelf='start';
        const onRemove=()=>{
          if(!requireVisible()||projectionEpoch!==epoch||remove.disabled||remove.isConnected===false)return;
          const r=state.remove(readTasks(),submitInput(task));message(r,true);render();selected.focus();
        };
        remove.addEventListener('click',onRemove);rowHandlers.push([remove,onRemove]);
        keepMeetingFocusVisible(remove,()=>disposed||projectionEpoch!==epoch);
        row.append(remove);
      }
      projection.append(row);
    }
    const downstreamOpen=view.downstream.filter(r=>r.task.status==='open'||r.task.status==='blocked').length;
    projection.append(node('h4','Recorded downstream tasks'),node('p',downstreamOpen+' not recorded done · '+(view.downstream.length-downstreamOpen)+' recorded done. These are recorded links only, including indirect dependencies.'));
    if(!view.downstream.length)projection.append(node('p','No downstream links recorded.'));
    for(const {task,path} of view.downstream){
      const row=node('div');Object.assign(row.style,{display:'grid',gap:'8px',minInlineSize:'0',paddingBlock:'8px'});
      row.append(node('p',label(task)+' · '+stateLabels[task.status]+(path.length===1?' · Direct dependent':' · Indirect via '+route(path))),openControl(task,'Open downstream task',epoch));projection.append(row);
    }
  }
  function render(){
    if(disposed)return;
    if(!visible()){clearHidden();return;}
    clearChoice(selected);clearChoice(predecessor);record.disabled=true;
    option(selected,'','Choose a current task');option(predecessor,'','Choose a predecessor');
    const snapshot=readTasks();view=state.read(snapshot,selectedId);renderImpact(snapshot);
    if(!view.ok){selectedId='';selected.disabled=predecessor.disabled=true;setText(counts,'Dependency records unavailable.');message(view);clearProjection();return;}
    selected.disabled=!view.rows.length;selectedId=view.selected?.id??'';
    setText(counts,view.totalLinks+' direct dependency link(s) recorded.');
    for(const row of view.rows){
      option(selected,row.id,label(row));
      if(row.id!==selectedId)option(predecessor,row.id,label(row));
    }
    selected.value=selectedId;predecessor.value='';
    predecessor.disabled=!selectedId||view.rows.length<2;
    renderProjection();
  }
  bind(panel,'toggle',()=>render());
  bind(selected,'change',()=>{if(requireVisible()){selectedId=selected.value;setText(status,'');render();}});
  bind(predecessor,'change',()=>{if(requireVisible())record.disabled=!view?.selected||!view.rows.some(r=>r.id===predecessor.value&&r.id!==selectedId);});
  bind(record,'click',()=>{
    if(!requireVisible()||record.disabled||!view?.selected)return;
    const to=view.rows.find(r=>r.id===predecessor.value);
    if(!to)return;
    const r=state.add(readTasks(),submitInput(to));message(r);render();predecessor.focus();
  });
  for(const control of [selected,predecessor,record,summary])keepMeetingFocusVisible(control,()=>disposed);
  render();
  return {render,setVisible(value){if(disposed)return;workVisible=Boolean(value);render();},dispose(){
    if(disposed)return;disposed=true;
    for(const [control,event,fn] of handlers)control.removeEventListener?.(event,fn);
    handlers=[];view=null;selectedId='';state.dispose();clearProjection();clearImpact();scrub(panel,true);panel.remove?.();
  }};
}
