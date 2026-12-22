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
  details.append(summary,note,date,empty,rows);
  section.append(details);
  let disposed=false;
  const cancelFocus=keepWorkloadDisclosureFocusVisible(summary,()=>disposed);
  function clearRows(){
    for(const child of Array.from(rows.childNodes ?? rows.children ?? [])) scrub(child);
    rows.replaceChildren();
    date.textContent='';empty.textContent='';
  }
  return {
    render(tasks,today){
      if(disposed)return;
      clearRows();
      if(tasks==null){empty.textContent='Workload unavailable. Open the work inbox for current records.';return;}
      date.textContent='Due-date counts as of '+today+' (local date).';
      const groups=ownerWorkload(tasks,today);
      if(!groups.length){empty.textContent='No unfinished tasks in this session.';return;}
      for(const g of groups){
        const li=node('li');
        const name=node('strong',g.owner);name.dir='auto';name.style.overflowWrap='anywhere';
        li.append(name,node('p',g.unfinished+' unfinished · '+g.open+' open · '+g.waiting+' waiting'),
          node('p',g.handoffs+' pending handoff · '+g.overdue+' overdue · '+g.dueToday+' due today · '+g.noDue+' no due date'));
        rows.append(li);
      }
    },
    dispose(){if(disposed)return;disposed=true;cancelFocus();clearRows();details.open=false;},
  };
}
