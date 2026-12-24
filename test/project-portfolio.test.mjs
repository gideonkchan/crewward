import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorkInbox} from '../site/work-inbox.mjs';
import {parseTaskImport} from '../site/task-import.mjs';
import {createProjectPortfolio,mountProjectPortfolio,maxProjects} from '../site/project-portfolio.mjs';
import {encodeTaskBackup} from '../site/task-backup.mjs';
import {mountAdminEntry} from '../site/admin-route.mjs';

const row=(i,over={})=>Object.values({key:'issue-'+i,title:'Task '+i,owner:'Owner '+i,doneWhen:'Proof '+i,dueDate:'2028-02-29',status:'open',nextAction:'Verify '+i,...over}).join('\t');
const filled=(n=5)=>{
 const inbox=createWorkInbox();
 assert.equal(inbox.importPlans(parseTaskImport(Array.from({length:n},(_,i)=>row(i+1)).join('\n')).plans,inbox.importSnapshot()).ok,true);
 return inbox;
};
const group=(r,id)=>r.groups.find(g=>g.id===id);
const assign=(s,i,id,projectId,expectedProject=null)=>{
 const task=i.list().find(t=>t.id===id);
 return s.assign(i.list(),{id,version:task.version,expectedProject,projectId});
};
test('registers safe normalized-unique labels; reserved name and cap fail closed, no tasks auto-assigned',()=>{
 const s=createProjectPortfolio(),i=filled(2);
 assert.equal(s.add('Unassigned').code,'invalid-name');assert.equal(s.add('Ｕｎａｓｓｉｇｎｅｄ').code,'invalid-name');
 for(const name of ['', ' ', 'x'.repeat(81), 'bad\nname','bad\u202e','bad\u200b','\tA', ' '.repeat(81)+'A'])assert.equal(s.add(name).code,'invalid-name',name);
 const first=s.add('  CrewWard  ');assert.deepEqual(first.project,{id:'project-1',name:'CrewWard'});
 assert.equal(s.add('ＣｒｅｗＷａｒｄ').code,'duplicate-name');
 for(let j=1;j<maxProjects;j++)assert.equal(s.add('Project '+j).ok,true);
 assert.equal(s.add('Overflow').code,'project-limit');
 const p=s.read(i.list());assert.equal(p.projects.length,maxProjects);assert.equal(p.groups.length,maxProjects+1);
 assert.equal(group(p,null).rows.length,2);assert.equal(group(p,'project-1').rows.length,0);
});
test('groups partition recorded statuses by internal task identity with handoffs separate; project tags are not task state or exports',()=>{
 const s=createProjectPortfolio(),i=filled();
 const one=s.add('MidasSpark').project.id,two=s.add('CrewWard').project.id;
 // Include distinct duplicate external title/owner/key but stable internal identity.
 const duplicate=i.add({key:'issue-1',title:'Task 1',owner:'Owner 1',doneWhen:'Other proof'}).task;
 let t=i.list()[1];i.updateStatus(t.id,t.version,'blocked');
 t=i.list()[2];i.updateStatus(t.id,t.version,'done');
 t=i.list()[3];t=i.revise(t.id,t.version,{doneWhen:t.doneWhen,dueDate:t.dueDate,nextAction:t.nextAction,evidenceUrl:'https://example.invalid/PRIVATE-EVIDENCE'}).task;
 i.updateStatus(t.id,t.version,'done');
 t=i.list()[4];t=i.propose(t.id,t.version,{to:'PRIVATE-RECIPIENT',note:'PRIVATE-HANDOFF'}).task;
 i.recordOutcome(t.id,t.version,{kind:'review',url:'https://example.invalid/PRIVATE-RECEIPT',note:'PRIVATE-NOTE'});
 const before=i.list();const backup=encodeTaskBackup(before);
 for(const id of ['task-1','task-2','task-3','task-4','task-5'])assert.equal(assign(s,i,id,one).ok,true);
 assert.equal(assign(s,i,duplicate.id,two).ok,true);
 let p=s.read(i.list());
 assert.equal(p.total,6);
 assert.deepEqual(group(p,one).counts,{open:2,waiting:1,doneNoLink:1,doneWithLink:1,pendingHandoffs:1});
 assert.deepEqual(group(p,two).counts,{open:1,waiting:0,doneNoLink:0,doneWithLink:0,pendingHandoffs:0});
 assert.equal(group(p,null).rows.length,0);assert.doesNotMatch(JSON.stringify(p),/PRIVATE|example.invalid|Other proof|Proof 1|Verify 1/);
 assert.deepEqual(i.list(),before);assert.equal(encodeTaskBackup(i.list()),backup);
 assert.equal(assign(s,i,'task-1',one,one).changed,false);
 assert.equal(assign(s,i,'task-1',two,one).changed,true);
 p=s.read(i.list());assert.equal(group(p,one).rows.length,4);assert.equal(group(p,two).rows.length,2);
 assert.equal(assign(s,i,'task-1',null,two).changed,true);p=s.read(i.list());
 assert.equal(group(p,null).rows[0].id,'task-1');assert.equal(group(p,two).rows[0].id,duplicate.id);
 assert.equal(p.groups.flatMap(g=>g.rows).length,p.total);
 assert.deepEqual(i.list(),before);
});
test('stale version/tag/project, missing or ambiguous task and disposed snapshots fail closed; current tags follow real task edits',()=>{
 const s=createProjectPortfolio(),i=filled(2),p1=s.add('A').project.id,p2=s.add('B').project.id;
 const t=i.list()[0];assert.equal(assign(s,i,t.id,p1).ok,true);
 assert.equal(s.assign(i.list(),{id:t.id,version:t.version,expectedProject:null,projectId:p2}).code,'stale-project');
 i.updateStatus(t.id,t.version,'blocked');
 assert.equal(s.assign(i.list(),{id:t.id,version:t.version,expectedProject:p1,projectId:p2}).code,'stale-task');
 assert.equal(group(s.read(i.list()),p1).counts.waiting,1);
 assert.equal(assign(s,i,t.id,'no-project',p1).code,'missing-project');
 assert.equal(s.assign(i.list(),{id:'task-999',version:1,expectedProject:null,projectId:p1}).code,'missing-task');
 assert.equal(s.read([...i.list(),i.list()[0]]).code,'invalid-task-snapshot');
 assert.equal(s.read(i.list().map(t=>({...t,status:'mystery'}))).code,'invalid-task-snapshot');
 // A disappeared ID is pruned; a later record cannot inherit its earlier tag.
 assert.equal(group(s.read(i.list().slice(1)),p1).rows.length,0);
 assert.equal(group(s.read(i.list()),null).rows.length,2);
 // Legitimate emoji joiner and labels must not make counts unavailable.
 const emoji=i.add({title:'👩‍💻 task',owner:'Developer 👨‍💻',doneWhen:'Done'}).task;
 assert.equal(s.read(i.list()).choices.some(t=>t.id===emoji.id),true);
 s.dispose();assert.equal(s.read(i.list()).code,'disposed');assert.equal(s.add('New').code,'disposed');
 assert.equal(assign(s,i,'task-2',p1).code,'disposed');
});
test('200 task records fit; repeated moves never double count or mutate the current inbox',()=>{
 const s=createProjectPortfolio(),i=filled(200),names=Array.from({length:maxProjects},(_,n)=>s.add('P'+n).project.id);
 const before=i.list();
 for(let n=0;n<before.length;n++)assert.equal(assign(s,i,before[n].id,names[n%names.length]).ok,true);
 let p=s.read(i.list());assert.equal(p.total,200);assert.equal(p.groups.flatMap(g=>g.rows).length,200);
 for(let n=0;n<before.length;n++)assert.equal(assign(s,i,before[n].id,names[(n+1)%names.length],names[n%names.length]).ok,true);
 p=s.read(i.list());assert.equal(p.total,200);
 assert.equal(new Set(p.groups.flatMap(g=>g.rows.map(r=>r.id))).size,200);
 for(const g of p.groups)assert.equal(g.rows.length,g.counts.open+g.counts.waiting+g.counts.doneNoLink+g.counts.doneWithLink);
 assert.deepEqual(i.list(),before);
});
class Node{
 constructor(tag){this.tag=tag;this.children=[];this.handlers=new Map();this.style={};this.value='';this.hidden=false;this.attrs={};this.firstChild=null;}
 set textContent(v){for(const c of this.children)c.parent=null;this.children=[];this.firstChild=v?{nodeType:3,data:String(v)}:null;}
 get textContent(){return (this.firstChild?.data??'')+this.children.map(c=>c.textContent).join('');}
 get childNodes(){return [...(this.firstChild?[this.firstChild]:[]),...this.children];}
 append(...nodes){for(const child of nodes){child.parent=this;this.children.push(child);}}
 prepend(child){child.parent=this;this.children.unshift(child);}
 replaceChildren(...nodes){for(const child of this.children)child.parent=null;this.children=[];this.firstChild=null;this.append(...nodes);}
 remove(){if(this.parent)this.parent.children=this.parent.children.filter(c=>c!==this);this.parent=null;}
 setAttribute(k,v){this.attrs[k]=v;this[k]=v;}
 addEventListener(k,f){const l=this.handlers.get(k)??[];l.push(f);this.handlers.set(k,l);}
 removeEventListener(k,f){this.handlers.set(k,(this.handlers.get(k)??[]).filter(x=>x!==f));}
 dispatch(k){const results=[...(this.handlers.get(k)??[])].map(f=>f({preventDefault(){},detail:1}));return results.length===1?results[0]:Promise.all(results);}
 click(){this.dispatch('click');}
 focus(){this.focused=true;}
 reset(){for(const n of walk(this))if(n.tag==='input'||n.tag==='textarea')n.value='';}
 set innerHTML(_){throw Error('unsafe markup');}
}
const walk=n=>[n,...n.children.flatMap(walk)];
const find=(r,k,v)=>walk(r).find(n=>n[k]===v);
const btn=(r,text)=>walk(r).find(n=>n.tag==='button'&&n.textContent===text);
const input=r=>find(r,'name','task-import-input');
const paste=(r,v)=>{input(r).value=v;input(r).dispatch('input');};
const review=r=>input(r).parent.parent.dispatch('submit');
const confirm=r=>btn(r,'Confirm task import');
function fixture(verify){
 const keys={back:'a',form:'form',code:'input',submit:'button',end:'button',status:'p'};
 const nodes=Object.fromEntries(Object.entries(keys).map(([k,v])=>[k,new Node(v)]));
 const desk=new Node('section');desk.hidden=true;const host=new Node('main');host.classList=new Set();host.classList.remove=host.classList.delete;
 host.querySelector=s=>s==='[data-private-desk]'?desk:nodes[s.match(/data-admin-(\w+)/)?.[1]];
 const doc=new Node('document');doc.defaultView=new Node('window');doc.defaultView.performance={now:()=>Date.now()};
 doc.createElement=t=>new Node(t);doc.getElementById=()=>null;doc.querySelector=()=>host;doc.querySelectorAll=()=>[{getAttribute:()=> 'https://www.midasapp.ai/api/site-data/fixture_key'}];
 mountAdminEntry(doc,new URL('https://fixture.midaslab.app/admin/'),verify);
 return {nodes,desk,doc,signIn:()=>{nodes.code.value='synthetic';return nodes.form.dispatch('submit');}};
}

const projectPanel=d=>walk(d).find(n=>n.className==='cw-project-portfolio');
const name=d=>find(d,'name','project-name');
const taskSelect=d=>find(d,'name','portfolio-task');
const projectSelect=d=>find(d,'name','portfolio-project');
const projectGroup=(d,title)=>walk(d).find(n=>n.className==='cw-project-group'&&n.children[0].textContent===title);
const apply=d=>btn(d,'Apply project tag');
const register=(d,value)=>{name(d).value=value;name(d).parent.parent.dispatch('submit');};
const tag=(d,id,project)=>{taskSelect(d).value=id;taskSelect(d).dispatch('change');projectSelect(d).value=project;projectSelect(d).dispatch('change');};
const submitTag=d=>projectSelect(d).parent.parent.dispatch('submit');
test('UI requires fresh selection and explicit apply; old options/rows/handlers are scrubbed; precise navigation and tag controls',()=>{
 const i=filled(2),root=new Node('section'),doc={createElement:t=>new Node(t)};let opened=[];
 const v=mountProjectPortfolio(root,doc,{readTasks:()=>i.list(),openTask:id=>{opened.push(id);return true;}});
 v.render();assert.equal(projectGroup(root,'Unassigned').children[1].textContent.startsWith('2 tasks'),true);
 register(root,'MidasSpark');register(root,'CrewWard');
 assert.equal(name(root).value,'');tag(root,'task-1','project-1');assert.equal(apply(root).disabled,false);
 assert.equal(projectGroup(root,'MidasSpark').children[1].textContent.startsWith('0 tasks'),true);
 submitTag(root);assert.equal(projectGroup(root,'MidasSpark').children[1].textContent.startsWith('1 task ·'),true);
 assert.equal(apply(root).disabled,true);
 const oldRow=projectGroup(root,'MidasSpark'),oldTitle=find(oldRow,'textContent','Task 1').firstChild;
 const oldOpen=btn(oldRow,'Open task #1'),stale=oldOpen.handlers.get('click')[0];
 oldOpen.dispatch('click');assert.deepEqual(opened,['task-1']);
 btn(oldRow,'Choose tag #1').dispatch('click');assert.equal(projectSelect(root).focused,true);
 tag(root,'task-1','project-2');
 const t=i.list()[0];i.updateStatus(t.id,t.version,'blocked');v.render();
 assert.equal(oldTitle.data,'');assert.equal(oldOpen.disabled,true);stale();assert.deepEqual(opened,['task-1']);
 assert.equal(apply(root).disabled,true);assert.equal(taskSelect(root).value,'');
 tag(root,'task-1','project-2');submitTag(root);
 assert.match(projectGroup(root,'CrewWard').textContent,/1 waiting/);
 tag(root,'task-1','unassigned');submitTag(root);
 assert.match(projectGroup(root,'Unassigned').children[1].textContent,/2 tasks/);
 const retainedName=find(root,'textContent','CrewWard').firstChild;
 const option=taskSelect(root).children.find(o=>o.value==='task-1').firstChild;
 const staleForm=name(root).parent.parent.handlers.get('submit')[0];name(root).value='PRIVATE-DRAFT';
 v.dispose();staleForm({preventDefault(){}});
 assert.equal(name(root).value,'');assert.equal(retainedName.data,'');assert.equal(option.data,'');
 assert.equal(taskSelect(root).value,'');assert.equal(projectSelect(root).value,'');
});
test('actual signed-in desk opens exact task across active status filter, keeps tags separate from task backup, and clears on logout',async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});
 const f=fixture(async()=>({kind:'accepted',expiresInSeconds:45}));await f.signIn();const d=f.desk;
 btn(d,'Import task list').dispatch('click');paste(d,[row(1),row(2,{status:'waiting'}),row(3)].join('\n'));review(d);confirm(d).dispatch('click');
 const cards=()=>walk(d).filter(n=>n.className==='cw-desk-card');
 const filter=walk(d).find(n=>n.tag==='select'&&n.children.some(c=>c.textContent==='All tasks'));
 filter.value='blocked';filter.dispatch('change');assert.equal(cards().length,1);
 btn(d,'Projects').dispatch('click');const panel=projectPanel(d);
 register(panel,'Private project alpha');register(panel,'Project beta');
 tag(panel,'task-1','project-1');submitTag(panel);
 assert.match(projectGroup(panel,'Private project alpha').textContent,/1 open/);
 btn(projectGroup(panel,'Private project alpha'),'Open task #1').dispatch('click');
 assert.equal(btn(d,'Work inbox')['aria-pressed'],'true');assert.equal(cards().length,3);
 assert.equal(projectGroup(panel,'Private project alpha'),undefined);
 assert.ok(cards().find(c=>c.children[0].textContent==='Task 1').children[0].focused);
 btn(cards().find(c=>c.children[0].textContent==='Task 1'),'Mark done').dispatch('click');
 btn(d,'Projects').dispatch('click');
 assert.match(projectGroup(panel,'Private project alpha').textContent,/1 done \(no evidence link\)/);
 btn(d,'Work inbox').dispatch('click');btn(d,'Prepare backup').dispatch('click');
 const backup=walk(d).find(n=>n.tag==='textarea'&&n.readOnly&&n.value.includes('crewward-task-plans/v1'));
 assert.ok(backup);assert.doesNotMatch(backup.value,/Private project alpha|Project beta|project-1/);
 btn(d,'Projects').dispatch('click');const stale=btn(projectGroup(panel,'Private project alpha'),'Open task #1');
 const retained=find(panel,'textContent','Private project alpha').firstChild;
 const retainedTask=taskSelect(panel).children.find(o=>o.value==='task-1').firstChild;
 name(panel).value='Unsubmitted private draft';
 f.nodes.end.dispatch('click');assert.equal(retained.data,'');assert.equal(retainedTask.data,'');assert.equal(name(panel).value,'');assert.equal(stale.disabled,true);
 assert.equal(d.children.length,0);
 await f.signIn();btn(d,'Projects').dispatch('click');assert.equal(projectGroup(projectPanel(d),'Private project alpha'),undefined);
 assert.match(projectGroup(projectPanel(d),'Unassigned').textContent,/0 tasks/);f.nodes.end.dispatch('click');
});

for(const ending of ['expiry','pagehide'])test('project names, rows and unsubmitted tag/name state are cleared on '+ending,async t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:600000});
 const f=fixture(async()=>({kind:'accepted',expiresInSeconds:45}));await f.signIn();const d=f.desk;
 btn(d,'Import task list').dispatch('click');paste(d,row(1));review(d);confirm(d).dispatch('click');
 btn(d,'Projects').dispatch('click');const panel=projectPanel(d);
 register(panel,'Private label');tag(panel,'task-1','project-1');submitTag(panel);
 const retained=find(panel,'textContent','Private label').firstChild;
 const stale=btn(projectGroup(panel,'Private label'),'Open task #1').handlers.get('click')[0];
 name(panel).value='Private draft';taskSelect(panel).value='task-1';taskSelect(panel).dispatch('change');
 projectSelect(panel).value='unassigned';projectSelect(panel).dispatch('change');
 if(ending==='expiry')t.mock.timers.tick(45000);else f.doc.defaultView.dispatch('pagehide');
 assert.equal(d.children.length,0);assert.equal(retained.data,'');assert.equal(name(panel).value,'');
 assert.equal(taskSelect(panel).value,'');assert.equal(projectSelect(panel).value,'');assert.equal(apply(panel).disabled,true);
 stale();assert.equal(d.children.length,0);
});
