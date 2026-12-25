import {mountWorkloadBaseline} from './workload-baseline.mjs';
// Operator-recorded workload only. No provider connection, network, or inferred activity.
export function ownerWorkload(tasks, today) {
  const groups = new Map();
  for (const task of tasks) {
    if (task.status === 'done') continue;
    // Labels are not identities. Do not merge different spellings or infer who owns what.
    const owner = task.owner;
    let row = groups.get(owner);
    if (!row) {
      row = {owner, unfinished:0, open:0, waiting:0, handoffs:0, overdue:0, dueToday:0, noDue:0};
      groups.set(owner,row);
    }
    row.unfinished++;
    if (task.status === 'blocked') row.waiting++;
    else row.open++;
    if (task.handoff) row.handoffs++;
    if (!task.dueDate) row.noDue++;
    else if (task.dueDate < today) row.overdue++;
    else if (task.dueDate === today) row.dueToday++;
  }
  return [...groups.values()].sort((a,b) =>
    b.overdue-a.overdue || b.waiting-a.waiting || b.unfinished-a.unfinished ||
    (a.owner < b.owner ? -1 : a.owner > b.owner ? 1 : 0));
}

// Conservative planning candidates, not a claim of readiness, eligibility or live activity.
// A task must have recorded open state, no pending handoff and the fields needed to
// describe its next step. Duplicate unfinished titles are excluded conservatively;
// title equality may be coincidental; upstream task keys and identity are not in this projection.
export function recordedQueueCandidates(tasks) {
  const counts={candidate:0,waiting:0,handoff:0,incomplete:0,duplicate:0,unknown:0,done:0};
  const byOwner=new Map(), titles=new Map();
  const complete=value=>typeof value==='string'&&Boolean(value.trim());
  const titleKey=title=>title.normalize('NFKC').replace(/\s+/gu,' ').trim().toLowerCase();
  for(const task of tasks){
    if(task?.status!=='done'&&complete(task?.title)){
      const key=titleKey(task.title);titles.set(key,(titles.get(key)??0)+1);
    }
  }
  for(const task of tasks){
    let bucket;
    if(task?.status==='done')bucket='done';
    else if(task?.status==='blocked')bucket='waiting';
    else if(task?.handoff)bucket='handoff';
    else if(task?.status!=='open'||task.handoff!==null)bucket='unknown';
    else if(![task.title,task.owner,task.doneWhen,task.nextAction].every(complete))bucket='incomplete';
    else if((titles.get(titleKey(task.title))??0)>1)bucket='duplicate';
    else bucket='candidate';
    counts[bucket]++;
    if(complete(task?.owner)){
      const existing=byOwner.get(task.owner)??{candidate:0,unfinished:0,done:0};
      if(bucket==='done')existing.done++;
      else existing.unfinished++;
      if(bucket==='candidate')existing.candidate++;
      byOwner.set(task.owner,existing);
    }
  }
  return {counts,byOwner};
}

// Blank retained descendants, including real Text nodes, before detaching them.
function scrub(node) {
  for (const child of Array.from(node.childNodes ?? node.children ?? [])) scrub(child);
  node.textContent='';
}

// The native summary can be visible while its 3px outline + 4px offset is clipped.
// One measured instant correction after keyboard focus or native activation. No timer,
// global scroll listener, intercepted click, or change to native disclosure semantics.
export function keepWorkloadDisclosureFocusVisible(summary, isDisposed) {
  const inset=8;
  summary.style.scrollMarginBlock=summary.style.scrollMarginInline=inset+'px';
  const doc=summary.ownerDocument,view=doc?.defaultView;
  let pointerFocus=false,pending;
  const gestures=['wheel','touchstart','pointerdown'];
  const cancel=()=>{
    if(!pending)return;
    const ticket=pending;pending=undefined;
    for(const type of gestures)view?.removeEventListener?.(type,cancel,true);
    view?.cancelAnimationFrame?.(ticket.frame);
  };
  const schedule=()=>{
    cancel();
    if(isDisposed()||!view?.requestAnimationFrame||doc.activeElement!==summary||
        !summary.matches?.(':focus-visible'))return;
    const ticket={};pending=ticket;
    for(const type of gestures)view.addEventListener?.(type,cancel,{capture:true,passive:true,once:true});
    ticket.frame=view.requestAnimationFrame(()=>{
      if(pending!==ticket)return;
      pending=undefined;
      for(const type of gestures)view.removeEventListener?.(type,cancel,true);
      if(isDisposed()||summary.isConnected===false||doc.activeElement!==summary||
          !summary.matches?.(':focus-visible'))return;
      const rect=summary.getBoundingClientRect(),viewport=view.visualViewport;
      const left=viewport?.offsetLeft??0,top=viewport?.offsetTop??0;
      const width=viewport?.width??view.innerWidth,height=viewport?.height??view.innerHeight;
      // On a very small viewport, prefer the start of a control too tall to fit.
      const delta=(start,end,edge,size)=>{
        if(end-start+2*inset>size)return Math.floor(start-edge-inset);
        if(start<edge+inset)return Math.floor(start-edge-inset);
        if(end>edge+size-inset)return Math.ceil(end-edge-size+inset);
        return 0;
      };
      const x=delta(rect.left,rect.right,left,width),y=delta(rect.top,rect.bottom,top,height);
      if(x||y)view.scrollBy({left:x,top:y,behavior:'instant'});
    });
  };
  summary.addEventListener('pointerdown',()=>{pointerFocus=true;cancel();});
  summary.addEventListener('blur',()=>{pointerFocus=false;cancel();});
  summary.addEventListener('focus',()=>{
    const pointer=pointerFocus;pointerFocus=false;
    if(!pointer)schedule();
  });
  // Enter activates on keydown; Space activates on keyup. Let the browser toggle first.
  // A fresh measure after the activation handles layout/scroll changes while focus stays here.
  summary.addEventListener('keydown',event=>{
    if(event.key==='Enter'&&!event.repeat){pointerFocus=false;schedule();}
  });
  summary.addEventListener('keyup',event=>{
    if(event.key===' '){pointerFocus=false;schedule();}
  });
  return cancel;
}

export function mountOwnerWorkload(section, doc) {
  const node=(tag,text)=>{const el=doc.createElement(tag);if(text!==undefined)el.textContent=text;return el;};
  const details=node('details');
  const summary=node('summary','Workload by recorded owner');
  const note=node('p','Unfinished session records grouped by exact owner label, not verified identity or live agent activity. Pending handoffs still belong to the recorded owner. Handoff and due-date counts can overlap with open or waiting counts.');
  const date=node('p');
  const rows=node('ul');
  const empty=node('p');
  const queue=node('section');
  queue.setAttribute('aria-labelledby','cw-queue-candidate-heading');
  const queueHeading=node('h4','Queue sufficiency (session records)');queueHeading.id='cw-queue-candidate-heading';
  const queueNote=node('p','Planning only. An open, non-waiting task with recorded owner, title, done criterion and explicit next step and no pending handoff is a candidate. Duplicate unfinished titles are excluded. Candidates may already be in progress; eligibility, dependencies, identity, independence and live activity are not verified.');
  const targetLabel=node('label','Planning target (candidates) ');
  const target=node('input');target.name='queue-candidate-target';target.type='number';
  target.min='1';target.max='10';target.step='1';target.autocomplete='off';
  target.value='5';target.style.marginBlock='12px';target.style.inlineSize='7rem';target.style.maxInlineSize='100%';
  targetLabel.append(target);
  const queueSummary=node('p');queueSummary.setAttribute('role','status');
  const exclusion=node('p'), coverage=node('p');
  const completedOnly=node('ul');
  queue.append(queueHeading,queueNote,targetLabel,queueSummary,exclusion,coverage,completedOnly);
  details.append(summary,note,queue,date,empty,rows);
  section.append(details);
  const baselineView=mountWorkloadBaseline(section,doc);
  let disposed=false;
  const cancelFocus=keepWorkloadDisclosureFocusVisible(summary,()=>disposed);
  const cancelTargetFocus=keepWorkloadDisclosureFocusVisible(target,()=>disposed);
  let observedCounts=null;
  function targetSummary(){
    if(disposed)return;
    scrub(queueSummary);
    if(observedCounts===null){queueSummary.textContent='Candidate count unavailable.';return;}
    const value=Number(target.value);
    if(!Number.isInteger(value)||value<1||value>10){queueSummary.textContent='Choose a target from 1 to 10.';return;}
    const count=observedCounts.candidate;
    queueSummary.textContent=count+' recorded candidate'+(count===1?'':'s')+' / target '+value+' · '+
      (count>=value?'Recorded candidate count meets target; readiness not verified.':
       'Short by '+(value-count)+' candidate'+(value-count===1?'':'s')+'; check actual readiness separately.');
  }
  target.addEventListener('input',targetSummary);
  target.addEventListener('change',targetSummary);
  function clearRows(){
    for(const child of Array.from(rows.childNodes ?? rows.children ?? [])) scrub(child);
    rows.replaceChildren();
    scrub(date);scrub(empty);scrub(queueSummary);scrub(exclusion);scrub(coverage);
    for(const child of Array.from(completedOnly.childNodes??completedOnly.children??[]))scrub(child);
    completedOnly.replaceChildren();observedCounts=null;
  }
  return {
    render(tasks,today){
      if(disposed)return;
      baselineView.render(tasks);
      clearRows();
      if(tasks==null){
        target.disabled=true;targetSummary();
        coverage.textContent='Owner coverage unknown; workload records unavailable.';
        empty.textContent='Workload unavailable. Open the work inbox for current records.';return;
      }
      target.disabled=false;
      const diagnostic=recordedQueueCandidates(tasks);observedCounts=diagnostic.counts;targetSummary();
      const c=diagnostic.counts;
      exclusion.textContent='Excluded (each record counted once): '+c.waiting+' waiting · '+c.handoff+
        ' pending handoff (not waiting) · '+c.incomplete+' missing task details / next step · '+c.duplicate+
        ' duplicate-title candidate · '+c.unknown+' state unknown · '+c.done+' done.';
      coverage.textContent=diagnostic.byOwner.size?
        'Only exact owner labels in session task records are covered. Owners absent from these records have unknown workload and eligibility.':
        'No recorded owner labels. Workload and eligibility of actual agents are unknown.';
      for(const [owner,g] of diagnostic.byOwner){
        if(g.unfinished===0){
          const li=node('li');const name=node('strong',owner);name.dir='auto';name.style.overflowWrap='anywhere';
          li.append(name,node('p','Completed records only · no unfinished records; actual workload unknown.'));
          completedOnly.append(li);
        }
      }
      date.textContent='Due-date counts as of '+today+' (local date).';
      const groups=ownerWorkload(tasks,today);
      if(!groups.length){empty.textContent='No unfinished tasks in this session.';return;}
      for(const g of groups){
        const li=node('li');
        const name=node('strong',g.owner);name.dir='auto';name.style.overflowWrap='anywhere';
        li.append(name,node('p',g.unfinished+' unfinished · '+g.open+' open · '+g.waiting+' waiting'),
          node('p',(diagnostic.byOwner.get(g.owner)?.candidate??0)+' recorded queue candidates · verified readiness unknown'),
          node('p',g.handoffs+' pending handoff · '+g.overdue+' overdue · '+g.dueToday+' due today · '+g.noDue+' no due date'));
        rows.append(li);
      }
    },
    dispose(){if(disposed)return;disposed=true;baselineView.dispose();cancelFocus();cancelTargetFocus();clearRows();target.value='';target.disabled=true;details.open=false;},
  };
}
