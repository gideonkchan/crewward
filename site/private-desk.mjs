import {closurePlanView} from './closure-plan-view.mjs';
import {mountTaskReconcile} from './task-reconcile.mjs';
import {mountRoleRoster} from './role-roster.mjs';
import {mountRecipientReadiness} from './handoff-readiness.mjs';
import {createSessionOverview} from './session-overview.mjs';
import {registerMeetingFollowUp,keepMeetingFocusVisible} from './meeting-followup.mjs';
import {makeManagerQuestion} from './manager-question.mjs';
import {prioritizeOwnerActions} from './owner-overview.mjs';
import {mountOwnerWorkload} from './owner-workload.mjs';
import {mountProjectPortfolio} from './project-portfolio.mjs';
import {mountWaitingDigest} from './waiting-digest.mjs';
import {mountDecisionQueue} from './decision-queue.mjs';
import {clearRenderedMeetingText,registerMeetingOverview} from './private-meetings.mjs';
import {mountWorkStatusNow,replaceStatusText,reportLifetimeMs,summarizeWorkStatus,workStateLabel} from './work-status-now.mjs';
import {createWorkInbox} from './work-inbox.mjs';
import {mountTaskDependencies} from './task-dependencies.mjs';
import {createHandoffDrafts} from './handoff-drafts.mjs';
import {mountHandoffPacket} from './handoff-packet.mjs';
import {mountOutcomeReceipts} from './outcome-receipts.mjs';
import {mountPrivateMeetings} from './private-meetings.mjs';
import {mountTaskBackup} from './task-backup-view.mjs';
import {mountTaskImport} from './task-import.mjs';
import {mountTaskFinder} from './task-finder.mjs';
import {mountMeetingAgenda} from './meeting-agenda.mjs';
import {mountMeetingProgress} from './meeting-progress.mjs';
import {mountUsageOverheadView} from './usage-overhead-view.mjs';
import {mountTaskPlanExport} from './task-plan-export.mjs';

const completedWithoutEvidence=task=>task.status==='done'&&!task.evidenceUrl;
const stateNames = {open:'Open tasks',blocked:'Waiting',done:'Done'};
const failures = {'task-done':'Reopen completed work before changing it.','handoff-pending':'Resolve the handoff before changing this task.','stale-version':'This task changed. Reopen it before trying again.','invalid-task':'Check the required fields and try again.','not-found':'This task is no longer available.','recipient-mismatch':'Enter the named recipient exactly as shown.','invalid-evidence-url':'Enter an HTTPS evidence link without embedded credentials.','invalid-due-date':'Enter a valid due date.','not-completed':'Only a completed task can fill a missing completion link.','evidence-already-recorded':'A completion link is already recorded.'};
const categories = [['overview','Overview'],['work','Work inbox'],['projects','Projects'],['meetings','Agents’ Meeting'],['connections','Connections'],['usage','Usage measurement']];
// Agent content and authorization are supplied by the host.
export function mountPrivateDesk(root, doc,{canUseSession=()=>true,agentPanels=[],onEndSession,agentChatLayout=false}={}) {
  const inbox=createWorkInbox();
  const overviewSession=createSessionOverview();
  // At most one short draft per task in the bounded, signed-in inbox.
  const managerDrafts=new Map();
  const mountedManagerDrafts=[];
  const clearManagerDraftViews=()=>{for(const clear of mountedManagerDrafts.splice(0))clear();};
  const closureDrafts=new Map();
  const closureViews=[];
  const clearClosureViews=()=>{for(const view of closureViews.splice(0))view.dispose();};
  const packetViews=[];
  const clearPacketViews=()=>{for(const view of packetViews.splice(0))view.dispose();};
  const receiptViews=[];
  const clearReceiptViews=()=>{for(const view of receiptViews.splice(0))view.dispose();};
  let openReceiptTask;
  let disposed=false;
  const completionForms=[],completionAnchors=[];
  const readinessViews=[];
  const clearReadiness=()=>{for(const view of readinessViews)view.clear();};
  const disposeReadiness=()=>{for(const view of readinessViews.splice(0))view.dispose();};
  let latestRecordedMeeting;
  const node=(tag,text)=>{const el=doc.createElement(tag);if(text!==undefined)el.textContent=text;return el;};
  const button=(label,fn)=>{const b=node('button',label);b.type='button';b.addEventListener('click',fn);return b;};
  const heading=node('h2','Operations desk');
  heading.tabIndex=-1;
  const note=node('p','Pilot: changes last only until your sign-in expires, you sign out, or you close or reload this page. Use non-sensitive entries only.');
  note.className='cw-desk-note';
  const shell=node('div');shell.className='cw-desk-shell';
  const sidebar=node('aside');sidebar.className='cw-desk-sidebar';
  const menu=node('details');menu.className='cw-desk-menu';
  const narrow=doc.defaultView?.matchMedia?.('(max-width:700px)');
  menu.open=!narrow?.matches;
  const menuTitle=node('summary','Workspace menu · Overview');menuTitle.className='cw-desk-menu-title';
  const nav=node('nav');nav.setAttribute('aria-label','Workspace sections');
  menu.append(menuTitle,nav);sidebar.append(heading,menu);
  const main=node('div');main.className='cw-desk-main';
  const status=node('p');status.setAttribute('role','status');
  const overview=node('section'), work=node('section'), meetings=node('section'), connections=node('section'), usage=node('section'), projects=node('section');
  const sections={overview,work,projects,meetings,connections,usage};
  registerMeetingFollowUp(meetings,prepareMeetingFollowUp,()=>{
    meetingAgenda.dispose();meetingProgress.dispose();setTaskSource();meetingSources.clear();
  });
  const navBtns=new Map(),navLabels=new Map();
  const decisions=node('section');sections.decisions=decisions;
  const agentMenu=node('details');agentMenu.className='cw-desk-agent-menu';agentMenu.open=true;
  const agentMenuTitle=node('summary','Talk to an agent');agentMenu.append(agentMenuTitle);
  const configuredAgents=[];
  const usedIds=new Set(),usedContent=new Set();
  if(Array.isArray(agentPanels)&&agentPanels.length<=16)for(const agent of agentPanels){
    if(!agent||typeof agent.id!=='string'||! /^[a-z0-9][a-z0-9-]{0,39}$/u.test(agent.id)||usedIds.has(agent.id)||
      typeof agent.label!=='string'||!agent.label.trim()||agent.label.length>80||/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(agent.label)||
      !agent.content||agent.content.nodeType!==1||agent.content===root||agent.content.contains?.(root)||usedContent.has(agent.content))continue;
    const id='agent-'+agent.id,section=node('section');
    const parent=agent.content.parentNode,next=agent.content.nextSibling;
    usedIds.add(agent.id);usedContent.add(agent.content);
    section.append(agent.content);sections[id]=section;
    configuredAgents.push({id,label:agent.label,content:agent.content,parent,next,restore:agent.restore,status:agent.status,enter:agent.enter});
  }
  for(const [id,section] of Object.entries(sections)){
    section.id='cw-desk-pane-'+id;section.tabIndex=-1;
    section.setAttribute('aria-label',([...categories,['decisions','Decisions']].find(x=>x[0]===id)?.[1]??configuredAgents.find(x=>x.id===id)?.label??id));
  }
  const handoffDrafts=createHandoffDrafts();
  const meetingAgenda=mountMeetingAgenda(meetings,doc);
  const meetingProgress=mountMeetingProgress(doc,openLinkedTask,clearRenderedMeetingText);
  let activeView='overview';
  function show(name,active=name){
    if(disposed||!canUseSession()||!sections[name]||!navBtns.has(active))return false;
    if(activeView!==active)status.textContent='';
    activeView=active;
    if(agentChatLayout)shell.setAttribute('data-agent-chat',String(configuredAgents.some(agent=>agent.id===active)));
    const setup=active==='bring'||active==='start',importing=active==='import';
    workTools.hidden=setup||importing;importArea.hidden=!importing;addArea.hidden=importing;
    work.setAttribute('aria-label',name==='work'?navLabels.get(active):'Work inbox');
    if(name!=='work'||setup||importing){taskPlanExport.hide();clearReadiness();hideCompletionEvidence();}
    if(name!=='overview')workStatusView.hide();else refreshManagerOverview();
    if(name==='connections')refreshManagerOverview();
    for(const [id,section] of Object.entries(sections)){
      section.hidden=id!==name;
      if(id==='decisions'){if(section.hidden)decisionQueue.hide();else decisionQueue.render();}
    }
    for(const [id,b] of navBtns){
      b.setAttribute('aria-pressed',String(id===active));
      b.setAttribute('aria-current',id===active?'page':'false');
    }
    menuTitle.textContent='Workspace menu · '+navLabels.get(active);
    if(configuredAgents.some(agent=>agent.id===active))agentMenu.open=true;
    dependencyView.setVisible(name==='work'&&!setup&&!importing);
    if(name==='work'&&!setup&&!importing)refreshCompletionLinks();
    if(name==='projects')projectPortfolio.render();else projectPortfolio.hide();
    refreshActivity();
    return true;
  }
  function route(id,label,target,action,container=nav){
    const b=button(label,()=>{
      if(disposed||!canUseSession())return;
      if(narrow?.matches)menu.open=false;
      action();
    });
    b.setAttribute('aria-controls',sections[target].id);
    navBtns.set(id,b);navLabels.set(id,label);container.append(b);
  }
  function navigate(name){
    if(!show(name))return;
    if(agentChatLayout&&configuredAgents.some(agent=>agent.id===name)){
      // A chat may put the cursor in its own box; otherwise the pane is focused.
      if(configuredAgents.find(agent=>agent.id===name).enter?.()!==true)sections[name].focus({preventScroll:true});
    }else if(narrow?.matches){
      sections[name].focus({preventScroll:true});
      sections[name].scrollIntoView?.({block:'start',inline:'nearest'});
    }else sections[name].focus();
  }
  route('overview','Overview','overview',()=>navigate('overview'));
  for(const agent of configuredAgents)route(agent.id,agent.label,agent.id,()=>navigate(agent.id),agentMenu);
  // The protected standalone owner window has a direct chat destination
  // when exactly one agent is configured; multi-agent workspaces still list agents.
  const directAgent=agentChatLayout&&configuredAgents.length===1?configuredAgents[0]:null;
  function openSingleAgent(event){
    if(!directAgent||disposed||!canUseSession())return;
    event.preventDefault();if(narrow?.matches)menu.open=false;navigate(directAgent.id);
  }
  if(directAgent){agentMenuTitle.setAttribute('aria-controls',sections[directAgent.id].id);agentMenuTitle.addEventListener('click',openSingleAgent);}
  if(!configuredAgents.length)agentMenu.append(node('p','No configured agents in this session.'));
  nav.append(agentMenu);
  for(const [id,label] of [...categories.slice(1),['decisions','Decisions']])route(id,label,id,()=>navigate(id));
  const setupMenu=node('details');setupMenu.className='cw-desk-agent-menu';setupMenu.open=true;
  setupMenu.append(node('summary','Get started'));
  route('bring','Bring your team','work',()=>choose(true,'bring'),setupMenu);
  route('start','Start from scratch','work',()=>choose(false,'start'),setupMenu);
  route('import','Import task list','work',()=>{
    if(!show('work','import'))return;
    const mobile=Boolean(narrow?.matches);
    taskImport.open({focusInput:!mobile});
    if(mobile){
      importHeading.focus({preventScroll:true});
      importArea.scrollIntoView?.({block:'start',inline:'nearest'});
    }
  },setupMenu);
  nav.append(setupMenu);
  let endRequested=false;
  if(typeof onEndSession==='function'){
    const endButton=button('End this session',()=>{if(!disposed&&!endRequested){endRequested=true;onEndSession();}});
    endButton.className='cw-desk-end';nav.append(endButton);
  }
  const closeMobileMenu=event=>{
    if(event.key==='Escape'&&narrow?.matches&&menu.open){event.preventDefault();menu.open=false;menuTitle.focus({preventScroll:true});}
  };
  menu.addEventListener('keydown',closeMobileMenu);
  const revealMobileFocus=event=>{
    if(disposed||!narrow?.matches||!canUseSession())return;
    if(agentChatLayout&&configuredAgents.some(agent=>agent.id===activeView))return;
    if(menu.open)menu.open=false;
    if(!sidebar.getBoundingClientRect||!event.target?.getBoundingClientRect)return;
    const bar=sidebar.getBoundingClientRect(),field=event.target.getBoundingClientRect();
    if(bar.bottom>0&&field.top<bar.bottom+8&&field.bottom>0)
      event.target.scrollIntoView?.({block:'start',inline:'nearest'});
  };
  main.addEventListener('focusin',revealMobileFocus);
  const syncMenu=()=>{menu.open=!narrow?.matches;};
  narrow?.addEventListener?.('change',syncMenu);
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
  const addHeading=node('h3','Add a task');
  let taskSource;
  const meetingSources=new Map();
  const sourceNotice=node('p');sourceNotice.setAttribute('role','status');
  const clearSource=button('Remove meeting link',event=>{
    if(disposed||!taskSource) return;
    const restore=event?.detail===0&&doc.activeElement===clearSource&&clearSource.matches?.(':focus-visible');
    if(restore) title.input.focus();
    setTaskSource();
  });
  for(const control of [title.input,clearSource])keepMeetingFocusVisible(control,()=>disposed);
  const sourceHelp=node('p','Meeting links last only in this tab and are not included in task backups.');
  function setTaskSource(source){
    taskSource=source;
    sourceNotice.textContent=source?'Follow-up from recorded meeting #'+source.number+'. Enter the task details yourself.':'';
    clearSource.hidden=sourceHelp.hidden=!source;
    if(source) addHeading.textContent='Add a meeting follow-up task';
    else if(addHeading.textContent==='Add a meeting follow-up task') addHeading.textContent='Add a task';
  }
  setTaskSource();
  form.append(sourceNotice,sourceHelp,clearSource,...[title,owner,doneWhen,dueDate,evidence,taskKey].map(x=>x.box),add);
  const count=node('p');count.setAttribute('aria-live','polite');
  const evidenceCount=node('p');evidenceCount.setAttribute('aria-live','polite');
  evidenceCount.id='cw-desk-completion-evidence-count';
  const toolbar=node('div');
  const filterLabel=node('label','Show ');
  const filter=node('select');
  filter.setAttribute('aria-describedby',evidenceCount.id);
  for(const [id,label] of [['all','All tasks'],...Object.entries(stateNames),['handoff','Pending handoff'],['completion-no-evidence','Done: no link']]){
    const opt=node('option',label);opt.value=id;filter.append(opt);
  }
  filter.value='all';
  filterLabel.append(filter);toolbar.append(evidenceCount,filterLabel);
  const taskReconcile=mountTaskReconcile(toolbar,doc,inbox,ids=>{
    for(const id of ids)activityReports.delete(id);
    render();
  });
  const rows=node('div');rows.className='cw-desk-rows';
  const workTools=node('div'),importArea=node('section'),addArea=node('section');importArea.className='cw-desk-import-area';
  workTools.append(node('h3','Work inbox'),count,toolbar);
  const taskFinder=mountTaskFinder(workTools,doc,resetStatus=>{if(resetStatus)filter.value='all';render();});
  function clearWorkFilters(){filter.value='all';taskFinder.reset();}
  const importHeading=node('h3','Import task list');importHeading.tabIndex=-1;importArea.append(importHeading);
  const taskImport=mountTaskImport(importArea,doc,inbox,()=>{clearWorkFilters();render();});
  const dependencyView=mountTaskDependencies(workTools,doc,{readTasks:()=>inbox.list(),openTask:openDependencyTask,canUseSession});
  function openDependencyTask(id,version){
    if(disposed||work.hidden||workTools.hidden||!canUseSession()||!inbox.list().some(task=>task.id===id&&task.version===version))return false;
    clearWorkFilters();render();const target=taskHeadings.get(id);
    if(!target)return false;
    target.focus({preventScroll:true});target.style.scrollMarginBlockStart='16px';
    target.scrollIntoView?.({block:'start',inline:'nearest',behavior:'instant'});return true;
  }
  workTools.append(rows);
  const closeBackup=mountTaskBackup(workTools,doc,inbox,()=>{clearWorkFilters();render();});
  addArea.append(addHeading,form);work.append(workTools,importArea,addArea);
  const ownerRows=node('ol');
  const latestMeeting=node('div');
  const moreActions=button('Open full work inbox',()=>{
    clearWorkFilters();render();
    openSection('work');
  });
  const ownerSummary=node('p');
  const manager=configuredAgents.find(agent=>agent.id==='agent-codex-manager');
  const managerOverview=node('section');managerOverview.setAttribute('aria-labelledby','cw-overview-manager');
  const managerTitle=node('h4','Codex Manager');managerTitle.id='cw-overview-manager';
  const managerStatus=node('p');managerStatus.id='cw-overview-manager-status';managerStatus.setAttribute('role','status');
  const answerLink=button('Answer available',()=>{if(manager&&!disposed&&canUseSession()&&!overview.hidden&&!answerLink.hidden)navigate(manager.id);});
  const askLink=button('Ask the Codex Manager',()=>{if(manager&&!disposed&&canUseSession()&&!overview.hidden&&!askLink.hidden)navigate(manager.id);});
  if(manager){answerLink.setAttribute('aria-controls',sections[manager.id].id);askLink.setAttribute('aria-controls',sections[manager.id].id);}
  let managerState='unknown',unsubscribeManager;
  const managerLabels={unknown:'Inbox status not yet known.',checking:'Checking inbox status…',empty:'No current question.',waiting:'Waiting for an answer.',
    answered:'The Codex Manager has answered.',unavailable:'Inbox status unavailable.'};
  function renderManagerOverview(){
    if(disposed||!canUseSession())return;
    replaceStatusText(managerStatus,manager?managerLabels[managerState]:'Codex Manager is not available in this session.');
    if(manager)replaceStatusText(managerConnectionText,managerState==='unavailable'?'The Codex Manager inbox is not available for this site.':'Codex Manager is configured for Talk to an agent; current inbox availability appears there.');
    answerLink.hidden=!manager||managerState!=='answered';
    askLink.hidden=!manager||['unavailable','waiting','answered'].includes(managerState);
  }
  function onManagerState(value){
    if(disposed||!canUseSession())return;
    managerState=typeof value==='string'&&Object.hasOwn(managerLabels,value)?value:'unknown';
    if(!overview.hidden||!connections.hidden)renderManagerOverview();
  }
  function refreshManagerOverview(){
    if(manager&&typeof manager.status?.get==='function'){
      try{onManagerState(manager.status.get());}catch{onManagerState('unknown');}
    }
    renderManagerOverview();
  }
  function closeManagerOverview(){
    if(typeof unsubscribeManager==='function'){try{unsubscribeManager();}catch{/* Continue private-desk cleanup. */}}
    unsubscribeManager=undefined;managerState='unknown';
    answerLink.hidden=askLink.hidden=true;answerLink.disabled=askLink.disabled=true;
    replaceStatusText(managerStatus,'');replaceStatusText(answerLink,'');replaceStatusText(askLink,'');
  }
  managerOverview.append(managerTitle,managerStatus);
  if(manager)managerOverview.append(answerLink,askLink);
  overview.append(node('h3','Overview'),managerOverview,node('p','Project status comes next. GitHub work is not connected yet.'));
  const localRecords=node('details');localRecords.append(node('summary','Workspace records'),node('p','Tasks entered in this workspace are shown below. CrewWard has not checked them against GitHub or the agents.'));overview.append(localRecords);
  const workStatusView=mountWorkStatusNow(localRecords,doc,{refresh:refreshActivity,canUseSession,isVisible:()=>!overview.hidden&&localRecords.open===true});
  localRecords.addEventListener('toggle',()=>{if(!localRecords.open)workStatusView.hide();});
  localRecords.append(ownerSummary, ownerRows, moreActions, latestMeeting);
  const ownerWorkloadView=mountOwnerWorkload(localRecords,doc);
  const waitingDigestView=mountWaitingDigest(localRecords,doc);
  const projectPortfolio=mountProjectPortfolio(projects,doc,{readTasks:()=>inbox.list(),openTask:openPortfolioTask});
  function openPortfolioTask(id){
    if(disposed||!inbox.list().some(task=>task.id===id))return false;
    // Reuse full-inbox navigation so existing filters (including any task finder)
    // are reset before focusing this exact session record.
    moreActions.click();
    const target=taskHeadings.get(id);
    if(!target)return false;
    target.focus();return true;
  }
  function openSection(name, focus) {
    if(show(name)) (focus?.()??sections[name]).focus();
  }
  function openLinkedTask(id,number){
    const source=meetingSources.get(id);
    if(disposed||source?.number!==number||source.heading.isConnected===false||!inbox.list().some(task=>task.id===id))return;
    clearWorkFilters();render();openSection('work',()=>taskHeadings.get(id));
  }
  function showMeeting(meeting) {
    registerMeetingOverview(meetings,latestMeeting);
    clearRenderedMeetingText(latestMeeting);
    latestMeeting.replaceChildren(node('h4','Latest recorded meeting'));
    if (!meeting) { latestMeeting.append(node('p','No meetings recorded in this session.')); return; }
    const summary=node('p',meeting.summary);
    summary.style.whiteSpace='pre-wrap';
    summary.dir='auto';
    latestMeeting.append(node('p',meeting.title),summary,
      button('Open latest meeting',()=>openSection('meetings',()=>latestRecordedMeeting?.heading)));
  }
  showMeeting();
  let taskHeadings=new Map();
  let activityRows=[], activityTimer;
  const activityReports=new Map();
  // Browser performance.now is monotonic; if unavailable, activity remains unknown.
  function monotonicNow(){
    try{return doc.defaultView?.performance?.now();}catch{return undefined;}
  }
  function clearActivityRows(){
    for(const {line} of activityRows) replaceStatusText(line,'');
    activityRows=[];
  }
  function refreshActivity(){
    clearTimeout(activityTimer);
    if(disposed)return;
    const now=Date.now();
    // Classify the full inbox, not only the currently filtered/rendered task cards.
    const {counts,states,nextExpiry}=summarizeWorkStatus(inbox.list(),activityReports,now,monotonicNow());
    for(const [id,state] of states){
      if(state==='unknown'&&activityReports.has(id))
        activityReports.get(id).retired=true; // A later clock adjustment cannot revive a stale report.
    }
    workStatusView.render(counts);
    for(const {task,line} of activityRows)
      replaceStatusText(line,workStateLabel(states.get(task.id))+' · Owner: '+task.owner);
    if(nextExpiry!==null) activityTimer=setTimeout(refreshActivity,Math.max(1,nextExpiry-now));
  }
  function recordWorkStatus(task,value){
    if(!['ready','waiting','in-progress'].includes(value)) return;
    const r=inbox.updateStatus(task.id,task.version,value==='waiting'?'blocked':'open');
    if(r.ok){
      if(value==='in-progress'){
        const time=Date.now();
        activityReports.set(task.id,{owner:task.owner,monotonicAt:monotonicNow(),observation:{
          workId:task.id,occurrenceId:task.id,kind:'operator-report',result:'running',startedAt:time,observedAt:time,
        }});
      }else activityReports.delete(task.id);
    }
    feedback(r,'Work status saved in your notes.');
  }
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
  function managerDraft(task) {
    const details=node('details');
    const saved=managerDrafts.get(task.id);
    const current=saved?.version===task.version;
    details.open=Boolean(saved);
    details.append(node('summary','Prepare a question for Codex Manager'),
      node('p','Nothing is sent from CrewWard. Copy the prepared text into your existing Codex Manager conversation. Do not include passwords or private client details.'));
    const form=node('form');form.autocomplete='off';
    const label=node('label','Question ');
    const question=node('textarea');question.required=true;question.maxLength=600;question.autocomplete='off';question.rows=3;question.name='manager-question';
    question.value=saved?.question??'';
    label.append(question);
    const share=node('input');share.type='checkbox';share.name='include-evidence';
    share.checked=Boolean(current&&saved.includeEvidence);
    const evidenceChoice=node('label');
    evidenceChoice.append(share,node('span',' Include plain HTTPS evidence link (no query or fragment)'));
    evidenceChoice.hidden=!task.evidenceUrl;
    const go=node('button','Prepare message');go.type='submit';
    const review=node('label','Review and copy this message ');
    const message=node('textarea');message.name='manager-draft';message.readOnly=true;message.rows=6;message.autocomplete='off';
    review.append(message);review.hidden=true;
    const warning=node('p');warning.setAttribute('role','status');
    let mounted=true;
    mountedManagerDrafts.push(()=>{mounted=false;question.value=message.value='';share.checked=false;});
    if(current&&saved.prepared){message.value=saved.prepared;review.hidden=false;warning.textContent=saved.notice;}
    else if(saved&&!current) warning.textContent='Task changed. Review the question and prepare it again.';
    function remember(prepared='',notice=''){
      if(disposed||!mounted)return;
      const raw=question.value.slice(0,600);
      if(!raw&&!share.checked){managerDrafts.delete(task.id);return;}
      managerDrafts.set(task.id,{version:task.version,question:raw,includeEvidence:share.checked,prepared,notice});
    }
    function inputChanged(){
      if(!mounted)return;
      review.hidden=true;message.value='';warning.textContent='';remember();
    }
    question.addEventListener('input',inputChanged);
    share.addEventListener('change',inputChanged);
    const clear=button('Clear prepared message',()=>{
      if(!mounted)return;
      review.hidden=true;message.value='';question.value='';warning.textContent='';share.checked=false;question.focus();
      managerDrafts.delete(task.id);
    });
    const open=node('a','Open ChatGPT in a new tab');
    open.href='https://chatgpt.com/';open.target='_blank';open.rel='noopener noreferrer';open.referrerPolicy='no-referrer';
    form.addEventListener('submit',event=>{
      event.preventDefault();
      if(!mounted)return;
      const value=makeManagerQuestion({question:question.value,taskTitle:task.title,taskKey:task.key,evidenceUrl:task.evidenceUrl,includeEvidence:share.checked});
      message.value=value??'';review.hidden=!value;
      warning.textContent=!value?'Enter a question of up to 600 characters.':
        share.checked&&!value.includes('Unverified evidence link: ')?'The link was omitted; review the message before copying.':'Prepared only. Nothing was sent.';
      remember(value??'',warning.textContent);
      if(value) message.focus();
    });
    form.append(label,evidenceChoice,go,warning,review,clear);
    details.append(form,open);
    return details;
  }
  function scrubCompletionAnchor(anchor){
    anchor.href='';anchor.removeAttribute?.('href');replaceStatusText(anchor,'');anchor.hidden=true;
  }
  function registerCompletionAnchor(task,anchor){
    let retired=false;
    const guard=event=>{
      const current=!retired&&!disposed&&!work.hidden&&!workTools.hidden&&canUseSession()&&!anchor.hidden&&inbox.list().find(t=>t.id===task.id&&t.version===task.version&&t.status==='done'&&t.evidenceUrl===task.evidenceUrl);
      if(!current){event?.preventDefault?.();scrubCompletionAnchor(anchor);}
    };
    const events=['click','auxclick','contextmenu','pointerdown','focus'];
    for(const event of events)anchor.addEventListener(event,guard);
    completionAnchors.push({id:task.id,version:task.version,anchor,dispose(){retired=true;for(const event of events)anchor.removeEventListener(event,guard);scrubCompletionAnchor(anchor);}});
  }
  function refreshCompletionLinks(){
    const current=canUseSession()&&!disposed&&!work.hidden&&!workTools.hidden?new Map(inbox.list().map(t=>[t.id,t])):null;
    for(const {id,version,anchor} of completionAnchors){
      const t=current?.get(id);
      if(!t||t.version!==version||t.status!=='done'||!t.evidenceUrl){scrubCompletionAnchor(anchor);continue;}
      anchor.href=t.evidenceUrl;replaceStatusText(anchor,'Open unverified evidence at '+new URL(t.evidenceUrl).hostname);anchor.hidden=false;
    }
  }
  function hideCompletionEvidence(){
    for(const form of completionForms)form.clear();
    for(const {anchor} of completionAnchors)scrubCompletionAnchor(anchor);
  }
  function retireCompletionEvidence(){
    for(const form of completionForms.splice(0))form.dispose();
    for(const entry of completionAnchors.splice(0))entry.dispose();
  }
  function completionEvidenceForm(task){
    const details=node('details');details.append(node('summary','Add missing completion evidence link'));
    const form=node('form');form.autocomplete='off';
    const proof=field('Unverified HTTPS evidence link (up to 2048 characters; no query, fragment, credentials or secrets)','completion-evidence',{type:'url',required:true});
    const save=node('button','Record missing evidence link');save.type='submit';
    const note=node('p','Fill this link once without reopening the task. It does not verify completion or change its owner, history, or outcome receipts.');
    form.append(proof.box,save,note);details.append(form);
    let retired=false;
    const clear=()=>{proof.input.value='';details.open=false;};
    const onToggle=()=>{if(!details.open)proof.input.value='';};
    const onSubmit=event=>{
      event.preventDefault();
      if(retired||disposed||work.hidden||workTools.hidden||!canUseSession()||!details.open){clear();refreshCompletionLinks();return;}
      const r=inbox.fillCompletionEvidence(task.id,task.version,proof.input.value);
      if(r.ok){activityReports.delete(task.id);clear();}
      if(r.code==='invalid-evidence-url'){status.textContent='Use a plain HTTPS link up to 2048 characters, without query, fragment or embedded credentials.';return;}
      feedback(r,'Missing completion link added to your notes; completion remains unverified.');
    };
    form.addEventListener('submit',onSubmit);details.addEventListener('toggle',onToggle);
    completionForms.push({clear,dispose(){retired=true;clear();proof.input.disabled=save.disabled=true;form.removeEventListener('submit',onSubmit);details.removeEventListener('toggle',onToggle);}});
    return details;
  }
  function render(){
    taskImport.invalidate();taskReconcile.invalidate();
    const now=new Date();
    const today=[now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
    const overdue=task=>task.status!=='done'&&task.dueDate&&task.dueDate<today;
    const list=inbox.list().sort((a,b)=>Number(Boolean(overdue(b)))-Number(Boolean(overdue(a)))||
      (a.dueDate||'9999-99-99').localeCompare(b.dueDate||'9999-99-99'));
    taskPlanExport.invalidate();
    meetingAgenda.render(list);
    meetingProgress.render(list,meetingSources);
    count.textContent=`${list.filter(x=>x.status!=='done').length} unfinished · ${list.filter(x=>x.handoff).length} awaiting handoff · ${list.filter(overdue).length} overdue`;
    if(!decisions.hidden)decisionQueue.render();
    const completionCount=list.filter(completedWithoutEvidence).length+' completed without an evidence link';
    if(evidenceCount.textContent!==completionCount) evidenceCount.textContent=completionCount;
    ownerSummary.textContent=count.textContent;
    dependencyView.render();
    handoffDrafts.beforeReplace(list);
    ownerRows.replaceChildren();
    const snapshot=overviewSession.replace(overviewSession.read(),{tasks:list,meeting:latestRecordedMeeting});
    const ownerActions=prioritizeOwnerActions(snapshot?.tasks??[],today);
    ownerWorkloadView.render(snapshot?.tasks??null,today);
    waitingDigestView.render(list);
    if(!projects.hidden)projectPortfolio.render();
    for (const {task,reason} of ownerActions.slice(0,5)) {
      const li=node('li');
      li.append(node('p',reason+' · '+task.title),
        node('p','Owner: '+task.owner+(task.dueDate?' · Due: '+task.dueDate:'')),
        node('p',task.handoff?'Awaiting decision from: '+task.handoff.to:task.nextAction?'Next action: '+task.nextAction:'Done when: '+task.doneWhen),
        button('Open task: '+task.title,()=>{
          clearWorkFilters();
          render();
          openSection('work',()=>taskHeadings.get(task.id));
        }));
      ownerRows.append(li);
    }
    ownerRows.hidden=ownerActions.length===0;
    moreActions.hidden=ownerActions.length<=5;
    if (!snapshot) ownerSummary.textContent='Owner overview unavailable. Open the work inbox for current records.';
    else if (!snapshot.tasks.some(task=>task.status!=='done')) ownerSummary.textContent='No unfinished tasks in this session.';
    showMeeting(snapshot?.meeting);
    taskHeadings=new Map();clearActivityRows();
    clearClosureViews();clearManagerDraftViews();clearPacketViews();clearReceiptViews();
    disposeReadiness();retireCompletionEvidence();rows.replaceChildren();
    const shown=list.filter(x=>(filter.value==='all'||(filter.value==='handoff'?x.handoff:
      filter.value==='completion-no-evidence'?completedWithoutEvidence(x):x.status===filter.value))&&taskFinder.matches(x,today));
    taskFinder.count(shown.length,list.length);
    if(!shown.length) rows.append(node('p',taskFinder.isActive()?'No tasks match the current filters. Change or reset the filters.':filter.value==='completion-no-evidence'?'No completed tasks are missing an evidence link.':
      list.length?'No tasks match this filter.':'No tasks yet. Add one with an owner and a clear done condition.'));
    for(const task of shown){
      const card=node('article');card.className='cw-desk-card';
      const taskHeading=node('h4',task.title);taskHeading.id='cw-desk-task-heading-'+task.id;taskHeading.tabIndex=-1;taskHeadings.set(task.id,taskHeading);
      const activityLine=node('p');
      activityRows.push({task,line:activityLine});
      card.append(taskHeading,activityLine,node('p','Done when: '+task.doneWhen));
      if(task.nextAction)card.append(node('p','Next action: '+task.nextAction));
      if(task.key)card.append(node('p','Task ID: '+task.key));
      const meetingSource=meetingSources.get(task.id);
      if(meetingSource?.heading.isConnected===false) meetingSources.delete(task.id);
      else if(meetingSource){
        const sourceTaskId=task.id;
        const openMeeting=button('Open source meeting #'+meetingSource.number,()=>{
          const source=meetingSources.get(sourceTaskId);
          if(!disposed&&source&&source.heading.isConnected!==false)openSection('meetings',()=>source.heading);
        });
        keepMeetingFocusVisible(openMeeting,()=>disposed);
        // A following native inline status select can paint over this 7px ring.
        const sourceRow=node('div');
        sourceRow.style.paddingBlockEnd='8px';
        sourceRow.append(openMeeting);
        card.append(sourceRow);
      }
      if(task.dueDate)card.append(node('p',(overdue(task)?'Overdue: ':'Due: ')+task.dueDate));
      if(task.status!=='done'&&list.some(other=>other.id!==task.id&&other.status!=='done'&&other.key===task.key))
        card.append(node('p','Possible duplicate: another active task has this ID or title.'));
      if(task.status==='done') card.append(node('p',completedWithoutEvidence(task)?
        'Completion recorded · no evidence link':'Completion recorded · link unverified'));
      if(task.evidenceUrl){
        const host=new URL(task.evidenceUrl).hostname;
        const evidence=node('a','Open unverified evidence at '+host);evidence.href=task.evidenceUrl;
        evidence.target='_blank';evidence.rel='noopener noreferrer';evidence.referrerPolicy='no-referrer';card.append(evidence);
        if(task.status==='done')registerCompletionAnchor(task,evidence);
      }
      if(task.history.length){
        const history=node('details');history.append(node('summary','Handoff history (from your notes)'));
        for(const h of task.history)history.append(node('p',`${h.kind}: ${h.from} → ${h.to}`));
        card.append(history);
      }
      if(task.status!=='done'){
        const label=node('label','Record work status ');
        const select=node('select');select.name='work-status';
        for(const [value,caption] of [['','Choose a status'],['ready','Ready'],['waiting','Waiting'],['in-progress','In progress now']]){
          const option=node('option',caption);option.value=value;select.append(option);
        }
        select.value='';
        label.append(select);
        card.append(label,button('Record status',()=>recordWorkStatus(task,select.value)));
        if(!task.handoff) card.append(button('Mark done',()=>{
          const r=inbox.updateStatus(task.id,task.version,'done');
          if(r.ok)activityReports.delete(task.id);
          feedback(r,'Task marked done here. Completion is not verified.');
        }));
      }
      if(task.status==='done'){
        const reopen=button('Reopen work',()=>feedback(inbox.updateStatus(task.id,task.version,'open'),'Task reopened.'));
        if(completedWithoutEvidence(task)){reopen.setAttribute('data-reopen-no-evidence','');card.append(completionEvidenceForm(task));}
        card.append(reopen);
      }
      if(task.handoff){
        card.append(node('p',`Handoff proposed to ${task.handoff.to}. ${task.owner} remains responsible until accepted.`));
        if(task.handoff.note)card.append(node('p',task.handoff.note));
        const readiness=mountRecipientReadiness(doc,{read:()=>closeRoleRoster.recipientReadiness(task.handoff.to),
          isCurrent:()=>inbox.list().some(t=>t.id===task.id&&t.version===task.version&&t.handoff?.to===task.handoff.to),
          isVisible:()=>!disposed&&!work.hidden&&!workTools.hidden&&canUseSession()});
        readiness.button.setAttribute('aria-describedby',taskHeading.id);
        readinessViews.push(readiness);card.append(readiness.box);
        const packetView=mountHandoffPacket(task,{node,button});packetViews.push(packetView);card.append(packetView.details);
        const gate=field('Type the recipient name to record their decision','recipient',{maxLength:80});
        const decisionFeedback=node('div');
        // Include the desk's 3px outline and 4px outline offset in the reveal.
        decisionFeedback.style.scrollMarginBlock='8px';
        const decisionError=node('p');
        decisionError.id='cw-recipient-error-'+task.id;
        decisionError.setAttribute('role','status');
        gate.input.setAttribute('aria-describedby',decisionError.id);
        const decide=(accept,trigger)=>{
          const decision={by:gate.input.value};
          const r=accept?inbox.accept(task.id,task.version,decision):inbox.returnHandoff(task.id,task.version,decision);
          if(r.code==='recipient-mismatch'){
            gate.input.setAttribute('aria-invalid','true');
            decisionError.textContent=failures['recipient-mismatch'];
            if(doc.activeElement===trigger&&trigger.matches?.(':focus-visible')){
              const viewportHeight=doc.documentElement?.clientHeight;
              const groupHeight=decisionFeedback.getBoundingClientRect().height;
              // If an unusually short viewport cannot fit both, keep the focused control visible.
              const target=viewportHeight&&groupHeight+16>viewportHeight?trigger:decisionFeedback;
              target.scrollIntoView?.({block:'nearest',inline:'nearest'});
            }
            return;
          }
          gate.input.setAttribute('aria-invalid','false');
          decisionError.textContent='';
          if(r.ok&&accept) activityReports.delete(task.id);
          feedback(r,accept?'Acceptance saved in your notes.':'Return recorded; ownership unchanged.');
        };
        const acceptButton=button('Record acceptance',()=>decide(true,acceptButton));
        const returnButton=button('Record return',()=>decide(false,returnButton));
        for(const trigger of [acceptButton,returnButton]) trigger.style.scrollMarginBlock='8px';
        decisionFeedback.append(decisionError,acceptButton,returnButton);
        card.append(gate.box,decisionFeedback);
      }else if(task.status!=='done'){
        const details=node('details');details.append(node('summary','Propose handoff'));
        const next=field('Next owner','next',{maxLength:80});
        const why=field('Handoff note','why',{maxLength:300});
        const proposalStillMounted=handoffDrafts.attach(task,details,next.input,why.input);
        details.append(next.box,why.box,button('Propose handoff',()=>{
          if(!proposalStillMounted()) return;
          feedback(inbox.propose(task.id,task.version,{to:next.input.value,note:why.input.value}),'Handoff proposed; ownership unchanged.');
        }));
        card.append(details);
      }
      if(task.handoff||task.outcomeReceipts.length){
        const receipts=mountOutcomeReceipts(task,doc,{node,button,open:openReceiptTask===task.id,record(input){
          if(disposed)return {ok:false,code:'disposed'};
          const r=inbox.recordOutcome(task.id,task.version,input);
          if(r.ok){openReceiptTask=task.id;feedback(r,'Outcome receipt recorded; status, ownership and handoff are unchanged.');
            for(const view of receiptViews)if(view.details.open){view.summary.focus();break;}}
          return r;
        }});
        receiptViews.push(receipts);card.append(receipts.details);
        if(openReceiptTask===task.id)openReceiptTask=undefined;
      }
      if(task.status!=='done'&&!task.handoff){
        const editor=node('details');editor.append(node('summary','Edit task details'));
        const edit=node('form');edit.autocomplete='off';
        const completion=field('Done when','edit-done',{value:task.doneWhen,required:true,maxLength:1000});
        const nextAction=field('Next action or unblock step','edit-next',{value:task.nextAction,maxLength:300});
        const due=field('Due date','edit-due',{type:'date',value:task.dueDate});
        const proof=field('Evidence link (HTTPS, no secrets)','edit-evidence',{type:'url',value:task.evidenceUrl,maxLength:2048});
        const save=node('button','Save task details');save.type='submit';
        edit.append(completion.box,nextAction.box,due.box,proof.box,save);
        edit.addEventListener('submit',event=>{
          event.preventDefault();
          feedback(inbox.revise(task.id,task.version,{doneWhen:completion.input.value,nextAction:nextAction.input.value,
            dueDate:due.input.value,evidenceUrl:proof.input.value}),'Task details updated. Ownership unchanged.');
        });
        editor.append(edit);card.append(editor);
      }
      const plan=closurePlanView(task,closureDrafts,{node,button,field});closureViews.push(plan);
      card.append(managerDraft(task),plan.details);
      if(task.id===latestAddedId)card.append(button('Add another task',()=>title.input.focus()));
      rows.append(card);
    }
    refreshCompletionLinks();refreshActivity();
  }
  form.addEventListener('submit',e=>{
    e.preventDefault();
    const r=inbox.add({title:title.input.value,owner:owner.input.value,doneWhen:doneWhen.input.value,
      ...(dueDate.input.value?{dueDate:dueDate.input.value}:{}),...(evidence.input.value?{evidenceUrl:evidence.input.value}:{}),
      ...(!taskKey.box.hidden&&taskKey.input.value?{key:taskKey.input.value}:{})});
    if(r.ok){
      latestAddedId=r.task.id;
      if(taskSource&&taskSource.heading.isConnected!==false) meetingSources.set(r.task.id,taskSource);
      setTaskSource();
      clearWorkFilters();
      form.reset();
      if(activeView==='bring'||activeView==='start')show('work');
    }
    feedback(r,'Task added.');
  });
  function prepareMeetingFollowUp(source){
    if(disposed||source.heading.isConnected===false) return;
    if(taskSource?.number!==source.number&&[title,owner,doneWhen,dueDate,evidence,taskKey].some(({input})=>input.value))
      return 'Finish or clear the existing task draft before opening this follow-up.';
    setTaskSource(source);
    taskKey.box.hidden=true;
    if(show('work'))title.input.focus();
  }
  filter.addEventListener('change',render);
  const choose=(existing,active)=>{
    taskKey.box.hidden=!existing;
    addHeading.textContent=existing?'Record a task from your team':'Add your first task';
    if(show('work',active))title.input.focus();
  };
  const managerConnectionText=node('p',manager?'Codex Manager is configured for Talk to an agent; current inbox availability appears there.':'Codex Manager: not connected here yet.');
  connections.append(node('h3','Agent connections'),managerConnectionText,node('p','You can prepare a question from a task, then paste it into your existing Codex Manager conversation.'),node('p',configuredAgents.some(agent=>agent.id==='agent-claude-test-a')?'Claude Test A is configured for this owner session. Open it under Talk to an agent.':'Claude: not connected.'),node('p','Evidence links are unverified and may be out of date. CrewWard does not fetch those links.'));
  const decisionQueue=mountDecisionQueue(decisions,doc,{readTasks:()=>inbox.list(),openTask:openDecisionTask});
  function openDecisionTask(id){
    if(disposed||!inbox.list().some(task=>task.id===id))return false;
    // The same full-inbox action also resets any installed task finder.
    moreActions.click();
    const target=taskHeadings.get(id);
    if(!target)return false;target.focus();return true;
  }
  const closeRoleRoster=mountRoleRoster(connections,doc,{onChange:clearReadiness});
  const usageView=mountUsageOverheadView(usage,doc);
  const taskPlanExport=mountTaskPlanExport(toolbar,doc,inbox);
  const closeMeetings=mountPrivateMeetings(meetings,doc,meeting=>{
    if(disposed) return;
    latestRecordedMeeting=meeting;
    const snapshot=overviewSession.replace(overviewSession.read(),{tasks:inbox.list(),meeting});
    showMeeting(snapshot?.meeting);
    meetingProgress.render(inbox.list(),meetingSources);
  },meetingProgress.attach);
  main.append(note,status,...Object.values(sections));shell.append(sidebar,main);root.replaceChildren(shell);
  show('overview');render();overview.focus(narrow?.matches?{preventScroll:true}:undefined);
  // Only local enum notifications, no new mailbox requests.
  if(manager&&typeof manager.status?.subscribe==='function'){
    try{unsubscribeManager=manager.status.subscribe(onManagerState);}catch{onManagerState('unknown');}
  }
  doc.addEventListener?.('visibilitychange',onVisible);
  function onVisible(){if(!doc.hidden) refreshActivity();}
  return ()=>{try { try { decisionQueue.dispose(); } finally { closeMeetings?.(); } } finally {
    disposed=true;
    closeManagerOverview();
    menu.removeEventListener('keydown',closeMobileMenu);main.removeEventListener('focusin',revealMobileFocus);
    agentMenuTitle.removeEventListener('click',openSingleAgent);
    narrow?.removeEventListener?.('change',syncMenu);
    for(const agent of configuredAgents){
      if(typeof agent.restore==='function'){
        try{agent.restore(agent.content);}catch{/* Continue private-desk cleanup. */}
      }else if(agent.parent){
        try{
          if(agent.next?.parentNode===agent.parent)agent.parent.insertBefore(agent.content,agent.next);
          else agent.parent.append(agent.content);
        }catch{/* Continue private-desk cleanup. */}
      }
    }
    projectPortfolio.dispose();disposeReadiness();retireCompletionEvidence();
    // Clear both private owner tools even if one cleanup throws.
    try { try { dependencyView.dispose(); } finally { closeRoleRoster(); } } finally {
      try { waitingDigestView.dispose(); } finally { usageView.dispose(); }
    }
    managerDrafts.clear();clearManagerDraftViews();clearPacketViews();clearReceiptViews();openReceiptTask=undefined;closeBackup();taskImport.dispose();taskFinder.dispose();
    doc.removeEventListener?.('visibilitychange',onVisible);
    taskReconcile.dispose();
    clearClosureViews();closureDrafts.clear();
    clearTimeout(activityTimer);clearActivityRows();activityReports.clear();workStatusView.dispose();
    handoffDrafts.dispose();
    ownerWorkloadView.dispose();
    taskPlanExport.dispose();
    latestRecordedMeeting=undefined;overviewSession.end();inbox.dispose();root.replaceChildren();
  }};
}
