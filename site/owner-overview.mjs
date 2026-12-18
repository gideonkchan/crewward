// The overview uses only this session's operator-entered tasks. It makes no
// claim that an agent is running, that a handoff was delivered, or that evidence was verified.
export function prioritizeOwnerActions(tasks, today) {
  const priority = task => task.status === 'blocked' ? 0 :
    task.handoff ? 1 : task.dueDate && task.dueDate < today ? 2 :
    task.dueDate === today ? 3 : 4;
  return tasks.filter(task => task.status !== 'done').map((task,index)=>({task,index}))
    .sort((a,b) => priority(a.task) - priority(b.task) ||
      Number(Boolean(b.task.dueDate)) - Number(Boolean(a.task.dueDate)) ||
      (a.task.dueDate||'').localeCompare(b.task.dueDate||'') || a.index - b.index)
    .map(({task}) => ({
      task,
      reason: task.status === 'blocked' ? 'Waiting' : task.handoff ? 'Handoff pending' :
        task.dueDate && task.dueDate < today ? 'Overdue' : task.dueDate === today ? 'Due today' : 'Open',
    }));
}
