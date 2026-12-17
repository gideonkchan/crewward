import {createWorkInbox} from './work-inbox.mjs';
import {mountPrivateMeetings} from './private-meetings.mjs';

const stateNames = {open:'Open',blocked:'Blocked',done:'Done'};
const failures = {'stale-version':'This task changed. Reopen it before trying again.','invalid-task':'Check the required fields and try again.','not-found':'This task is no longer available.','recipient-mismatch':'Enter the named recipient exactly as shown.','invalid-evidence-url':'Enter an HTTPS evidence link without embedded credentials.','invalid-due-date':'Enter a valid due date.'};
const categories = [['work','Work inbox'],['meetings','Agents’ Meeting'],['connections','Connections']];
export function mountPrivateDesk(root, doc) {
  const inbox=createWorkInbox();
  const node=(tag,text)=>{const el=doc.createElement(tag);if(text!==undefined)el.textContent=text;return el;};
  const button=(label,fn)=>{const b=node('button',label);b.type='button';b.addEventListener('click',fn);return b;};
  const heading=node('h2','Operations desk');
  heading.tabIndex=-1;
  const note=node('p','Pilot: changes last only until your sign-in expires, you sign out, or you close or reload this page. Use non-sensitive entries only.');
  note.className='cw-desk-note';
  const nav=node('nav');nav.setAttribute('aria-label','Workspace sections');
  const status=node('p');status.setAttribute('role','status');
  const onboarding=node('div');
  const work=node('section'), meetings=node('section'), connections=node('section');
  const sections={work,meetings,connections};
  const navBtns=new Map();
  function show(name){
    for(const [id,section] of Object.entries(sections)){
      section.hidden=id!==name;
      navBtns.get(id).setAttribute('aria-pressed',String(id===name));
    }
  }
  for(const [id,label] of categories){
    const b=button(label,()=>show(id));navBtns.set(id,b);nav.append(b);
  }
  function field(label,name,attrs={}){
    const box=node('label',label+' ');
    const input=node('input');input.name=name;input.autocomplete='off';
    for(const [key,value] of Object.entries(attrs))input[key]=value;
    box.append(input);return {box,input};
  }
  const form=node('form');
  form.autocomplete='off';
  const title=field('Task','title',{required:true,maxLength:120});
  const owner=field('Owner','owner',{required:true,maxLength:80});
  const doneWhen=field('Done when','doneWhen',{required:true,maxLength:300});
  const dueDate=field('Due date','dueDate',{type:'date'});
  const evidence=field('Evidence link (HTTPS, no secrets)','evidence',{type:'url',maxLength:2048});
  const taskKey=field('Existing task ID','key',{maxLength:80});
  taskKey.box.hidden=true;
  const add=node('button','Add task');add.type='submit';
  form.append(...[title,owner,doneWhen,dueDate,evidence,taskKey].map(x=>x.box),add);
  const addHeading=node('h3','Add a task');
  const count=node('p');count.setAttribute('aria-live','polite');
  const toolbar=node('div');
  const filterLabel=node('label','Show ');
  const filter=node('select');
  for(const [id,label] of [['all','All tasks'],...Object.entries(stateNames),['handoff','Pending handoff']]){
    const opt=node('option',label);opt.value=id;filter.append(opt);
  }
  filter.value='all';
  filterLabel.append(filter);toolbar.append(filterLabel);
  const rows=node('div');rows.className='cw-desk-rows';
  work.append(node('h3','Work inbox'),count,toolbar,rows,addHeading,form);
  let taskHeadings=new Map();
  let latestAddedId;
  function feedback(r,success){
    status.textContent=r.ok?(r.warnings?.length?'Recorded. Check for a possible duplicate in the inbox.':success):
      (failures[r.code]??'That change wasn’t recorded. Check the values or reopen the task.');
    if(r.ok){
      render();
      (taskHeadings.get(r.task.id)??filter).focus();
    }
    return r.ok;
  }
  function render(){
    const now=new Date();
    const today=[now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
    const overdue=task=>task.status!=='done'&&task.dueDate&&task.dueDate<today;
    const list=inbox.list().sort((a,b)=>Number(Boolean(overdue(b)))-Number(Boolean(overdue(a)))||
      (a.dueDate||'9999-99-99').localeCompare(b.dueDate||'9999-99-99'));
    count.textContent=`${list.filter(x=>x.status!=='done').length} active · ${list.filter(x=>x.handoff).length} awaiting handoff · ${list.filter(overdue).length} overdue`;
    taskHeadings=new Map();
    rows.replaceChildren();
    const shown=list.filter(x=>filter.value==='all'||(filter.value==='handoff'?x.handoff:x.status===filter.value));
    if(!shown.length) rows.append(node('p',list.length?'No tasks match this filter.':'No tasks yet. Add one with an owner and a clear done condition.'));
    for(const task of shown){
      const card=node('article');card.className='cw-desk-card';
      const taskHeading=node('h4',task.title);taskHeading.tabIndex=-1;taskHeadings.set(task.id,taskHeading);
      card.append(taskHeading,node('p',`${stateNames[task.status]} · Owner: ${task.owner}`),node('p','Done when: '+task.doneWhen));
      if(task.key)card.append(node('p','Task ID: '+task.key));
      if(task.dueDate)card.append(node('p',(overdue(task)?'Overdue: ':'Due: ')+task.dueDate));
      if(task.status!=='done'&&list.some(other=>other.id!==task.id&&other.status!=='done'&&other.key===task.key))
        card.append(node('p','Possible duplicate: another active task has this ID or title.'));
      if(task.evidenceUrl){
        const host=new URL(task.evidenceUrl).hostname;
        const evidence=node('a','Open unverified evidence at '+host);evidence.href=task.evidenceUrl;
        evidence.target='_blank';evidence.rel='noopener noreferrer';evidence.referrerPolicy='no-referrer';card.append(evidence);
      }
      if(task.history.length){
        const history=node('details');history.append(node('summary','Handoff history (operator-recorded)'));
        for(const h of task.history)history.append(node('p',`${h.kind}: ${h.from} → ${h.to}`));
        card.append(history);
      }
      if(task.status!=='done'){
        const toggle=task.status==='blocked'?'open':'blocked';
        card.append(button(toggle==='open'?'Reopen work':'Mark blocked',()=>feedback(inbox.updateStatus(task.id,task.version,toggle),'Status updated.')));
        if(!task.handoff) card.append(button('Mark done',()=>feedback(inbox.updateStatus(task.id,task.version,'done'),'Task marked done by the operator.')));
      }
      if(task.status==='done')card.append(button('Reopen work',()=>feedback(inbox.updateStatus(task.id,task.version,'open'),'Task reopened.')));
      if(task.handoff){
        card.append(node('p',`Handoff proposed to ${task.handoff.to}. ${task.owner} remains responsible until accepted.`));
        if(task.handoff.note)card.append(node('p',task.handoff.note));
        const gate=field('Type the recipient name to record their decision','recipient',{maxLength:80});
        card.append(gate.box,
          button('Record acceptance',()=>feedback(inbox.accept(task.id,task.version,{by:gate.input.value}),'Acceptance recorded by the operator.')),
          button('Record return',()=>feedback(inbox.returnHandoff(task.id,task.version,{by:gate.input.value}),'Return recorded; ownership unchanged.')));
      }else if(task.status!=='done'){
        const details=node('details');details.append(node('summary','Propose handoff'));
        const next=field('Next owner','next',{maxLength:80});
        const why=field('Handoff note','why',{maxLength:300});
        details.append(next.box,why.box,button('Propose handoff',()=>feedback(inbox.propose(task.id,task.version,{to:next.input.value,note:why.input.value}),'Handoff proposed; ownership unchanged.')));
        card.append(details);
      }
      if(task.id===latestAddedId)card.append(button('Add another task',()=>title.input.focus()));
      rows.append(card);
    }
  }
  form.addEventListener('submit',e=>{
    e.preventDefault();
    const r=inbox.add({title:title.input.value,owner:owner.input.value,doneWhen:doneWhen.input.value,
      ...(dueDate.input.value?{dueDate:dueDate.input.value}:{}),...(evidence.input.value?{evidenceUrl:evidence.input.value}:{}),
      ...(taskKey.input.value?{key:taskKey.input.value}:{})});
    if(r.ok){
      latestAddedId=r.task.id;
      if(filter.value!=='all'&&filter.value!=='open')filter.value='all';
      form.reset();
    }
    feedback(r,'Task added.');
  });
  filter.addEventListener('change',render);
  const choose=(existing)=>{
    taskKey.box.hidden=!existing;
    if(!existing)taskKey.input.value='';
    addHeading.textContent=existing?'Record a task from your team':'Add your first task';
    show('work');title.input.focus();
  };
  onboarding.append(node('p','Get started'),button('Bring your team',()=>choose(true)),button('Start from scratch',()=>choose(false)));
  connections.append(node('h3','Agent connections'),node('p','Codex Manager: not connected here yet.'),node('p','Claude: not connected.'),node('p','Evidence links are unverified and may be out of date. CrewWard does not contact linked services.'));
  const closeMeetings=mountPrivateMeetings(meetings,doc);
  root.replaceChildren(heading,note,onboarding,nav,status,work,meetings,connections);
  show('work');render();heading.focus();
  return ()=>{try { closeMeetings?.(); } finally { inbox.dispose();root.replaceChildren(); }};
}
