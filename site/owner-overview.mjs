// The overview uses only this session's operator-entered tasks. It makes no
// claim that an agent is running, that a handoff was delivered, or that evidence was verified.
export function prioritizeOwnerActions(tasks, today) {
  return tasks.flatMap((task,index)=>{
    if (task.status === 'done') return [];
    const due = task.dueDate || '';
    const urgency = due && due < today ? 0 : due === today ? 1 : 2;
    const attention = task.status === 'blocked' ? 0 : task.handoff ? 1 : 2;
    const action = task.status === 'blocked' ? (task.handoff ? 'Waiting · handoff pending' : 'Waiting') :
      task.handoff ? 'Handoff pending' : '';
    const timing = urgency === 0 ? 'overdue' : urgency === 1 ? 'due today' : '';
    const reason = action ? action + (timing ? ' · ' + timing : '') :
      timing ? timing[0].toUpperCase() + timing.slice(1) : 'Open';
    return [{task,index,due,urgency,attention,reason}];
  })
    .sort((a,b)=>a.urgency-b.urgency ||
      (a.urgency===0 ? a.due.localeCompare(b.due) : 0) ||
      a.attention-b.attention ||
      Number(Boolean(b.due))-Number(Boolean(a.due)) ||
      a.due.localeCompare(b.due) || a.index-b.index)
    .map(({task,reason})=>({task,reason}));
}
