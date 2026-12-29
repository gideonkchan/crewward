import test from 'node:test';
import assert from 'node:assert/strict';
import {mountAdminEntry} from '../site/admin-route.mjs';
import {mountTaskDependencies} from '../site/task-dependencies.mjs';
import {mountPrivateDesk} from '../site/private-desk.mjs';

class Node {
 constructor(tag){this.tag=tag;this.children=[];this.events={};this.style={};this.value='';this.hidden=false;}
 append(...c){for(const child of c){child.parent=this;this.children.push(child);}}
 prepend(child){child.parent=this;this.children.unshift(child);}
 replaceChildren(...c){this.children=[];this.append(...c);}
 remove(){this.parent.children=this.parent.children.filter(n=>n!==this);}
 setAttribute(k,v){this[k]=v;}
 addEventListener(k,f){this.events[k]=f;}
 removeEventListener(k){delete this.events[k];}
 focus(options){this.focused=true;this.focusOptions=options;}
 scrollIntoView(options){this.scrollOptions=options;}
 reset(){walk(this).forEach(n=>{if(n.tag==='input'||n.tag==='textarea')n.value='';});}
 set innerHTML(_){throw new Error('Only text and nodes are allowed');}
 dispatch(k){return this.events[k]?.({preventDefault(){}});}
}
const walk=n=>[n,...n.children.flatMap(walk)];
const find=(r,key,value)=>walk(r).find(n=>n[key]===value);
function fixture(verify){
 const keys={'back':'a','form':'form','code':'input','submit':'button','end':'button','status':'p'};
 const nodes=Object.fromEntries(Object.entries(keys).map(([k,v])=>[k,new Node(v)]));
 const desk=new Node('section');desk.hidden=true;
 const host=new Node('main');host.classList=new Set();host.classList.remove=host.classList.delete;
 host.querySelector=s=>s==='[data-private-desk]'?desk:nodes[s.match(/data-admin-(\w+)/)?.[1]];
 const doc=new Node('document');doc.defaultView=new Node('window');doc.defaultView.performance={now:()=>Date.now()};doc.createElement=t=>new Node(t);
 doc.getElementById=()=>null;doc.querySelector=()=>host;
 doc.querySelectorAll=()=>[{getAttribute:()=> 'https://www.midasapp.ai/api/site-data/key_1234'}];
 mountAdminEntry(doc,new URL('https://fixture.midaslab.app/admin'),verify);
 return {nodes,desk,doc,signIn:()=>{nodes.code.value='synthetic';return nodes.form.dispatch('submit');}};
}
test('signed-in entry allows one work handoff and one private meeting, then purges both',async()=>{
 const {nodes,desk,signIn}=fixture(async()=>({kind:'accepted',expiresInSeconds:45}));
 assert.equal(desk.hidden,true);
 await signIn();
 assert.equal(desk.hidden,false);
 find(desk,'textContent','Bring your team').dispatch('click');
 const task=name=>find(desk,'name',name);
 task('title').value='Verify <b>release</b>';
 task('owner').value='Gideon';
 assert.equal(task('owner').autocomplete,'off');
 task('doneWhen').value='Review evidence';
 task('key').value='LAB-1';
 task('evidence').value='https://Example.TEST/private-proof';
 task('title').focused=false;
 find(desk,'tag','select').value='blocked';
 task('title').parent.parent.dispatch('submit');
 assert.equal(find(desk,'textContent','Verify <b>release</b>').focused,true);
 assert.equal(find(desk,'tag','select').value,'all');
 assert.equal(task('title').focused,false);
 assert.equal(task('title').value,'');
 const evidence=find(desk,'textContent','Open unverified evidence at example.test');
 assert.equal(evidence.href,'https://example.test/private-proof');
 assert.equal(evidence.rel,'noopener noreferrer');
 assert.equal(evidence.referrerPolicy,'no-referrer');
 find(desk,'textContent','Add another task').dispatch('click');
 assert.equal(task('title').focused,true);
 task('next').value='Reviewer';
 find(desk,'textContent','Propose handoff').parent.children.find(n=>n.tag==='button').dispatch('click');
 assert.ok(find(desk,'textContent','Ready · work not reported in progress · Owner: Gideon'));
 task('recipient').value='Reviewer';
 find(desk,'textContent','Record acceptance').dispatch('click');
 assert.ok(find(desk,'textContent','Ready · work not reported in progress · Owner: Reviewer'));
 assert.equal(find(desk,'textContent','Verify <b>release</b>').focused,true);
 find(desk,'textContent','Agents’ Meeting').dispatch('click');
 const meetingForm=task('summary').parent.parent.parent;
 find(meetingForm,'name','title').value='Founder meeting';
 task('summary').value='Next release goes to QA.';
 task('transcript').value='This stays private.';
 meetingForm.dispatch('submit');
 assert.ok(find(desk,'textContent','Next release goes to QA.'));
 nodes.end.dispatch('click');
 assert.equal(desk.hidden,true);
 assert.equal(desk.children.length,0);
 await signIn();
 assert.equal(find(desk,'textContent','Next release goes to QA.'),undefined);
 assert.equal(find(desk,'textContent','Verify <b>release</b>'),undefined);
 nodes.end.dispatch('click');
});
test('failed authentication and navigation during delayed sign-in leave the desk empty',async()=>{
 const rejected=fixture(async()=>({kind:'rejected'}));
 await rejected.signIn();
 assert.equal(rejected.desk.hidden,true);
 let resolve;
 const delayed=fixture(()=>new Promise(r=>{resolve=r;}));
 const outstanding=delayed.signIn();
 delayed.doc.defaultView.dispatch('pagehide');
 resolve({kind:'accepted',expiresInSeconds:45});
 await outstanding;
 assert.equal(delayed.desk.hidden,true);
 assert.equal(delayed.desk.children.length,0);
});


test('signed-in workflow distinguishes an explicit recent report from readiness, waiting, and expiry',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});
 const {nodes,desk,signIn}=fixture(async()=>({kind:'accepted',expiresInSeconds:601}));
 await signIn();
 const task=name=>find(desk,'name',name);
 task('title').value='Synthetic work';
 task('owner').value='Synthetic owner';
 task('doneWhen').value='Proof reviewed';
 task('title').parent.parent.dispatch('submit');
 const has=label=>assert.ok(find(desk,'textContent',label+' · Owner: Synthetic owner'),label);
 const record=value=>{
   task('work-status').value=value;
   find(desk,'textContent','Record status').dispatch('click');
 };
 has('Ready · work not reported in progress');
 record('waiting');
 has('Waiting · recorded here');
 record('in-progress');
 has('In progress · from your notes, not live verified');
 t.mock.timers.tick(299999);
 has('In progress · from your notes, not live verified');
 t.mock.timers.tick(1);
 has('Activity unknown · your last update is no longer current');
 record('ready');
 has('Ready · work not reported in progress');
 record('in-progress');
 find(desk,'textContent','Mark done').dispatch('click');
 has('Done · recorded here');
 find(desk,'textContent','Reopen work').dispatch('click');
 has('Ready · work not reported in progress');
 nodes.end.dispatch('click');
 assert.equal(desk.children.length,0);
 t.mock.timers.tick(300000);
 assert.equal(desk.children.length,0);
});

test('owner overview shows exact owner, handoff recipient and meeting summary, but not the transcript',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:Date.parse('2026-12-17T12:00:00Z')});
 const {nodes,desk,signIn}=fixture(async()=>({kind:'accepted',expiresInSeconds:45}));
 await signIn();
 const button=text=>walk(desk).find(n=>n.tag==='button'&&n.textContent===text);
 const field=name=>find(desk,'name',name);
 assert.equal(button('Overview')['aria-pressed'],'true');
 button('Start from scratch').dispatch('click');
 field('title').value='Accept fixture';
 field('owner').value='Writer';
 field('doneWhen').value='Review signed proof';
 field('title').parent.parent.dispatch('submit');
 field('edit-next').value='Check the updated receipt';
 field('edit-due').value='2026-12-21';
 field('edit-next').parent.parent.dispatch('submit');
 button('Overview').dispatch('click');
 assert.ok(find(desk,'textContent','Next action: Check the updated receipt'));
 button('Open task: Accept fixture').dispatch('click');
 field('next').value='Reviewer';
 find(desk,'textContent','Propose handoff').parent.children.find(n=>n.tag==='button').dispatch('click');
 button('Overview').dispatch('click');
 assert.ok(find(desk,'textContent','Handoff pending · Accept fixture'));
 assert.ok(find(desk,'textContent','Owner: Writer · Due: 2026-12-21'));
 assert.ok(find(desk,'textContent','Awaiting decision from: Reviewer'));
 button('Open task: Accept fixture').dispatch('click');
 assert.equal(button('Work inbox')['aria-pressed'],'true');
 assert.ok(find(desk,'textContent','Accept fixture').focused);
 button('Agents’ Meeting').dispatch('click');
 const meetingForm=field('summary').parent.parent.parent;
 find(meetingForm,'name','title').value='Next release';
 field('summary').value='Review the receipt first.';
 field('transcript').value='Transcript is not in the overview.';
 meetingForm.dispatch('submit');
 button('Overview').dispatch('click');
 const ownerPanel=find(desk,'textContent','Latest recorded meeting').parent;
 assert.ok(find(ownerPanel,'textContent','Review the receipt first.'));
 assert.equal(find(ownerPanel,'textContent','Transcript is not in the overview.'),undefined);
 button('Open latest meeting').dispatch('click');
 assert.equal(button('Agents’ Meeting')['aria-pressed'],'true');
 assert.ok(walk(desk).some(n=>n.tag==='h3'&&n.textContent==='Next release'&&n.focused));
 nodes.end.dispatch('click');
 assert.equal(desk.children.length,0);
});

test('question fallback prepares text locally, never opens a provider or attaches evidence by default, and clears on sign-out',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});
 const {nodes,desk,signIn}=fixture(async()=>({kind:'accepted',expiresInSeconds:45}));
 await signIn();
 const button=text=>walk(desk).find(n=>n.tag==='button'&&n.textContent===text);
 const field=name=>find(desk,'name',name);
 button('Bring your team').dispatch('click');
 field('title').value='Check release receipt';
 field('owner').value='Writer';
 field('doneWhen').value='Proof accepted';
 field('key').value='T15';
 field('evidence').value='https://example.test/proof';
 field('title').parent.parent.dispatch('submit');
 field('manager-question').value='Who reviews this?';
 field('manager-question').parent.parent.dispatch('submit');
 const draft=field('manager-draft');
 assert.match(draft.value,/Question for Codex Manager: Who reviews this\?/);
 assert.doesNotMatch(draft.value,/example.test|Proof accepted/);
 field('include-evidence').checked=true;
 field('manager-question').parent.parent.dispatch('submit');
 assert.match(draft.value,/Unverified evidence link: https:\/\/example.test\/proof/);
 assert.equal(find(desk,'textContent','Open ChatGPT in a new tab').href,'https://chatgpt.com/');
 button('Clear prepared message').dispatch('click');
 assert.equal(draft.value,'');
 nodes.end.dispatch('click');
 assert.equal(desk.children.length,0);
});

test('question survives filtering, but edits require preparing again and sign-out clears it',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});
 const {nodes,desk,signIn}=fixture(async()=>({kind:'accepted',expiresInSeconds:45}));
 await signIn();
 const button=text=>walk(desk).find(n=>n.tag==='button'&&n.textContent===text);
 const field=name=>find(desk,'name',name);
 button('Start from scratch').dispatch('click');
 const add=()=>{
   field('title').value='Review the receipt';
   field('owner').value='Owner';
   field('doneWhen').value='Receipt checked';
   field('evidence').value='https://example.test/old';
   field('title').parent.parent.dispatch('submit');
 };
 add();
 const filter=find(desk,'tag','select');
 const select=value=>{filter.value=value;filter.dispatch('change');};
 field('manager-question').value='Who owns the receipt?';
 field('manager-question').dispatch('input');
 select('blocked');
 assert.equal(field('manager-question'),undefined);
 select('all');
 assert.equal(field('manager-question').value,'Who owns the receipt?');
 field('include-evidence').checked=true;
 field('include-evidence').dispatch('change');
 field('manager-question').parent.parent.dispatch('submit');
 select('blocked');
 select('all');
 assert.match(field('manager-draft').value,/https:\/\/example\.test\/old/);
 field('edit-evidence').value='https://example.test/new';
 field('edit-evidence').parent.parent.dispatch('submit');
 assert.equal(field('manager-question').value,'Who owns the receipt?');
 assert.equal(field('include-evidence').checked,false);
 assert.equal(field('manager-draft').value,'');
 field('manager-question').parent.parent.dispatch('submit');
 assert.doesNotMatch(field('manager-draft').value,/example\.test/);
 button('Clear prepared message').dispatch('click');
 select('blocked');
 select('all');
 assert.equal(field('manager-question').value,'');
 field('manager-question').value='Private next question';
 field('manager-question').dispatch('input');
 nodes.end.dispatch('click');
 await signIn();
 button('Start from scratch').dispatch('click');
 add();
 assert.equal(field('manager-question').value,'');
 nodes.end.dispatch('click');
});

test('signed-in desk backs up only non-secret task fields and restores in a fresh empty session',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});
 const {nodes,desk,signIn}=fixture(async()=>({kind:'accepted',expiresInSeconds:45}));
 assert.equal(find(desk,'textContent','Prepare backup'),undefined);
 await signIn();
 const button=text=>find(desk,'textContent',text);
 const field=name=>find(desk,'name',name);
 button('Start from scratch').dispatch('click');
 field('title').value='Review <b>paper</b>';
 field('owner').value='Fixture owner';
 field('doneWhen').value='Read the receipt';
 field('evidence').value='https://example.test/private-evidence';
 field('title').parent.parent.dispatch('submit');
 field('work-status').value='waiting';
 button('Record status').dispatch('click');
 field('manager-question').value='Private manager question';
 field('manager-question').parent.parent.dispatch('submit');
 button('Prepare backup').dispatch('click');
 const backupText=walk(desk).find(n=>n.tag==='label'&&n.textContent==='Review and copy this backup ').children[0];
 const raw=backupText.value;
 assert.doesNotMatch(raw,/example.test|Private manager question|synthetic/);
 assert.match(raw,/Review <b>paper<\/b>/);
 assert.match(raw,/"status": "blocked"/);
 nodes.end.dispatch('click');
 assert.equal(backupText.value,'');
 assert.equal(desk.children.length,0);
 await signIn();
 const picker=walk(desk).find(n=>n.type==='file');
 const restore=button('Restore tasks into this session');
 let resolve;
 picker.files=[{size:raw.length,text:()=>new Promise(r=>{resolve=r;})}];
 const obsolete=picker.dispatch('change');
 picker.files=[{size:raw.length,text:async()=>raw}];
 await picker.dispatch('change');
 assert.equal(restore.disabled,false);
 resolve('not valid JSON');await obsolete;
 restore.dispatch('click');
 assert.ok(button('Waiting · recorded here · Owner: Fixture owner'));
 assert.equal(button('Review <b>paper</b>').tag,'h4');
 await picker.dispatch('change');
 assert.ok(button('Restore needs an empty work inbox. No tasks were changed.'));
 assert.equal(restore.disabled,true);
 nodes.end.dispatch('click');
});

test('owner work status partitions the full inbox and expires reports behind hidden sections/filters',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});
 const {nodes,desk,doc,signIn}=fixture(async()=>({kind:'accepted',expiresInSeconds:1000}));
 await signIn();
 const field=name=>find(desk,'name',name);
 const button=(text,area=desk)=>walk(area).find(n=>n.tag==='button'&&n.textContent===text);
 const status=()=>find(desk,'id','cw-work-status-now-heading').parent;
 const counts=(...expected)=>{
   const summary=status();
   for(const text of expected)assert.ok(find(summary,'textContent',text),text);
 };
 const add=name=>{
   field('title').value=name;field('owner').value='Synthetic owner';field('doneWhen').value='Proof';
   field('title').parent.parent.dispatch('submit');
 };
 const card=name=>find(desk,'textContent',name).parent;
 const change=(name,value)=>{
   const area=card(name);find(area,'name','work-status').value=value;
   button('Record status',area).dispatch('click');
 };
 counts('Total session tasks: 0','In progress (reported here, not verified): 0','Waiting: 0','Ready / no update yet: 0','No current work update: 0','Done (recorded here, not verified): 0','Pending handoffs: 0 (separate from status counts; not evidence of activity).');
 button('Start from scratch').dispatch('click');
 for(const name of ['Fixture A','Fixture B','Fixture C','Fixture D','Fixture E']) add(name);
 change('Fixture A','in-progress');change('Fixture B','waiting');button('Mark done',card('Fixture D')).dispatch('click');
 t.mock.timers.tick(1000);change('Fixture E','in-progress');
 // Pending handoff does not create activity or transfer the report.
 find(card('Fixture A'),'name','next').value='Receiver';
 button('Propose handoff',card('Fixture A')).dispatch('click');
 counts('Total session tasks: 5','In progress (reported here, not verified): 2','Waiting: 1','Ready / no update yet: 1','No current work update: 0','Done (recorded here, not verified): 1','Pending handoffs: 1 (separate from status counts; not evidence of activity).');
 const select=find(desk,'tag','select');select.value='done';select.dispatch('change');
 assert.equal(find(desk,'textContent','Fixture A'),undefined);
 button('Agents’ Meeting').dispatch('click');
 assert.equal(status().parent.parent.hidden,true);
 t.mock.timers.tick(298999);
 counts('In progress (reported here, not verified): 2','No current work update: 0');
 t.mock.timers.tick(1); // A expires even though hidden by both tab and filter.
 counts('In progress (reported here, not verified): 1','No current work update: 1');
 t.mock.timers.tick(1000);
 counts('In progress (reported here, not verified): 0','No current work update: 2');
 // A backwards clock correction cannot turn an already expired report into active work.
 t.mock.timers.setTime(601001);doc.hidden=false;doc.dispatch('visibilitychange');
 counts('In progress (reported here, not verified): 0','No current work update: 2');
 button('Work inbox').dispatch('click');select.value='all';select.dispatch('change');
 assert.ok(find(card('Fixture A'),'textContent','Activity unknown · your last update is no longer current · Owner: Synthetic owner'));
 // Explicit acceptance invalidates old-owner report; not an inferred active run.
 find(card('Fixture A'),'name','recipient').value='Receiver';
 button('Record acceptance',card('Fixture A')).dispatch('click');
 counts('Ready / no update yet: 2','No current work update: 1','Pending handoffs: 0 (separate from status counts; not evidence of activity).');
 change('Fixture E','in-progress');
 counts('In progress (reported here, not verified): 1','No current work update: 0');
 const retained=walk(status()).filter(n=>n.tag==='li'||n.textContent?.startsWith('Total session tasks:')||n.textContent?.startsWith('Pending handoffs:'));
 const cardLine=find(card('Fixture E'),'textContent','In progress · from your notes, not live verified · Owner: Synthetic owner');
 nodes.end.dispatch('click');
 assert.equal(desk.children.length,0);
 assert.ok(retained.length>=7);
 for(const item of retained)assert.equal(item.textContent,'');
 assert.equal(cardLine.textContent,'');
 t.mock.timers.tick(300000);assert.equal(desk.children.length,0);
 for(const item of retained)assert.equal(item.textContent,'');
 await signIn();counts('Total session tasks: 0','In progress (reported here, not verified): 0');
 nodes.end.dispatch('click');
});

test('work status summary and retained private activity line scrub on pagehide and administrator expiry',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});
 for(const pagehide of [true,false]){
   const {nodes,desk,doc,signIn}=fixture(async()=>({kind:'accepted',expiresInSeconds:30}));
   await signIn();
   const button=text=>walk(desk).find(n=>n.tag==='button'&&n.textContent===text);
   const field=name=>find(desk,'name',name);
   button('Start from scratch').dispatch('click');
   field('title').value='Synthetic job';field('owner').value='Synthetic owner';field('doneWhen').value='Proof';
   field('title').parent.parent.dispatch('submit');
   field('work-status').value='in-progress';button('Record status').dispatch('click');
   const line=find(desk,'textContent','In progress (reported here, not verified): 1');
   const cardLine=find(desk,'textContent','In progress · from your notes, not live verified · Owner: Synthetic owner');
   assert.ok(line&&cardLine);
   if(pagehide)doc.defaultView.dispatch('pagehide');else t.mock.timers.tick(30000);
   assert.equal(line.textContent,'');assert.equal(cardLine.textContent,'');assert.equal(desk.children.length,0);
   t.mock.timers.tick(300000);
   assert.equal(desk.children.length,0);assert.equal(line.textContent,'');assert.equal(cardLine.textContent,'');
 }
});

test('wall rollback before report expiry cannot extend the real elapsed five-minute bound',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});
 const {nodes,desk,doc,signIn}=fixture(async()=>({kind:'accepted',expiresInSeconds:1000}));
 let elapsed=0;
 doc.defaultView.performance={now:()=>elapsed};
 await signIn();
 const field=name=>find(desk,'name',name),button=text=>walk(desk).find(n=>n.tag==='button'&&n.textContent===text);
 const summary=()=>find(desk,'id','cw-work-status-now-heading').parent;
 const has=s=>assert.ok(find(summary(),'textContent',s),s);
 button('Start from scratch').dispatch('click');
 field('title').value='Clock fixture';field('owner').value='Owner';field('doneWhen').value='Proof';
 field('title').parent.parent.dispatch('submit');
 field('work-status').value='in-progress';button('Record status').dispatch('click');
 has('In progress (reported here, not verified): 1');
 elapsed=200000;t.mock.timers.tick(200000);
 t.mock.timers.setTime(650000); // Clock moves back 150s but still later than the recorded timestamp.
 doc.hidden=false;doc.dispatch('visibilitychange');
 has('In progress (reported here, not verified): 1');
 elapsed=299999;t.mock.timers.tick(99999);
 has('In progress (reported here, not verified): 1');
 elapsed=300000;t.mock.timers.tick(1);
 has('In progress (reported here, not verified): 0');has('No current work update: 1');
 // A tab suspended without callbacks reclassifies immediately on resume.
 field('work-status').value='in-progress';button('Record status').dispatch('click');has('In progress (reported here, not verified): 1');
 elapsed=600000;doc.hidden=false;doc.dispatch('visibilitychange');
 has('In progress (reported here, not verified): 0');has('No current work update: 1');
 // Missing monotonic clock never implies current work.
 delete doc.defaultView.performance;
 field('work-status').value='in-progress';button('Record status').dispatch('click');
 has('In progress (reported here, not verified): 0');has('No current work update: 1');
 nodes.end.dispatch('click');
});

test('counts-only brief refreshes reports and clears retained preview on change, navigation and sign-out',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});
 const {nodes,desk,signIn}=fixture(async()=>({kind:'accepted',expiresInSeconds:1000}));await signIn();
 const field=n=>find(desk,'name',n),btn=n=>find(desk,'textContent',n);
 btn('Work inbox').dispatch('click');field('title').value='private project';field('owner').value='secret owner';field('doneWhen').value='internal evidence';field('title').parent.parent.dispatch('submit');
 field('work-status').value='in-progress';btn('Record status').dispatch('click');
 btn('Overview').dispatch('click');find(desk,'textContent','Workspace records').parent.open=true;const prepare=btn('Prepare work summary');prepare.dispatch('click');
 const preview=field('status-brief');assert.equal(preview.scrollTop,0);assert.match(preview.value,/In progress \(reported here, not verified\): 1/);assert.doesNotMatch(preview.value,/private project|secret owner|internal evidence/);
 t.mock.timers.setTime(900000); // move time without firing scheduled timeout first
 preview.scrollTop=200;preview.setSelectionRange=(start,end)=>{preview.selection=[start,end];};
 prepare.dispatch('click');assert.equal(preview.scrollTop,0);assert.deepEqual(preview.selection,[0,0]);assert.match(preview.value,/No current work update: 1/);assert.match(preview.value,/In progress \(reported here, not verified\): 0/);
 btn('Clear work summary').dispatch('click');assert.equal(preview.value,'');prepare.dispatch('click');assert.ok(preview.value);
 btn('Work inbox').dispatch('click');assert.equal(preview.value,'');prepare.dispatch('click');assert.equal(preview.value,'');
 btn('Overview').dispatch('click');prepare.dispatch('click');assert.ok(preview.value);const stale=prepare.events.click;
 nodes.end.dispatch('click');assert.equal(preview.value,'');assert.equal(prepare.disabled,true);stale({preventDefault(){}});assert.equal(preview.value,'');
});

test('counts-only brief refuses an elapsed administrator deadline before a delayed expiry timer',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});
 const {desk,nodes,signIn}=fixture(async()=>({kind:'accepted',expiresInSeconds:45}));await signIn();
 find(desk,'textContent','Workspace records').parent.open=true;const prepare=find(desk,'textContent','Prepare work summary');prepare.dispatch('click');
 const preview=find(desk,'name','status-brief');assert.ok(preview.value);
 t.mock.timers.setTime(645000);prepare.dispatch('click');assert.equal(preview.value,'');
 nodes.end.dispatch('click');
});

test('handoff readiness reads only exact current roster categories and is scrubbed on navigation or retirement',async()=>{
 const {desk,nodes,signIn}=fixture(async()=>({kind:'accepted',expiresInSeconds:45}));await signIn();
 const field=n=>find(desk,'name',n),btn=n=>find(desk,'textContent',n);
 btn('Connections').dispatch('click');field('roster-name').value='Role Reviewer';field('roster-provider').value='Claude';field('roster-name').parent.parent.dispatch('submit');
 btn('Edit recorded details').dispatch('click');field('roster-availability').value='manual-available';btn('Save recorded role details').parent.parent.dispatch('submit');
 btn('Work inbox').dispatch('click');field('title').value='Synthetic handoff';field('owner').value='Synthetic owner';field('doneWhen').value='Proof';field('title').parent.parent.dispatch('submit');
 field('next').value='Role Reviewer';btn('Propose handoff').parent.children.find(n=>n.tag==='button').dispatch('click');
 const check=btn('Check recorded recipient readiness');const line=check.parent.children[1];check.dispatch('click');
 assert.match(line.textContent,/Recorded provider: Claude/);assert.doesNotMatch(line.textContent,/Role Reviewer/);assert.match(line.textContent,/Not live verified/);
 assert.ok(btn('Handoff proposed to Role Reviewer. Synthetic owner remains responsible until accepted.'));
 btn('Connections').dispatch('click');assert.equal(line.textContent,'');check.dispatch('click');assert.equal(line.textContent,'');
 btn('Edit recorded details').dispatch('click');field('roster-availability').value='unavailable';btn('Save recorded role details').parent.parent.dispatch('submit');
 btn('Work inbox').dispatch('click');check.dispatch('click');assert.match(line.textContent,/Your notes say unavailable/);
 const stale=check.events.click;field('recipient').value='Role Reviewer';btn('Record acceptance').dispatch('click');assert.equal(line.textContent,'');assert.equal(check.disabled,true);stale({preventDefault(){}});assert.equal(line.textContent,'');
 nodes.end.dispatch('click');assert.equal(desk.children.length,0);
});

for(const termination of ['elapsed-before-timer','pagehide','expiry'])test('handoff readiness scrubs previously shown category on '+termination,async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});
 const {desk,doc,nodes,signIn}=fixture(async()=>({kind:'accepted',expiresInSeconds:45}));await signIn();
 const field=n=>find(desk,'name',n),btn=n=>find(desk,'textContent',n);
 btn('Connections').dispatch('click');field('roster-name').value='Reviewer';field('roster-provider').value='Codex';field('roster-name').parent.parent.dispatch('submit');
 btn('Work inbox').dispatch('click');field('title').value='Fixture task';field('owner').value='Owner';field('doneWhen').value='Proof';field('title').parent.parent.dispatch('submit');
 field('next').value='Reviewer';btn('Propose handoff').parent.children.find(n=>n.tag==='button').dispatch('click');
 const check=btn('Check recorded recipient readiness');const line=check.parent.children[1],callback=check.events.click;check.dispatch('click');assert.match(line.textContent,/Recorded provider: Codex/);
 if(termination==='elapsed-before-timer'){t.mock.timers.setTime(645000);callback({preventDefault(){}});assert.equal(line.textContent,'');nodes.end.dispatch('click');}
 else if(termination==='pagehide')doc.defaultView.dispatch('pagehide');else t.mock.timers.tick(45000);
 assert.equal(line.textContent,'');callback({preventDefault(){}});assert.equal(line.textContent,'');assert.equal(desk.children.length,0);
});

test('dependency impact and exact task navigation count distinct records, reset filters, scrub retired options',async()=>{
 const {nodes,desk,signIn}=fixture(async()=>({kind:'accepted',expiresInSeconds:45}));await signIn();
 const field=n=>find(desk,'name',n),btn=n=>find(desk,'textContent',n);
 btn('Work inbox').dispatch('click');
 for(let k=1;k<=3;k++){field('title').value='Dependency fixture '+k;field('owner').value='Synthetic owner';field('doneWhen').value='Synthetic proof';field('title').parent.parent.dispatch('submit');}
 const panel=btn('Task dependencies (recorded)').parent;panel.open=true;panel.dispatch('toggle');
 function connect(from,to){field('dependency-task').value='task-'+from;field('dependency-task').dispatch('change');field('dependency-predecessor').value='task-'+to;field('dependency-predecessor').dispatch('change');btn('Record dependency').dispatch('click');}
 connect(2,1);connect(3,2);
 const impact=find(desk,'className','cw-dependency-impact');assert.ok(find(impact,'textContent','2 distinct unfinished downstream task(s)'));
 btn('Inspect prerequisite #1').dispatch('click');assert.equal(field('dependency-task').value,'task-1');
 const selected=btn('Open selected task #1');selected.dispatch('click');assert.ok(btn('Dependency fixture 1').focused);
 btn('Open downstream task #2').dispatch('click');assert.ok(btn('Dependency fixture 2').focused);
 const c1=btn('Dependency fixture 1').parent;find(c1,'textContent','Mark done').dispatch('click');assert.equal(btn('Inspect prerequisite #1'),undefined);
 field('dependency-task').value='task-3';field('dependency-task').dispatch('change');
 const filter=find(desk,'aria-describedby','cw-desk-completion-evidence-count');filter.value='open';filter.dispatch('change');
 assert.equal(btn('Dependency fixture 1'),undefined);
 const query=field('task-finder-query'),due=field('task-finder-due');query.value='fixture 3';due.value='undated';query.parent.parent.dispatch('submit');
 assert.equal(btn('Dependency fixture 2'),undefined);
 const indirect=btn('Open predecessor task #1'),stale=indirect.events.click;indirect.dispatch('click');
 assert.equal(filter.value,'all');assert.equal(query.value,'');assert.equal(due.value,'any');
 const heading=btn('Dependency fixture 1');assert.ok(heading.focused);assert.deepEqual(heading.focusOptions,{preventScroll:true});assert.deepEqual(heading.scrollOptions,{block:'start',inline:'nearest',behavior:'instant'});assert.ok(find(heading.parent,'textContent','Reopen work'));
 assert.ok(btn('2 direct dependency link(s) recorded.'));stale({preventDefault(){}});assert.ok(btn('2 direct dependency link(s) recorded.'));
 const retained=field('dependency-task').children.slice(),closed=btn('Open predecessor task #1'),closedCallback=closed.events.click;
 panel.open=false;panel.dispatch('toggle');assert.equal(field('dependency-task').children.length,0);assert.ok(retained.every(n=>!n.textContent&&!n.value));assert.equal(closed.textContent,'');closedCallback({preventDefault(){}});
 panel.open=true;panel.dispatch('toggle');assert.equal(field('dependency-task').value,'task-3');assert.ok(btn('2 direct dependency link(s) recorded.'));
 const hidden=btn('Open predecessor task #2'),hiddenCallback=hidden.events.click;btn('Overview').dispatch('click');assert.equal(field('dependency-task').children.length,0);assert.equal(hidden.textContent,'');hiddenCallback({preventDefault(){}});
 btn('Work inbox').dispatch('click');assert.equal(field('dependency-task').value,'task-3');const ended=btn('Open predecessor task #2'),endedCallback=ended.events.click;nodes.end.dispatch('click');assert.equal(ended.textContent,'');assert.equal(ended.disabled,true);endedCallback({preventDefault(){}});assert.equal(desk.children.length,0);
});

test('dependency inspect and navigation refuse changed records and restore focus only from a retired focused control',()=>{
 const root=new Node('div'),doc={createElement:tag=>{const n=new Node(tag);n.focus=()=>{doc.activeElement=n;};return n;}};
 const rows=[1,2,3].map(n=>({id:'task-'+n,version:1,title:'Task '+n,owner:'Owner',status:'open',evidenceUrl:''}));
 let actions=[];const view=mountTaskDependencies(root,doc,{readTasks:()=>rows,openTask:(id,version)=>{actions.push([id,version]);return false;}});
 const field=n=>find(root,'name',n),btn=n=>find(root,'textContent',n);btn('Task dependencies (recorded)').parent.open=true;view.setVisible(true);
 function connect(a,b){field('dependency-task').value='task-'+a;field('dependency-task').dispatch('change');field('dependency-predecessor').value='task-'+b;field('dependency-predecessor').dispatch('change');btn('Record dependency').dispatch('click');}
 connect(2,1);connect(3,2);
 let inspect=btn('Inspect prerequisite #1');inspect.focus();rows[2].status='done';rows[2].version=2;inspect.dispatch('click');assert.equal(field('dependency-task').value,'task-3');assert.equal(doc.activeElement,field('dependency-task'));
 inspect=btn('Inspect prerequisite #1');inspect.dispatch('click');assert.equal(field('dependency-task').value,'task-1');
 let open=btn('Open downstream task #2');open.focus();rows[1].version=2;open.dispatch('click');assert.deepEqual(actions,[]);assert.equal(doc.activeElement,field('dependency-task'));
 open=btn('Open downstream task #2');open.focus();open.dispatch('click');assert.deepEqual(actions,[['task-2',2]]);assert.equal(doc.activeElement,field('dependency-task'));
 open=btn('Open downstream task #2');field('dependency-predecessor').focus();open.dispatch('click');assert.equal(doc.activeElement,field('dependency-predecessor'));
 view.dispose();
});

for(const endKind of ['elapsed-before-timer','pagehide','expiry'])test('dependency private options and ranked details retire on '+endKind,async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});const {desk,doc,nodes,signIn}=fixture(async()=>({kind:'accepted',expiresInSeconds:45}));await signIn();
 const field=n=>find(desk,'name',n),btn=n=>find(desk,'textContent',n);btn('Work inbox').dispatch('click');
 for(let k=1;k<=2;k++){field('title').value='Dependency '+k;field('owner').value='Owner';field('doneWhen').value='Proof';field('title').parent.parent.dispatch('submit');}
 const panel=btn('Task dependencies (recorded)').parent;panel.open=true;panel.dispatch('toggle');
 field('dependency-task').value='task-2';field('dependency-task').dispatch('change');field('dependency-predecessor').value='task-1';field('dependency-predecessor').dispatch('change');btn('Record dependency').dispatch('click');
 const options=field('dependency-task').children.slice(),inspect=btn('Inspect prerequisite #1'),remove=btn('Remove predecessor link #1'),staleRemove=remove.events.click;
 if(endKind==='elapsed-before-timer'){t.mock.timers.setTime(645000);staleRemove({preventDefault(){}});assert.equal(inspect.textContent,'');assert.equal(field('dependency-task').children.length,0);nodes.end.dispatch('click');}
 else if(endKind==='pagehide')doc.defaultView.dispatch('pagehide');else t.mock.timers.tick(45000);
 assert.ok(options.every(n=>!n.textContent&&!n.value));assert.equal(inspect.textContent,'');assert.equal(remove.textContent,'');staleRemove({preventDefault(){}});assert.equal(desk.children.length,0);
});

test('fill missing completed link without reopen, invalid draft retained for correction, scrub link on hiding/retirement',async()=>{
 const {desk,nodes,signIn}=fixture(async()=>({kind:'accepted',expiresInSeconds:45}));await signIn();
 const field=n=>find(desk,'name',n),btn=n=>find(desk,'textContent',n);btn('Work inbox').dispatch('click');
 field('title').value='Completed fixture';field('owner').value='Synthetic owner';field('doneWhen').value='Done proof';field('title').parent.parent.dispatch('submit');btn('Mark done').dispatch('click');
 const summary=btn('Add missing completion evidence link'),panel=summary.parent;panel.open=true;
 const proof=field('completion-evidence'),form=proof.parent.parent,submit=form.events.submit;
 proof.value='https://example.invalid/proof?secret=unsafe';form.dispatch('submit');assert.ok(btn('Use a plain HTTPS link up to 2048 characters, without query, fragment or embedded credentials.'));assert.equal(proof.value,'https://example.invalid/proof?secret=unsafe');
 proof.value='https://example.invalid/proof';panel.open=false;panel.dispatch('toggle');assert.equal(proof.value,'');panel.open=true;proof.value='https://example.invalid/proof';form.dispatch('submit');
 assert.equal(proof.value,'');assert.equal(proof.disabled,true);assert.ok(btn('Completion recorded · link unverified'));assert.ok(btn('Reopen work'));assert.equal(btn('Add missing completion evidence link'),undefined);
 const anchor=btn('Open unverified evidence at example.invalid');assert.equal(anchor.href,'https://example.invalid/proof');assert.equal(anchor.rel,'noopener noreferrer');assert.equal(anchor.referrerPolicy,'no-referrer');
 submit({preventDefault(){}});assert.equal(proof.value,'');btn('Overview').dispatch('click');assert.equal(anchor.href,'');assert.equal(anchor.textContent,'');assert.equal(anchor.hidden,true);
 btn('Work inbox').dispatch('click');assert.equal(anchor.href,'https://example.invalid/proof');assert.equal(anchor.hidden,false);
 const filter=find(desk,'aria-describedby','cw-desk-completion-evidence-count');filter.value='completion-no-evidence';filter.dispatch('change');assert.equal(anchor.href,'');assert.equal(anchor.textContent,'');assert.ok(btn('No completed tasks are missing an evidence link.'));
 nodes.end.dispatch('click');assert.equal(desk.children.length,0);
});

for(const ending of ['elapsed-before-timer','pagehide','expiry'])test('completion evidence draft and guard scrub on '+ending,async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});const {desk,doc,nodes,signIn}=fixture(async()=>({kind:'accepted',expiresInSeconds:45}));await signIn();
 const field=n=>find(desk,'name',n),btn=n=>find(desk,'textContent',n);btn('Work inbox').dispatch('click');
 for(let k=1;k<=2;k++){field('title').value='Completed '+k;field('owner').value='Owner';field('doneWhen').value='Done proof';if(k===1)field('evidence').value='https://example.invalid/old';field('title').parent.parent.dispatch('submit');const card=btn('Completed '+k).parent;find(card,'textContent','Mark done').dispatch('click');}
 const anchor=btn('Open unverified evidence at example.invalid'),panel=btn('Add missing completion evidence link').parent;panel.open=true;const proof=field('completion-evidence');proof.value='https://example.invalid/new';const stale=proof.parent.parent.events.submit;
 if(ending==='elapsed-before-timer'){t.mock.timers.setTime(645000);stale({preventDefault(){}});assert.equal(anchor.href,'');assert.equal(proof.value,'');nodes.end.dispatch('click');}
 else if(ending==='pagehide')doc.defaultView.dispatch('pagehide');else t.mock.timers.tick(45000);
 assert.equal(proof.value,'');assert.equal(anchor.href,'');assert.equal(anchor.textContent,'');stale({preventDefault(){}});assert.equal(desk.children.length,0);
});


test('completed evidence link refuses click/auxclick/context after elapsed deadline before timer and retired handlers cannot follow',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});const {desk,nodes,signIn}=fixture(async()=>({kind:'accepted',expiresInSeconds:45}));await signIn();
 const field=n=>find(desk,'name',n),btn=n=>find(desk,'textContent',n);btn('Work inbox').dispatch('click');
 field('title').value='Completed';field('owner').value='Owner';field('doneWhen').value='Proof';field('evidence').value='https://example.invalid/proof';field('title').parent.parent.dispatch('submit');btn('Mark done').dispatch('click');
 const link=btn('Open unverified evidence at example.invalid');let prevented=0;
 const callbacks=['click','auxclick','contextmenu'].map(event=>link.events[event]);
 callbacks[0]({preventDefault(){prevented++;}});assert.equal(prevented,0);
 t.mock.timers.setTime(645000);for(const cb of callbacks)cb({preventDefault(){prevented++;}});
 assert.equal(prevented,3);assert.equal(link.href,'');assert.equal(link.textContent,'');assert.equal(link.hidden,true);
 nodes.end.dispatch('click');callbacks[0]({preventDefault(){prevented++;}});assert.equal(prevented,4);assert.equal(link.href,'');
});

test('sidebar shows one selected pane and retains the configured agent node',()=>{
 const root=new Node('section'),doc=new Node('document');doc.createElement=t=>new Node(t);
 doc.defaultView=new Node('window');doc.defaultView.performance={now:()=>Date.now()};
 let narrow=true,listener,ended=0,restored=0,allowed=true;
 const media={get matches(){return narrow;},addEventListener(k,fn){listener=fn;},removeEventListener(k,fn){if(listener===fn)listener=undefined;}};
 doc.defaultView.matchMedia=()=>media;
 const supplied=new Node('section');supplied.nodeType=1;supplied.hidden=true;
 const parking=new Node('div');
 const close=mountPrivateDesk(root,doc,{canUseSession:()=>allowed,onEndSession:()=>ended++,
  agentPanels:[{id:'codex-manager',label:'Codex Manager',content:supplied,restore:node=>{assert.equal(node,supplied);parking.append(node);restored++;}}]});
 const btn=text=>walk(root).find(n=>n.tag==='button'&&n.textContent===text),pane=id=>find(root,'id','cw-desk-pane-'+id);
 const menu=find(root,'className','cw-desk-menu'),agentMenu=find(root,'className','cw-desk-agent-menu');
 assert.equal(menu.open,false);assert.equal(agentMenu.open,true);assert.equal(btn('Overview')['aria-current'],'page');assert.equal(pane('overview').hidden,false);
 assert.equal(pane('work').hidden,true);assert.equal(pane('overview').focused,true);assert.deepEqual(pane('overview').focusOptions,{preventScroll:true});
 menu.open=true;btn('Bring your team').dispatch('click');assert.equal(menu.open,false);assert.equal(btn('Bring your team')['aria-current'],'page');
 assert.equal(pane('work').hidden,false);assert.equal(pane('work').children[0].hidden,true);assert.equal(pane('work').children[1].hidden,true);assert.equal(pane('work').children[2].hidden,false);
 assert.equal(find(root,'name','key').parent.hidden,false);assert.equal(find(root,'name','title').focused,true);
 find(root,'name','key').value='unsaved-task-key';
 btn('Start from scratch').dispatch('click');assert.equal(btn('Start from scratch')['aria-current'],'page');assert.equal(find(root,'name','key').parent.hidden,true);
 btn('Bring your team').dispatch('click');assert.equal(find(root,'name','key').value,'unsaved-task-key');
 btn('Start from scratch').dispatch('click');
 btn('Import task list').dispatch('click');assert.equal(btn('Import task list')['aria-current'],'page');assert.equal(pane('work').children[0].hidden,true);assert.equal(pane('work').children[1].hidden,false);assert.equal(pane('work').children[2].hidden,true);
 assert.equal(find(root,'name','task-import-input').focused,undefined);assert.equal(find(root,'className','cw-desk-import-area').children[0].focused,true);
 btn('Work inbox').dispatch('click');assert.equal(btn('Work inbox')['aria-current'],'page');assert.equal(pane('work').children[0].hidden,false);assert.equal(pane('work').children[1].hidden,true);assert.equal(pane('work').children[2].hidden,false);
 btn('Codex Manager').dispatch('click');assert.equal(btn('Codex Manager')['aria-current'],'page');assert.equal(pane('agent-codex-manager').hidden,false);
 assert.equal(pane('agent-codex-manager').children[0],supplied);assert.equal(supplied.hidden,true);assert.equal(pane('work').hidden,true);
 assert.deepEqual(pane('agent-codex-manager').focusOptions,{preventScroll:true});assert.deepEqual(pane('agent-codex-manager').scrollOptions,{block:'start',inline:'nearest'});
 assert.equal(btn('Claude'),undefined);
 btn('Connections').dispatch('click');assert.ok(find(root,'textContent','Codex Manager is configured for Talk to an agent; current inbox availability appears there.'));
 narrow=false;listener();assert.equal(menu.open,true);
 const stale=btn('End this session').events.click;assert.equal(ended,0);btn('End this session').dispatch('click');assert.equal(ended,1);
 allowed=false;stale({});assert.equal(ended,1);close();assert.equal(restored,1);assert.equal(listener,undefined);assert.equal(root.children.length,0);
 stale({});assert.equal(ended,1);assert.equal(parking.children[0],supplied);
});
test('no agent or end callback never creates fake destinations',()=>{
 const root=new Node('section'),doc=new Node('document');doc.createElement=t=>new Node(t);
 doc.defaultView=new Node('window');doc.defaultView.performance={now:()=>Date.now()};
 const close=mountPrivateDesk(root,doc);
 assert.ok(find(root,'textContent','No configured agents in this session.'));
 assert.equal(walk(root).find(n=>n.tag==='button'&&n.textContent==='Codex Manager'),undefined);
 assert.equal(walk(root).find(n=>n.tag==='button'&&n.textContent==='End this session'),undefined);
 close();
});
test('explicit End can scrub an elapsed session but cannot repeat',()=>{
 const root=new Node('section'),doc=new Node('document');doc.createElement=t=>new Node(t);
 doc.defaultView=new Node('window');doc.defaultView.performance={now:()=>Date.now()};
 let allowed=true,ended=0;const close=mountPrivateDesk(root,doc,{canUseSession:()=>allowed,onEndSession:()=>ended++});
 const end=walk(root).find(n=>n.tag==='button'&&n.textContent==='End this session');allowed=false;end.dispatch('click');end.dispatch('click');
 assert.equal(ended,1);close();end.dispatch('click');assert.equal(ended,1);
});
test('multiple configured agents are individually selectable and duplicate descriptors ignored',()=>{
 const root=new Node('section'),doc=new Node('document');doc.createElement=t=>new Node(t);
 doc.defaultView=new Node('window');doc.defaultView.performance={now:()=>Date.now()};
 const a=new Node('section'), b=new Node('section');a.nodeType=b.nodeType=1;
 const close=mountPrivateDesk(root,doc,{agentPanels:[{id:'one',label:'First test agent',content:a},{id:'two',label:'Second test agent',content:b},{id:'one',label:'Duplicate',content:b}]});
 const btn=text=>walk(root).find(n=>n.tag==='button'&&n.textContent===text),pane=id=>find(root,'id','cw-desk-pane-'+id);
 assert.equal(btn('Duplicate'),undefined);
 assert.equal(pane('agent-one').hidden,true);assert.equal(pane('agent-two').hidden,true);
 btn('First test agent').dispatch('click');assert.equal(pane('agent-one').children[0],a);assert.equal(pane('agent-two').hidden,true);
 btn('Second test agent').dispatch('click');assert.equal(pane('agent-two').children[0],b);assert.equal(pane('agent-one').hidden,true);
 close();
});
test('agent-chat layout keeps a real selection list when several agents are configured',()=>{
 const root=new Node('section'),doc=new Node('document');doc.createElement=t=>new Node(t);
 doc.defaultView=new Node('window');doc.defaultView.performance={now:()=>Date.now()};
 const a=new Node('section'),b=new Node('section');a.nodeType=b.nodeType=1;
 const close=mountPrivateDesk(root,doc,{agentChatLayout:true,agentPanels:[{id:'one',label:'First test agent',content:a},{id:'two',label:'Second test agent',content:b}]});
 const btn=text=>walk(root).find(n=>n.tag==='button'&&n.textContent===text),pane=id=>find(root,'id','cw-desk-pane-'+id),shell=find(root,'className','cw-desk-shell');
 const summary=find(root,'textContent','Talk to an agent');summary.dispatch('click');
 assert.equal(shell['data-agent-chat'],'false');assert.equal(pane('overview').hidden,false);
 btn('First test agent').dispatch('click');assert.equal(shell['data-agent-chat'],'true');assert.equal(pane('agent-one').hidden,false);assert.equal(pane('agent-two').hidden,true);
 btn('Second test agent').dispatch('click');assert.equal(pane('agent-one').hidden,true);assert.equal(pane('agent-two').hidden,false);
 btn('Work inbox').dispatch('click');assert.equal(shell['data-agent-chat'],'false');assert.equal(pane('work').hidden,false);
 close();
});
test('Overview shows only cached Codex Manager enum and opens the existing pane',()=>{
 const root=new Node('section'),doc=new Node('document');doc.createElement=t=>new Node(t);
 doc.defaultView=new Node('window');doc.defaultView.performance={now:()=>Date.now()};
 const supplied=new Node('section');supplied.nodeType=1;supplied.hidden=true;
 let state='checking',callback,subscribed=0,unsubscribed=0,allowed=true;
 const managerStatus=Object.freeze({get:()=>state,subscribe:fn=>{callback=fn;subscribed++;return ()=>unsubscribed++;}});
 const close=mountPrivateDesk(root,doc,{canUseSession:()=>allowed,agentPanels:[{id:'codex-manager',label:'Codex Manager',content:supplied,status:managerStatus}]});
 const btn=text=>walk(root).find(n=>n.tag==='button'&&n.textContent===text),pane=id=>find(root,'id','cw-desk-pane-'+id);
 const line=find(root,'id','cw-overview-manager-status'),answer=btn('Answer available'),ask=btn('Ask the Codex Manager');
 assert.equal(subscribed,1);assert.equal(line.textContent,'Checking inbox status…');
 assert.equal(answer.hidden,true);assert.equal(ask.hidden,false);assert.equal(pane('overview').hidden,false);
 assert.ok(find(root,'textContent','Project status comes next. GitHub work is not connected yet.'));
 const first=pane('overview').children;const local=find(root,'textContent','Workspace records').parent;
 assert.ok(first.indexOf(line.parent)<first.indexOf(local));assert.notEqual(local.open,true);
 state='empty';callback(state);assert.equal(line.textContent,'No current question.');
 ask.dispatch('click');assert.equal(pane('agent-codex-manager').hidden,false);assert.equal(pane('agent-codex-manager').children[0],supplied);
 assert.equal(supplied.hidden,true);assert.equal(pane('overview').hidden,true);
 state='waiting';callback(state);btn('Overview').dispatch('click');assert.equal(line.textContent,'Waiting for an answer.');assert.equal(answer.hidden,true);assert.equal(ask.hidden,true);
 state='answered';callback(state);assert.equal(line.textContent,'The Codex Manager has answered.');assert.equal(answer.hidden,false);assert.equal(ask.hidden,true);
 assert.equal(answer.textContent,'Answer available');answer.dispatch('click');assert.equal(pane('agent-codex-manager').hidden,false);
 btn('Overview').dispatch('click');state='unavailable';callback(state);assert.equal(line.textContent,'Inbox status unavailable.');assert.equal(answer.hidden,true);assert.equal(ask.hidden,true);
 btn('Connections').dispatch('click');assert.ok(find(root,'textContent','The Codex Manager inbox is not available for this site.'));
 btn('Overview').dispatch('click');callback({state:'answered',answer:'PRIVATE REPLY'});assert.equal(line.textContent,'Inbox status not yet known.');assert.equal(walk(root).some(n=>typeof n.textContent==='string'&&n.textContent.includes('PRIVATE REPLY')),false);
 const stale=callback;allowed=false;close();assert.equal(unsubscribed,1);
 assert.equal(line.textContent,'');stale('answered');assert.equal(line.textContent,'');assert.equal(root.children.length,0);
});
test('Overview does not offer an invented agent or mailbox state when no descriptor is supplied',()=>{
 const root=new Node('section'),doc=new Node('document');doc.createElement=t=>new Node(t);
 doc.defaultView=new Node('window');doc.defaultView.performance={now:()=>Date.now()};
 const close=mountPrivateDesk(root,doc);
 assert.equal(find(root,'id','cw-overview-manager-status').textContent,'Codex Manager is not available in this session.');
 assert.equal(walk(root).find(n=>n.tag==='button'&&n.textContent==='Ask the Codex Manager'),undefined);
 assert.equal(walk(root).find(n=>n.tag==='button'&&n.textContent==='Answer available'),undefined);
 close();
});
test('mobile menu closes on Escape, import aligns heading, and obscured focus is revealed',()=>{
 const root=new Node('section'),doc=new Node('document');doc.createElement=t=>new Node(t);
 doc.defaultView=new Node('window');doc.defaultView.performance={now:()=>Date.now()};
 const media={matches:true,addEventListener(){},removeEventListener(){}};doc.defaultView.matchMedia=()=>media;
 const close=mountPrivateDesk(root,doc);
 const btn=text=>walk(root).find(n=>n.tag==='button'&&n.textContent===text);
 const aside=find(root,'className','cw-desk-sidebar'),main=find(root,'className','cw-desk-main');
 const menu=find(root,'className','cw-desk-menu'),summary=find(root,'className','cw-desk-menu-title');
 menu.open=true;let prevented=0;menu.events.keydown({key:'Escape',preventDefault(){prevented++;}});
 assert.equal(prevented,1);assert.equal(menu.open,false);assert.deepEqual(summary.focusOptions,{preventScroll:true});
 btn('Import task list').dispatch('click');
 const area=find(root,'className','cw-desk-import-area');assert.deepEqual(area.scrollOptions,{block:'start',inline:'nearest'});
 const field=find(root,'name','task-import-input');
 const importHeading=area.children[0];assert.equal(importHeading.textContent,'Import task list');assert.equal(importHeading.tabIndex,-1);
 assert.deepEqual(importHeading.focusOptions,{preventScroll:true});assert.equal(field.focused,undefined);assert.equal(find(area,'className','cw-task-import').open,true);
 menu.open=true;aside.getBoundingClientRect=()=>({bottom:menu.open?620:72});field.getBoundingClientRect=()=>({top:40,bottom:80});
 main.events.focusin({target:field});assert.equal(menu.open,false);assert.deepEqual(field.scrollOptions,{block:'start',inline:'nearest'});
 field.scrollOptions=undefined;field.getBoundingClientRect=()=>({top:90,bottom:130});main.events.focusin({target:field});assert.equal(field.scrollOptions,undefined);
 media.matches=false;field.getBoundingClientRect=()=>({top:40,bottom:80});main.events.focusin({target:field});assert.equal(field.scrollOptions,undefined);
 close();assert.equal(menu.events.keydown,undefined);assert.equal(main.events.focusin,undefined);
});
