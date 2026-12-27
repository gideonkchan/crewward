import {formatClosurePlan} from './closure-plan.mjs';

// The caller owns this session-only map. It stores timing/options, not copied text.
export function closurePlanView(task,drafts,{node,button,field}){
  const previous=drafts.get(task.id);
  const saved=previous?.version===task.version?previous:null;
  if(previous&&!saved) drafts.delete(task.id);
  const details=node('details');
  details.open=Boolean(saved);
  const summary=node('summary','Prepare a UTC closure plan');
  details.append(summary);
  const form=node('form');form.autocomplete='off';
  const date=field('Deadline date (UTC)','closure-date',{type:'date',value:saved?.date??task.dueDate??''});
  const time=field('Deadline time (UTC, 24-hour)','closure-time',{type:'time',value:saved?.time??''});
  const noDeadline=field('No exact UTC deadline','closure-unscheduled',{type:'checkbox',checked:saved?.unscheduled??false});
  const hint=node('p','Use an explicit UTC deadline. This only prepares text; nothing is sent.');
  const submit=node('button','Prepare plan');submit.type='submit';
  const status=node('p');status.setAttribute('role','status');
  const outputLabel=node('label','Plan text ');
  const output=node('textarea');output.name='closure-text';output.rows=3;output.readOnly=true;output.autocomplete='off';
  outputLabel.append(output);
  let disposed=false;
  const select=button('Select plan text',()=>{if(!disposed&&output.value){output.focus();output.select?.();}});
  const preview=node('div');preview.hidden=true;preview.append(outputLabel,select);
  // Native keyboard scrolling sometimes reveals the control but clips its 7px outline.
  // Use one post-focus visibility check, not a global scroll/resize listener.
  for(const control of [summary,date.input,time.input,noDeadline.input,submit,output,select]){
    control.style.scrollMarginBlockStart='var(--cw-focus-scroll-start, 8px)';control.style.scrollMarginBlockEnd=control.style.scrollMarginInline='8px';
    let pointerFocus=false;
    control.addEventListener('pointerdown',()=>{pointerFocus=true;});
    control.addEventListener('blur',()=>{pointerFocus=false;});
    control.addEventListener('focus',()=>{
      const pointer=pointerFocus;pointerFocus=false;
      const doc=control.ownerDocument, view=doc?.defaultView;
      if(pointer||disposed||!control.matches?.(':focus-visible')||!view?.requestAnimationFrame) return;
      let cancelled=false;
      const cancel=()=>{cancelled=true;};
      const gestures=['wheel','touchstart','pointerdown'];
      for(const event of gestures) view.addEventListener?.(event,cancel,{capture:true,passive:true,once:true});
      view.requestAnimationFrame(()=>{
        for(const event of gestures) view.removeEventListener?.(event,cancel,true);
        if(cancelled||disposed||doc.activeElement!==control||!control.matches(':focus-visible')) return;
        const rect=control.getBoundingClientRect();
        const viewport=view.visualViewport;
        const left=viewport?.offsetLeft??0,top=viewport?.offsetTop??0;
        const width=viewport?.width??view.innerWidth,height=viewport?.height??view.innerHeight;
        const inset=8;
        if(rect.top<top+inset||rect.bottom>top+height-inset||
            rect.left<left+inset||rect.right>left+width-inset){
          // If the control itself cannot fit (e.g. an open software keyboard), show its start.
          const block=rect.bottom-rect.top+2*inset>height?'start':'nearest';
          control.scrollIntoView({block,inline:'nearest',behavior:'instant'});
        }
      });
    });
  }
  const timing=()=>({date:date.input.value,time:time.input.value,unscheduled:noDeadline.input.checked===true});
  function setPreview(result){
    output.value=result??'';
    preview.hidden=!result;
  }
  function invalidate(){
    if(disposed) return;
    date.input.disabled=time.input.disabled=noDeadline.input.checked===true;
    drafts.set(task.id,{version:task.version,...timing(),prepared:false});
    setPreview(null);status.textContent=noDeadline.input.checked===true?'UTC deadline not set. No plan text is ready to copy.':'';
  }
  date.input.addEventListener('input',invalidate);
  time.input.addEventListener('input',invalidate);
  noDeadline.input.addEventListener('change',invalidate);
  date.input.disabled=time.input.disabled=noDeadline.input.checked===true;
  if(saved?.prepared) setPreview(formatClosurePlan(task,timing()));
  if(noDeadline.input.checked===true) status.textContent='UTC deadline not set. No plan text is ready to copy.';
  form.addEventListener('submit',event=>{
    event.preventDefault();
    if(disposed) return;
    const result=formatClosurePlan(task,timing());
    drafts.set(task.id,{version:task.version,...timing(),prepared:Boolean(result)});
    setPreview(result);
    status.textContent=result?'Plan prepared. Nothing was sent.':
      noDeadline.input.checked===true?'UTC deadline not set. No plan text is ready to copy.':
        'Enter an explicit UTC date and time before preparing a plan.';
  });
  form.append(hint,date.box,time.box,noDeadline.box,submit,status,preview);
  details.append(form);
  return {details,dispose(){
    disposed=true;
    date.input.value=time.input.value=output.value=status.textContent='';
    noDeadline.input.checked=false;
  }};
}
