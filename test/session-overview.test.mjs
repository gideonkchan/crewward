import assert from 'node:assert/strict';
import test from 'node:test';
import {createSessionOverview} from '../site/session-overview.mjs';

const task={id:'task-1', title:'Review receipt', owner:'Writer', doneWhen:'Evidence seen',
  nextAction:'Ask Reviewer', dueDate:'2026-12-25',status:'open',
  handoff:{from:'Writer',to:'Reviewer',note:'Private note'},evidenceUrl:'https://example.test/private',history:[{reason:'private'}],authenticated:true};
const meeting={title:'Closeout',summary:'Review before publish.',transcript:'Not in this view',recap:'Not in this view'};

test('overview projects only necessary facts and immutable copies, not private evidence or claims of authentication',()=>{
  const store=createSessionOverview();
  const input=structuredClone(task);
  const snapshot=store.replace(store.read(),{tasks:[input],meeting});
  const view=snapshot.tasks[0];
  assert.deepEqual(view.handoff,{to:'Reviewer'});
  assert.equal(view.owner,'Writer');
  assert.equal(view.evidenceUrl,undefined);
  assert.equal(view.history,undefined);
  assert.equal(view.authenticated,undefined);
  assert.deepEqual(snapshot.meeting,{title:'Closeout',summary:'Review before publish.'});
  input.owner='Edited externally';
  assert.equal(store.read().tasks[0].owner,'Writer');
  assert.throws(()=>{view.handoff.to='Edited';},TypeError);
});

test('a stale or different sign-in cannot replace the current overview; sign-out clears the store',()=>{
  const one=createSessionOverview(), two=createSessionOverview();
  const before=one.read();
  const now=one.replace(before,{tasks:[task],meeting});
  assert.ok(now);
  assert.equal(one.replace(before,{tasks:[]}),null);
  assert.equal(two.replace(now,{tasks:[task]}),null);
  assert.deepEqual(two.read().tasks,[]);
  for(const bad of [{...task,owner:'New owner'},{...task,status:'done'},{...task,dueDate:'2026-02-30'}]){
    assert.equal(one.replace(now,{tasks:[bad],meeting}),null);
  }
  assert.equal(one.replace(now,{tasks:[task,task],meeting}),null);
  assert.equal(one.read(),now);
  one.end();
  assert.equal(one.read(),null);
  assert.equal(one.replace(now,{tasks:[]}),null);
});
