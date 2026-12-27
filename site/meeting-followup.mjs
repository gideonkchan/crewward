// Session-scoped bridge for one mounted meeting section. No event payload or durable state.
const handlers=new WeakMap();

export function registerMeetingFollowUp(root,prepare,clear){
  handlers.set(root,{prepare,clear});
}

export function findMeetingFollowUp(root){return handlers.get(root)?.prepare;}

export function disposeMeetingFollowUp(root){
  const handler=handlers.get(root);
  handlers.delete(root);
  handler?.clear();
}

// Only controls introduced by this flow get an outline-clearance correction.
export function keepMeetingFocusVisible(control,isDisposed){
  control.style.scrollMarginBlockStart='var(--cw-focus-scroll-start, 8px)';control.style.scrollMarginBlockEnd=control.style.scrollMarginInline='8px';
  let pointerFocus=false;
  control.addEventListener('pointerdown',()=>{pointerFocus=true;});
  control.addEventListener('blur',()=>{pointerFocus=false;});
  control.addEventListener('focus',()=>{
    const pointer=pointerFocus;pointerFocus=false;
    const doc=control.ownerDocument,view=doc?.defaultView;
    if(pointer||isDisposed()||!control.matches?.(':focus-visible')||!view?.requestAnimationFrame) return;
    let cancelled=false;
    const cancel=()=>{cancelled=true;};
    const gestures=['wheel','touchstart','pointerdown'];
    for(const type of gestures)view.addEventListener?.(type,cancel,{capture:true,passive:true,once:true});
    view.requestAnimationFrame(()=>{
      for(const type of gestures)view.removeEventListener?.(type,cancel,true);
      if(cancelled||isDisposed()||control.isConnected===false||doc.activeElement!==control||!control.matches(':focus-visible')) return;
      const rect=control.getBoundingClientRect(),viewport=view.visualViewport;
      const left=viewport?.offsetLeft??0,top=viewport?.offsetTop??0;
      const width=viewport?.width??view.innerWidth,height=viewport?.height??view.innerHeight;
      const inset=8;
      if(rect.top<top+inset||rect.bottom>top+height-inset||rect.left<left+inset||rect.right>left+width-inset){
        const block=rect.bottom-rect.top+2*inset>height?'start':'nearest';
        control.scrollIntoView({block,inline:'nearest',behavior:'instant'});
      }
    });
  });
}
