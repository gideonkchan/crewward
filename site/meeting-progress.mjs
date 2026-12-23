// Follow-through is a projection of explicitly linked, session-only work.
// A recorded status is not a provider event, acceptance, or verified completion.
import {keepMeetingFocusVisible} from './meeting-followup.mjs';

function state(task){
  if(task.status==='open')return ['open','Open'];
  if(task.status==='blocked')return ['waiting','Waiting'];
  if(task.status==='done')return task.evidenceUrl
    ? ['doneWithLink','Done · link unverified'] : ['doneNoLink','Done · no evidence link'];
  return null;
}

export function meetingFollowUpProgress(tasks,sources,number){
  const counts={open:0,waiting:0,doneNoLink:0,doneWithLink:0,pendingHandoffs:0};
  const rows=[];
  for(const task of tasks){
    const source=sources.get(task.id);
    if(source?.number!==number||source.heading?.isConnected===false)continue;
    const result=state(task);
    if(!result)continue;
    const [kind,label]=result;
    counts[kind]++;
    const handoff=Boolean(task.handoff);
    if(handoff)counts.pendingHandoffs++;
    rows.push({id:task.id,title:task.title,label,handoff});
  }
  return {counts,rows};
}

export function mountMeetingProgress(doc,openTask,scrub){
  const views=new Map();
  let disposed=false;
  function node(tag,text){
    const el=doc.createElement(tag);
    if(text!==undefined)el.textContent=text;
    return el;
  }
  function attach(article,number){
    if(disposed||views.has(number))return;
    const section=node('section');
    section.className='cw-meeting-progress';
    section.setAttribute('aria-label','Linked follow-up tasks for meeting #'+number);
    const heading=node('h4','Linked follow-up tasks');
    const count=node('p','No follow-up tasks linked to this meeting yet.');
    count.setAttribute('aria-live','polite');
    const note=node('p','Session records only. Done means the operator marked it done; any evidence link is unverified. Pending handoffs are counted separately.');
    const details=node('details');
    const summary=node('summary','Show linked tasks');
    const list=node('ol');
    details.append(summary,list);
    details.hidden=true;
    section.append(heading,count,note,details);
    article.append(section);
    let listeners=[];
    keepMeetingFocusVisible(summary,()=>disposed);
    function clearRows(){
      for(const [control,handler,retire] of listeners){
        retire();
        control.removeEventListener('click',handler);
        control.disabled=true;
      }
      listeners=[];
      scrub(list);
      list.replaceChildren();
    }
    function render(tasks,sources){
      const {counts,rows}=meetingFollowUpProgress(tasks,sources,number);
      // Always scrub removed Text nodes, including detached row references.
      clearRows();
      scrub(count);
      count.textContent=rows.length===0
        ? 'No follow-up tasks linked to this meeting yet.'
        : rows.length+' linked · '+counts.open+' open · '+counts.waiting+' waiting · '+
          counts.doneNoLink+' done (no link) · '+counts.doneWithLink+' done (link unverified) · '+
          counts.pendingHandoffs+' pending handoffs';
      details.hidden=!rows.length;
      if(!rows.length)details.open=false;
      for(const row of rows){
        const li=node('li');
        li.dir='auto';
        const id=row.id;
        const title=node('p',row.title);
        title.id='cw-linked-title-'+number+'-'+id;
        title.className='cw-linked-task-title';
        const label=node('p',row.label+' (operator recorded)'+(row.handoff?' · handoff pending':''));
        label.id='cw-linked-status-'+number+'-'+id;
        const button=node('button','Open linked task #'+id.slice('task-'.length));
        button.type='button';
        button.setAttribute('aria-describedby',title.id+' '+label.id);
        let live=true;
        const handler=()=>{if(!disposed&&live)openTask(id,number);};
        button.addEventListener('click',handler);
        keepMeetingFocusVisible(button,()=>disposed||!live);
        listeners.push([button,handler,()=>{live=false;}]);
        li.append(title,label,button);
        list.append(li);
      }
    }
    views.set(number,{render,dispose(){
      clearRows();
      details.open=false;
      details.hidden=true;
      scrub(section);
    }});
  }
  return {
    attach,
    render(tasks,sources){if(!disposed)for(const view of views.values())view.render(tasks,sources);},
    dispose(){
      if(disposed)return;
      disposed=true;
      for(const view of views.values())view.dispose();
      views.clear();
    },
  };
}
