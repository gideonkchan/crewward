import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorkInbox} from '../site/work-inbox.mjs';
import {createTaskDependencies,maxDependencyLinks} from '../site/task-dependencies.mjs';
import {encodeTaskBackup} from '../site/task-backup.mjs';

function fill(n=5){
 const inbox=createWorkInbox();
 for(let i=1;i<=n;i++)assert.ok(inbox.add({title:'Synthetic task '+i,owner:'Synthetic owner '+i,doneWhen:'Synthetic proof '+i}).ok);
 return inbox;
}
const id=n=>'task-'+n;
function input(state,inbox,from,to){
 const read=state.read(inbox.list());
 return {from:id(from),to:id(to),fromVersion:read.rows.find(t=>t.id===id(from))?.version??1,toVersion:read.rows.find(t=>t.id===id(to))?.version??1,revision:read.revision};
}
const add=(s,i,from,to)=>s.add(i.list(),input(s,i,from,to));
const remove=(s,i,from,to)=>s.remove(i.list(),input(s,i,from,to));
const ids=rows=>rows.map(r=>r.task.id);

test('operator records and removes explicit direct links without modifying task data or backup; reverse and indirect paths are exact',()=>{
 const i=fill(),s=createTaskDependencies(),before=i.list(),backup=encodeTaskBackup(before);
 assert.equal(add(s,i,5,4).ok,true);assert.equal(add(s,i,4,2).ok,true);
 assert.equal(add(s,i,4,3).ok,true);assert.equal(add(s,i,3,2).ok,true);
 assert.equal(add(s,i,2,1).ok,true);
 let d=s.read(i.list(),id(5));
 assert.equal(d.totalLinks,5);assert.deepEqual(ids(d.predecessors),[id(4),id(2),id(3),id(1)]);
 assert.deepEqual(d.predecessors.find(r=>r.task.id===id(1)).path,[id(4),id(2),id(1)]);
 assert.deepEqual(d.downstream,[]);
 d=s.read(i.list(),id(1));assert.deepEqual(ids(d.downstream),[id(2),id(4),id(3),id(5)]);
 assert.deepEqual(d.downstream.find(r=>r.task.id===id(5)).path,[id(2),id(4),id(5)]);
 assert.equal(remove(s,i,4,2).ok,true);assert.deepEqual(s.read(i.list(),id(5)).predecessors.find(r=>r.task.id===id(1)).path,[id(4),id(3),id(2),id(1)]);
 assert.equal(remove(s,i,4,3).ok,true);assert.deepEqual(ids(s.read(i.list(),id(5)).predecessors),[id(4)]);
 assert.deepEqual(i.list(),before);assert.equal(encodeTaskBackup(i.list()),backup);
});

test('invalid, self, duplicate, cyclic and stale edits fail without a new link or version change',()=>{
 const i=fill(),s=createTaskDependencies(),before=i.list();
 assert.equal(add(s,i,1,1).code,'self-link');
 assert.equal(add(s,i,1,99).code,'missing-task');
 assert.equal(s.add(i.list(),{...input(s,i,1,2),to:'other'}).code,'invalid-link');
 const old=input(s,i,1,2);
 assert.equal(add(s,i,1,2).ok,true);assert.equal(add(s,i,1,2).code,'duplicate-link');
 assert.equal(s.remove(i.list(),old).code,'stale-link');
 assert.equal(add(s,i,2,3).ok,true);
 assert.equal(add(s,i,3,1).code,'cycle');
 assert.equal(add(s,i,3,2).code,'cycle');
 assert.equal(remove(s,i,1,3).code,'missing-link');
 assert.equal(s.read(i.list()).totalLinks,2);
 assert.deepEqual(i.list(),before);
 const staleEndpoint=input(s,i,4,1);
 i.updateStatus(id(4),i.list()[3].version,'blocked');
 assert.equal(s.add(i.list(),staleEndpoint).code,'stale-link');
 const staleTarget=input(s,i,4,1);
 i.updateStatus(id(1),i.list()[0].version,'done');
 assert.equal(s.add(i.list(),staleTarget).code,'stale-link');
 assert.equal(s.read(i.list()).totalLinks,2);
});

test('distinct duplicate titles remain distinct, status and evidence category are live local projection only',()=>{
 const i=fill(4),s=createTaskDependencies();
 const repeated=i.add({title:'Synthetic task 1',owner:'Synthetic owner 1',doneWhen:'Other proof'}).task;
 assert.equal(repeated.id,id(5));
 assert.ok(add(s,i,5,1).ok);assert.ok(add(s,i,5,2).ok);assert.ok(add(s,i,5,3).ok);assert.ok(add(s,i,5,4).ok);
 i.updateStatus(id(1),i.list()[0].version,'done');
 const t=i.list()[1],rev=i.revise(t.id,t.version,{doneWhen:t.doneWhen,dueDate:t.dueDate,nextAction:t.nextAction,evidenceUrl:'https://example.invalid/SECRET-DO-NOT-PROJECT'}).task;
 i.updateStatus(rev.id,rev.version,'done');
 i.updateStatus(id(3),i.list()[2].version,'blocked');
 const handoff=i.propose(id(4),i.list()[3].version,{to:'SECRET-RECIPIENT',note:'SECRET-NOTE'}).task;
 i.recordOutcome(handoff.id,handoff.version,{kind:'review',url:'https://example.invalid/SECRET-RECEIPT'});
 const before=i.list();
 let projected=s.read(before,id(5));
 assert.deepEqual(projected.predecessors.map(r=>r.task.status),['doneNoLink','doneUnverified','blocked','open']);
 assert.equal(projected.selected.title,projected.predecessors[0].task.title);
 assert.doesNotMatch(JSON.stringify(projected),/SECRET|example.invalid|Synthetic proof|Other proof/);
 projected.predecessors[0].path.push('fake');projected.rows[0].title='tampered output';
 assert.deepEqual(s.read(before,id(5)).predecessors[0].path,[id(1)]);
 assert.equal(s.read(before,id(5)).rows[0].title,'Synthetic task 1');
 i.updateStatus(id(1),i.list()[0].version,'open');
 assert.equal(s.read(i.list(),id(5)).predecessors[0].task.status,'open');
 assert.equal(s.read(i.list(),id(5)).totalLinks,4);
 assert.deepEqual(i.list().slice(1),before.slice(1));
});

test('invalid snapshot cannot erase edges; disappeared tasks prune permanently; disposed state refuses every operation',()=>{
 const i=fill(3),s=createTaskDependencies();
 assert.ok(add(s,i,2,1).ok);assert.ok(add(s,i,3,2).ok);
 const before=i.list();
 assert.equal(s.read([...before,before[0]]).code,'invalid-task-snapshot');
 for(const invalid of [null,[{...before[0],id:'key-1'}],[{...before[0],status:'ready'}],[{...before[0],version:0}],[{...before[0],title:'unsafe\ntext'}]])
  assert.equal(s.read(invalid).code,'invalid-task-snapshot');
 assert.equal(s.read(before).totalLinks,2);
 const stale=input(s,i,3,2);
 assert.equal(s.read(before.filter(t=>t.id!==id(1))).totalLinks,1);
 assert.equal(s.remove(before,stale).code,'stale-link');
 assert.equal(s.read(before).totalLinks,1);
 assert.equal(s.read(before,id(2)).predecessors.length,0);
 s.dispose();assert.equal(s.read(before).code,'disposed');assert.equal(s.add(before,stale).code,'disposed');assert.equal(s.remove(before,stale).code,'disposed');
 assert.equal(createTaskDependencies().read(before).totalLinks,0);
});

test('200-record chain, diamond fan-out and 400-link cap remain bounded and refuse an indirect cycle',()=>{
 const i=fill(200),s=createTaskDependencies();
 for(let j=2;j<=200;j++)assert.ok(add(s,i,j,j-1).ok);
 assert.equal(s.read(i.list(),id(200)).predecessors.length,199);
 assert.equal(s.read(i.list(),id(1)).downstream.length,199);
 assert.equal(add(s,i,1,200).code,'cycle');
 let count=199;
 outer:for(let j=3;j<=200;j++)for(let k=1;k<j-1;k++){
  assert.ok(add(s,i,j,k).ok);if(++count===maxDependencyLinks)break outer;
 }
 assert.equal(s.read(i.list()).totalLinks,maxDependencyLinks);
 assert.equal(add(s,i,200,1).code,'link-limit');
 assert.ok(remove(s,i,200,199).ok);
 assert.ok(add(s,i,200,1).ok);
 assert.equal(s.read(i.list(),id(1)).downstream.length,199);
});

test('sampled acyclic graph reachability against a simple independent transitive closure oracle',()=>{
 const n=12,i=fill(n),s=createTaskDependencies(),reachable=Array.from({length:n},()=>Array(n).fill(false));
 const edges=new Set();let seed=20261224;
 for(let step=0;step<300;step++){
  seed=(Math.imul(seed,1664525)+1013904223)>>>0;const a=seed%n;
  seed=(Math.imul(seed,1664525)+1013904223)>>>0;const b=seed%n;
  const key=a+'>'+b;
  const reject=a===b?'self-link':edges.has(key)?'duplicate-link':reachable[b][a]?'cycle':null;
  const result=add(s,i,a+1,b+1);
  if(reject)assert.equal(result.code,reject);
  else{assert.ok(result.ok);edges.add(key);reachable[a][b]=true;for(let k=0;k<n;k++)for(let f=0;f<n;f++)for(let t=0;t<n;t++)reachable[f][t] ||= reachable[f][k]&&reachable[k][t];}
  if(step%7===0&&edges.size){
   const edge=[...edges][step%edges.size], [from,to]=edge.split('>').map(Number);
   assert.ok(remove(s,i,from+1,to+1).ok);edges.delete(edge);
   for(const row of reachable)row.fill(false);
   for(const entry of edges){const [f,t]=entry.split('>').map(Number);reachable[f][t]=true;}
   for(let k=0;k<n;k++)for(let f=0;f<n;f++)for(let t=0;t<n;t++)reachable[f][t] ||= reachable[f][k]&&reachable[k][t];
  }
  for(let j=0;j<n;j++){
   const d=s.read(i.list(),id(j+1));
   assert.deepEqual(new Set(ids(d.predecessors)),new Set(reachable[j].map((yes,k)=>yes?id(k+1):null).filter(Boolean)));
   assert.deepEqual(new Set(ids(d.downstream)),new Set(reachable.map((row,k)=>row[j]?id(k+1):null).filter(Boolean)));
  }
 }
});

test('dependency impact counts distinct unfinished downstream tasks through done intermediates and ranks numeric ties',()=>{
 const i=fill(12),s=createTaskDependencies();
 // 1 feeds 2 and 3, both reach 4; 4 feeds 5. The diamond never double counts.
 for(const [a,b] of [[2,1],[3,1],[4,2],[4,3],[5,4],[12,11],[10,9]])assert.ok(add(s,i,a,b).ok);
 i.updateStatus(id(4),i.list()[3].version,'done');
 const before=i.list(),r=s.readImpact(before);assert.ok(r.ok);
 assert.equal(r.impact[0].task.id,id(1));assert.equal(r.impact[0].count,3);
 assert.deepEqual(r.impact.slice(1).map(x=>[x.task.id,x.count]),[[id(2),1],[id(3),1],[id(9),1],[id(11),1]]);
 assert.ok(!r.impact.some(x=>x.task.id===id(4)));assert.deepEqual(i.list(),before);
 i.updateStatus(id(4),i.list()[3].version,'open');assert.equal(s.readImpact(i.list()).impact[0].count,4);
 const old=s.readImpact(i.list());assert.equal(s.readImpact([...i.list(),i.list()[0]]).code,'invalid-task-snapshot');assert.deepEqual(s.readImpact(i.list()),old);
 assert.ok(s.readImpact(i.list().filter(x=>x.id!==id(1))).ok);assert.ok(!s.readImpact(i.list()).impact.some(x=>x.task.id===id(1)));
 s.dispose();assert.equal(s.readImpact(i.list()).code,'disposed');
});

test('dependency impact top ten remains bounded on a 200-task, 400-edge graph',()=>{
 const i=fill(200),s=createTaskDependencies();
 for(let n=2;n<=200;n++)assert.ok(add(s,i,n,n-1).ok);
 let count=199;outer:for(let n=3;n<=200;n++)for(let k=1;k<n-1;k++){
  assert.ok(add(s,i,n,k).ok);if(++count===maxDependencyLinks)break outer;
 }
 const r=s.readImpact(i.list());assert.equal(r.impact.length,10);assert.equal(r.impact[0].task.id,id(1));assert.equal(r.impact[0].count,199);assert.equal(s.read(i.list()).totalLinks,400);
});
