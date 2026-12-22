import test from 'node:test';
import assert from 'node:assert/strict';
import {mountAdminEntry} from '../site/admin-route.mjs';

class Node {
 constructor(tag){this.tag=tag;this.children=[];this.events={};this.style={};this.value='';this.hidden=false;}
 append(...c){for(const child of c){child.parent=this;this.children.push(child);}}
 prepend(child){child.parent=this;this.children.unshift(child);}
 replaceChildren(...c){this.children=[];this.append(...c);}
 remove(){this.parent.children=this.parent.children.filter(n=>n!==this);}
 setAttribute(k,v){this[k]=v;}
 addEventListener(k,f){this.events[k]=f;}
 removeEventListener(k){delete this.events[k];}
 focus(){this.focused=true;}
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
 const doc=new Node('document');doc.defaultView=new Node('window');doc.createElement=t=>new Node(t);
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
 has('Waiting · operator recorded');
 record('in-progress');
 has('In progress · operator reported, not live verified');
 t.mock.timers.tick(299999);
 has('In progress · operator reported, not live verified');
 t.mock.timers.tick(1);
 has('Activity unknown · operator report no longer current');
 record('ready');
 has('Ready · work not reported in progress');
 record('in-progress');
 find(desk,'textContent','Mark done').dispatch('click');
 has('Done · operator recorded');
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
 assert.equal(button('Owner overview')['aria-pressed'],'true');
 button('Start from scratch').dispatch('click');
 field('title').value='Accept fixture';
 field('owner').value='Writer';
 field('doneWhen').value='Review signed proof';
 field('title').parent.parent.dispatch('submit');
 field('edit-next').value='Check the updated receipt';
 field('edit-due').value='2026-12-21';
 field('edit-next').parent.parent.dispatch('submit');
 button('Owner overview').dispatch('click');
 assert.ok(find(desk,'textContent','Next action: Check the updated receipt'));
 button('Open task: Accept fixture').dispatch('click');
 field('next').value='Reviewer';
 find(desk,'textContent','Propose handoff').parent.children.find(n=>n.tag==='button').dispatch('click');
 button('Owner overview').dispatch('click');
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
 button('Owner overview').dispatch('click');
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
 assert.ok(button('Waiting · operator recorded · Owner: Fixture owner'));
 assert.equal(button('Review <b>paper</b>').tag,'h4');
 await picker.dispatch('change');
 assert.ok(button('Restore needs an empty work inbox. No tasks were changed.'));
 assert.equal(restore.disabled,true);
 nodes.end.dispatch('click');
});
