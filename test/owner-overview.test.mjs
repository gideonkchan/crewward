import test from 'node:test';
import assert from 'node:assert/strict';
import {prioritizeOwnerActions} from '../site/owner-overview.mjs';

test('owner overview prioritizes waiting, handoffs, overdue and due today without inventing activity',()=>{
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
    [['waiting','Waiting'],['handoff','Handoff pending'],['old','Overdue'],['today','Due today'],['future','Open'],['no-date','Open']]);
  assert.equal(tasks[0].id,'future');
});
