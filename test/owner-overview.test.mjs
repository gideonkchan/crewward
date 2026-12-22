import test from 'node:test';
import assert from 'node:assert/strict';
import {prioritizeOwnerActions} from '../site/owner-overview.mjs';

test('owner overview prioritizes overdue, due today, waiting and handoffs without inventing activity',()=>{
  const tasks=[
    {id:'future',status:'open',dueDate:'2026-12-19'},
    {id:'closed',status:'done',dueDate:'2026-12-01'},
    {id:'today',status:'open',dueDate:'2026-12-17'},
    {id:'waiting',status:'blocked',dueDate:''},
    {id:'handoff',status:'open',dueDate:'',handoff:{to:'Review'}},
    {id:'old',status:'open',dueDate:'2026-12-16'},
    {id:'no-date',status:'open',dueDate:''},
  ];
  assert.deepEqual(prioritizeOwnerActions(tasks,'2026-12-17').map(({task,reason})=>[task.id,reason]),
    [['old','Overdue'],['today','Due today'],['waiting','Waiting'],['handoff','Handoff pending'],['future','Open'],['no-date','Open']]);
  assert.equal(tasks[0].id,'future');
});

test('five undated waits cannot hide overdue or due-today work in the visible first five',()=>{
  const today='2026-12-17';
  const tasks=[
    ...Array.from({length:5},(_,i)=>({id:'wait-'+i,status:'blocked',dueDate:''})),
    {id:'done',status:'done',dueDate:'2026-12-01'},
    {id:'hand',status:'open',handoff:{to:'Synthetic reviewer'},dueDate:'2026-12-15'},
    {id:'old-open',status:'open',dueDate:'2026-12-13'},
    {id:'old-wait',status:'blocked',dueDate:'2026-12-14'},
    {id:'today-hand',status:'open',handoff:{to:'Synthetic reviewer'},dueDate:today},
    {id:'today-open',status:'open',dueDate:today},
    {id:'future-wait',status:'blocked',dueDate:'2026-12-18'},
  ];
  const before=structuredClone(tasks);
  const result=prioritizeOwnerActions(tasks,today);
  assert.deepEqual(result.slice(0,5).map(({task,reason})=>[task.id,reason]),[
    ['old-open','Overdue'],['old-wait','Waiting · overdue'],['hand','Handoff pending · overdue'],
    ['today-hand','Handoff pending · due today'],['today-open','Due today'],
  ]);
  assert.deepEqual(result.slice(5).map(({task})=>task.id),['future-wait','wait-0','wait-1','wait-2','wait-3','wait-4']);
  assert.deepEqual(tasks,before);
});

test('equal ranks preserve input order; concurrent waiting and handoff are both shown',()=>{
  const dueDate='2026-12-17';
  const tasks=[
    {id:'first',status:'open',dueDate},
    {id:'second',status:'open',dueDate},
    {id:'waiting-with-handoff',status:'blocked',handoff:{to:'Synthetic reviewer'},dueDate},
  ];
  assert.deepEqual(prioritizeOwnerActions(tasks,dueDate).map(({task,reason})=>[task.id,reason]),[
    ['waiting-with-handoff','Waiting · handoff pending · due today'],
    ['first','Due today'],['second','Due today'],
  ]);
});
