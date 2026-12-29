// Presentation only. The standalone Worker must verify the owner on every
// request and reconcile every explicit Test A request receipt server-side.
const feature='claude-test-a';
const buildIdOk=value=>typeof value==='string'&&/^[a-f0-9]{64}(?![\s\S])/u.test(value);
// Vite substitutes the canonical build digest. Direct source imports and old
// pages have no compiled identity; never invent or infer one from status.
export const pageBuildId=typeof __CREWWARD_BUILD_ID__==='string'&&buildIdOk(__CREWWARD_BUILD_ID__)?__CREWWARD_BUILD_ID__:null;
const statusPath='/api/claude-test-a/status';
const launchPath='/api/claude-test-a/launch';
const receiptPattern=/^q2_(\d{13})_([A-Za-z0-9_-]{22,43})(?![\s\S])/u;
const states=new Set(['ready','pending','launched','rejected','unknown','expired']);
const terminalStates=new Set(['launched','rejected','expired']);
const privacyLifetimeMs=5*60*1000;
export const questionLimit=1000;
export function validQuestionText(text){
  return typeof text==='string'&&text.length>0&&text.length<=questionLimit&&text.trim().length>0&&
    !/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029\uD800-\uDFFF]/u.test(text);
}
function requestId(){
  if(!globalThis.crypto?.getRandomValues||typeof globalThis.btoa!=='function')return null;
  const bytes=globalThis.crypto.getRandomValues(new Uint8Array(16));
  const nonce=globalThis.btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/u,'');
  return 'q2_'+Date.now()+'_'+nonce;
}
const noStore='no-store';
// A fully escaped 8,000 UTF-16-unit answer can occupy 48,000 JSON bytes.
const maxResponse=65536;
// Check often while the owner is most likely watching, then ease off. The
// scheduled waits for one question still add up to 30 minutes at most.
const earlyPollMs=3000;
const earlyPollWindowMs=60000;
const answerPollMs=15000;
const answerPollBudgetMs=1800000;
// A launch whose reply is lost or unreadable gets a few reads only.
const launchFollowUps=5;
const spokenLimit=200;
const spokenMs=10000;
const requestTimeoutMs=15000;
const receiptOk=value=>typeof value==='string'&&receiptPattern.test(value);
const answerStates=new Set(['none','waiting','answered','expired']);
const exactKeys=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&
  Reflect.ownKeys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const observationOk=value=>exactKeys(value,['receipt','answerState'])&&answerStates.has(value.answerState)&&
  (value.receipt===null?value.answerState==='none':receiptOk(value.receipt));
const answerAckOk=(ack,observed)=>exactKeys(ack,['receipt','state'])&&observationOk(observed)&&
  receiptOk(ack.receipt)&&['waiting','answered'].includes(ack.state)&&ack.receipt===observed.receipt&&ack.state===observed.answerState;
const definiteRefusals=new Set(['launch-precondition-required','launch-observation-stale','answer-ack-required']);

const markerKey='crewward-test-a-unresolved-v3';
const receiptTime=value=>{const match=typeof value==='string'&&receiptPattern.exec(value);return match?Number(match[1]):null;};

// A same-tab reload retains only an opaque unresolved request ID and its
// embedded timestamp. Never store question text, user identity, or secrets.
// No marker is written on page open. A write or read failure blocks Send.
export function createTabMarker(storage){
  function read(){
    try{
      if(typeof storage?.getItem!=='function'||typeof storage?.setItem!=='function'||typeof storage?.removeItem!=='function')return {ok:false};
      const raw=storage.getItem(markerKey);
      if(raw===null)return {ok:true,requestId:null};
      if(typeof raw!=='string'||raw.length>180)return {ok:false};
      const parsed=JSON.parse(raw);
      if(!parsed||typeof parsed!=='object'||Array.isArray(parsed)||
        Object.keys(parsed).sort().join(',')!=='requestId,timestamp'||
        !receiptOk(parsed.requestId)||!Number.isSafeInteger(parsed.timestamp)||
        parsed.timestamp!==receiptTime(parsed.requestId))return {ok:false};
      return {ok:true,requestId:parsed.requestId};
    }catch{return {ok:false};}
  }
  function set(next,expected){
    const prior=read();if(!prior.ok||prior.requestId!==expected||!receiptOk(next)||next===expected)return false;
    try{storage.setItem(markerKey,JSON.stringify({requestId:next,timestamp:receiptTime(next)}));}
    catch{return false;}
    const observed=read();return observed.ok&&observed.requestId===next;
  }
  function clear(expected){
    const prior=read();if(!prior.ok||prior.requestId!==expected||!receiptOk(expected))return false;
    try{storage.removeItem(markerKey);}catch{return false;}
    const observed=read();return observed.ok&&observed.requestId===null;
  }
  return Object.freeze({read,set,clear});
}


const keptNote=' Your text is still in the box. Copy it if you need it: it clears within five minutes of when you began typing.';
export function claudeFreshSessionUrl(value) {
  return typeof value==='string'&&/^https:\/\/claude\.ai\/code\/(?:cse_|session_)[A-Za-z0-9]{12,80}(?![\s\S])/u.test(value)
    ? value:null;
}
export function normalizeAnswer(value){
  if(!value||typeof value!=='object'||Array.isArray(value))return null;
  const keys=Object.keys(value).sort().join(',');
  const time=number=>Number.isSafeInteger(number)&&number>0;
  if((value.state==='none'||value.state==='expired')&&keys==='state')return Object.freeze({state:value.state});
  if(value.state==='waiting'&&keys==='expiresAt,state'&&time(value.expiresAt))
    return Object.freeze({state:'waiting',expiresAt:value.expiresAt});
  if(value.state==='answered'&&keys==='answeredAt,state,text'&&time(value.answeredAt)&&
    typeof value.text==='string'&&value.text.length<=16000&&[...value.text].length<=8000)
    return Object.freeze({state:'answered',text:value.text,answeredAt:value.answeredAt});
  return null;
}
export function normalizeStatus(value) {
  if(!value||value.version!==2||value.feature!==feature||typeof value.available!=='boolean')return null;
  if(!value.available)return Object.freeze({available:false});
  if(!states.has(value.state)||(value.state==='ready'?value.receipt!==null:!receiptOk(value.receipt))||
      (value.canSubmit!==undefined&&typeof value.canSubmit!=='boolean'))return null;
  const url=value.state==='launched'?claudeFreshSessionUrl(value.sessionUrl):null;
  if(value.state==='launched'&&!url)return null;
  if(value.state!=='launched'&&value.sessionUrl!==undefined&&value.sessionUrl!==null)return null;
  const answer=value.answer===undefined?undefined:normalizeAnswer(value.answer);
  if(answer===null||answer&&answer.state!=='none'&&(value.receipt===null||value.state==='rejected'))return null;
  return Object.freeze({available:true,state:value.state,receipt:value.receipt,canSubmit:value.canSubmit!==false,...(url?{sessionUrl:url}:{}),...(answer?{answer}:{}),...(buildIdOk(value.buildId)?{buildId:value.buildId}:{})});
}

// Fixed paths and same-origin credentials only. Never use a user-provided
// endpoint, redirect, key, token or task. No automatic retries.
export function createTestAClient(origin,fetcher=globalThis.fetch) {
  let canonical;
  try{const url=new URL(origin);if(url.protocol==='https:'&&url.origin===origin)canonical=url.origin;}catch{}
  if(!canonical||typeof fetcher!=='function')return null;
  let retired=false;
  const pendingStops=new Set();
  async function exchange(path,method,body,signal){
    let response;
    try{response=await fetcher(canonical+path,{method,credentials:'same-origin',mode:'same-origin',redirect:'manual',
      cache:noStore,signal,headers:{accept:'application/json',...(method==='POST'?{'content-type':'application/json'}:{})},
      ...(body?{body:JSON.stringify(body)}:{})});}catch{return {kind:'unknown'};}
    if(signal.aborted)return {kind:'unknown'};
    // Never follow an Access redirect. A browser may expose only an opaque
    // redirect, which is not proof that a POST did not reach the server.
    if(response?.type==='opaqueredirect'||response?.redirected)return {kind:'access-redirect'};
    if(response?.status===401||response?.status===403)return {kind:'denied'};
    if(![200,400,409].includes(response?.status)||response.url!==canonical+path||
      !/^application\/json(?:\s*;|$)/i.test(response.headers?.get('content-type')??'')||
      !/(^|,)\s*no-store\s*(,|$)/i.test(response.headers?.get('cache-control')??'')||
      Number(response.headers?.get('content-length'))>maxResponse||!response.body?.getReader)return {kind:'unknown'};
    const reader=response.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
    let size=0,raw='';
    try{
      for(;;){const {done,value}=await reader.read();
        if(signal.aborted){await reader.cancel();return {kind:'unknown'};}
        if(done)break;size+=value.byteLength;
        if(size>maxResponse){await reader.cancel();return {kind:'unknown'};}
        raw+=decoder.decode(value,{stream:true});
      }
      const value=JSON.parse(raw+decoder.decode());
      // This exact authenticated, same-origin response attests the new ID
      // was never observed/claimed and the provider was not called.
      if(response.status===400){
        const definite=method==='POST'&&path===launchPath&&value&&
          ['available,error,feature,requestId,version','available,buildId,error,feature,requestId,version'].includes(Object.keys(value).sort().join(','))&&
          (value.buildId===undefined||buildIdOk(value.buildId))&&
          value.version===2&&value.feature===feature&&value.available===true&&
          value.error==='request-clock-ahead'&&receiptOk(value.requestId)&&value.requestId===body?.requestId;
        return definite?{kind:'clock-ahead',requestId:value.requestId,...(buildIdOk(value.buildId)?{buildId:value.buildId}:{})}:{kind:'unknown'};
      }
      // Preserve the prior 4 KiB limit for responses without the optional answer.
      if(size>4096&&value?.answer===undefined)return {kind:'unknown'};
      const state=normalizeStatus(value);
      // A new-claim rejection is definite only for the exact attempted ID,
      // attested by the authenticated same-origin response. A malformed or
      // mismatched response cannot release an unresolved request marker.
      if(response.status===409&&method==='POST'&&path===launchPath&&state?.available===true&&
        definiteRefusals.has(value.error)&&receiptOk(value.requestId)&&value.requestId===body?.requestId&&
        state.receipt!==value.requestId&&(value.buildId===undefined||buildIdOk(value.buildId))&&Reflect.ownKeys(value).every(key=>
          ['version','feature','available','state','receipt','sessionUrl','answer','canSubmit','error','requestId','buildId'].includes(key)))
        return {kind:'definite-refusal',requestId:value.requestId,error:value.error,state};
      return state?{kind:response.status===409?'conflict':'status',state}:{kind:'unknown'};
    }catch{return {kind:'unknown'};}finally{reader.releaseLock();}
  }
  async function request(path,method,body){
    if(retired)return {kind:'unknown'};
    const controller=new AbortController();let resolveStopped,timer;
    const stopped=new Promise(resolve=>{resolveStopped=resolve;});
    const stop=()=>{clearTimeout(timer);controller.abort();resolveStopped({kind:'unknown'});};
    pendingStops.add(stop);timer=setTimeout(stop,requestTimeoutMs);
    try{return await Promise.race([exchange(path,method,body,controller.signal),stopped]);}
    finally{clearTimeout(timer);pendingStops.delete(stop);}
  }
  function end(){if(retired)return;retired=true;for(const stop of pendingStops)stop();pendingStops.clear();}
  return Object.freeze({check:()=>request(statusPath,'GET'),
    launch:payload=>{
      const {requestId,text,acknowledgesUnknown,observed,acknowledgesAnswer}=payload??{};
      return receiptOk(requestId)&&validQuestionText(text)&&observationOk(observed)&&
        (acknowledgesUnknown===undefined||receiptOk(acknowledgesUnknown)&&acknowledgesUnknown!==requestId)&&
        (acknowledgesAnswer===undefined||answerAckOk(acknowledgesAnswer,observed))
        ?request(launchPath,'POST',{version:2,requestId,text,observed,
          ...(acknowledgesUnknown===undefined?{}:{acknowledgesUnknown}),
          ...(acknowledgesAnswer===undefined?{}:{acknowledgesAnswer})})
        :Promise.resolve({kind:'unknown'});
    },end});
}

export function mountTestAPanel(doc,client,initial,{canUseSession,onDenied,newRequestId=requestId,storage,buildId=pageBuildId}={}){
  const active=()=>{try{return typeof canUseSession==='function'&&canUseSession()===true;}catch{return false;}};
  if(!active()||initial?.available!==true||!states.has(initial.state)||
    (initial.state==='ready'?initial.receipt!==null:!receiptOk(initial.receipt))||
    typeof client?.check!=='function'||typeof client?.launch!=='function')return null;
  const node=(tag,text)=>{const el=doc.createElement(tag);if(text!==undefined)el.textContent=text;return el;};
  const content=node('section');content.className='cw-test-a cw-chat';content.setAttribute('aria-label','Claude (Test A)');content.setAttribute('data-chat-ui-version','1');
  const header=node('header');header.className='cw-chat-header';
  const titleRow=node('div');titleRow.className='cw-chat-title-row';
  const heading=node('h2','Claude');
  const detail=node('p','Test A · fresh-session pilot');detail.className='cw-chat-pilot';
  const short=node('span');short.className='cw-chat-short';short.setAttribute('aria-hidden','true');
  titleRow.append(heading,detail,short);
  const status=node('p');status.setAttribute('role','status');status.setAttribute('aria-live','polite');status.tabIndex=-1;
  const limit=node('p');limit.hidden=true;limit.textContent='Test limit reached for now. Check launch status again after older settled requests expire (within 24 hours).';
  const storageNotice=node('p','Sending is paused: this tab could not safely preserve or reconcile its unresolved request. Restore session storage and reload this tab, then check launch status. Do not resend an uncertain question.');
  storageNotice.hidden=true;storageNotice.setAttribute('role','alert');
  const conversation=node('section');conversation.className='cw-chat-conversation';conversation.setAttribute('aria-label','Current conversation');conversation.tabIndex=0;
  const empty=node('p','What would you like to ask Claude?');empty.className='cw-chat-empty';
  const previous=node('section');previous.className='cw-chat-message cw-chat-user';previous.hidden=true;previous.setAttribute('aria-label','Previous question');
  const sentHeading=node('h3','You');
  const sentText=node('p');sentText.setAttribute('data-test-a-question-text','');
  previous.append(sentHeading,sentText);
  const form=node('form');form.autocomplete='off';
  const label=node('label','Your question for a new conversation');label.htmlFor='cw-test-a-question';
  const input=node('textarea');input.id='cw-test-a-question';input.required=true;
  input.rows=2;input.autocomplete='off';input.placeholder='Ask Claude in a new conversation…';
  input.setAttribute('aria-describedby','cw-test-a-count cw-chat-mode cw-test-a-privacy cw-test-a-input-error');
  const count=node('p','0 of 1000 characters used');count.id='cw-test-a-count';
  const privacy=node('p','Use a harmless plain-text question. Do not include passwords, keys or sensitive client details. CrewWard shows the text only in this tab and clears it within five minutes or sooner on workspace close or expiry. If a launch remains unconfirmed, this tab keeps only its request reference to prevent accidental repeats after reload. Claude receives the question in a new session.');
  privacy.id='cw-test-a-privacy';
  const inputError=node('p');inputError.id='cw-test-a-input-error';inputError.setAttribute('role','alert');
  const send=node('button','Send');send.type='submit';send.setAttribute('data-chat-send','');
  const composerActions=node('div');composerActions.className='cw-chat-composer-actions';composerActions.append(count,send);
  form.append(label,input,inputError,composerActions);
  const risk=node('section');risk.hidden=true;
  const riskText=node('p','The earlier question may have arrived in Claude. Sending another could start a second session.');
  const confirm=node('button','I understand. Prepare a new question');confirm.type='button';
  risk.append(riskText,confirm);
  const refresh=node('button','Check launch status');refresh.type='button';refresh.className='cw-chat-refresh';
  const destination=node('p');destination.hidden=true;
  const headerActions=node('div');headerActions.className='cw-chat-header-actions';headerActions.append(destination);
  const info=node('details');info.className='cw-chat-info';
  const infoSummary=node('summary','About this chat');
  const retention=node('p','CrewWard displays the latest answer only. An answer is retained by the pilot for up to 24 hours; starting another conversation ends the earlier answer. Same-session follow-ups are not available in this pilot. To see the full conversation, open Claude.');
  const versionNote=node('p','If CrewWard was just updated, reload this page to get the new interface. Reload preserves this tab’s unresolved request reference, but not question text. Do not resend an uncertain question.');
  const reload=node('button','Reload workspace');reload.type='button';reload.setAttribute('data-chat-reload','');
  infoSummary.setAttribute('aria-label','About this chat');
  const upgrade=node('section');upgrade.className='cw-chat-upgrade';upgrade.hidden=true;upgrade.setAttribute('aria-label','CrewWard update');
  const upgradeNote=node('p');upgradeNote.setAttribute('role','status');
  const selectDraft=node('button','Select draft to copy');selectDraft.type='button';selectDraft.hidden=true;
  const discardDraft=node('button','Clear unsent draft');discardDraft.type='button';discardDraft.hidden=true;
  upgrade.append(upgradeNote,selectDraft,discardDraft);
  info.append(infoSummary,privacy,retention,versionNote,refresh,reload);
  header.append(titleRow,status,headerActions,info,limit,storageNotice);
  const answerPanel=node('section');answerPanel.className='cw-chat-message cw-chat-agent';answerPanel.setAttribute('aria-label','Claude answer');
  const answerHeading=node('h3','Claude');
  const answerSource=node('p','This answer belongs to the last question you sent. CrewWard does not keep the question.');
  answerSource.setAttribute('data-test-a-answer-source','');answerSource.hidden=true;
  const answerStatus=node('p');answerStatus.setAttribute('data-test-a-answer-status','');
  // The only spoken copy: said once per change, then emptied so it is not read twice.
  const answerSpoken=node('p');answerSpoken.className='cw-test-a-spoken';answerSpoken.setAttribute('data-test-a-answer-spoken','');answerSpoken.setAttribute('aria-live','polite');
  const answerText=node('p');answerText.setAttribute('data-test-a-answer-text','');answerText.hidden=true;
  answerPanel.append(answerHeading,answerSource,answerStatus,answerText,answerSpoken);
  const endAnswer=node('section');endAnswer.hidden=true;
  const endAnswerNotice=node('p');
  const confirmEndAnswer=node('button','I understand. End the previous answer');confirmEndAnswer.type='button';
  endAnswer.append(endAnswerNotice,confirmEndAnswer);
  conversation.append(empty,previous,answerPanel);
  const composer=node('footer');composer.className='cw-chat-composer';
  const mode=node('p','Each question starts a new conversation; answers are removed after 24 hours. Same-session follow-ups are not available; never include passwords or keys.');mode.id='cw-chat-mode';mode.className='cw-chat-mode';
  const blockedComposer=node('p','You can’t send a question right now.');blockedComposer.className='cw-chat-blocked';blockedComposer.hidden=true;
  const keyboardHint=node('p');keyboardHint.className='cw-chat-keyboard';
  const replaces=node('p','The new question replaces the last answer here. The full conversation stays in Claude.');replaces.className='cw-chat-replaces';replaces.hidden=true;
  composer.append(upgrade,risk,endAnswer,form,replaces,mode,keyboardHint,blockedComposer);
  content.append(header,conversation,composer);

  let disposed=false,busy=false,ticket=0,sessionLink,upgradeRequired=false,mustReload=false;
  function considerBuild(value){
    // A known difference is sticky for this page even while the service rolls
    // back or alternates builds. Missing/invalid/legacy IDs are not evidence.
    if(buildIdOk(buildId)&&buildIdOk(value)&&value!==buildId)upgradeRequired=true;
  }
  considerBuild(initial.buildId);
  const marker=createTabMarker(storage),initialMarker=marker.read();
  let storedId=initialMarker.ok?initialMarker.requestId:null,storageProblem=!initialMarker.ok;
  let verified=true,current=initial,lockId=storedId||(initial.state==='pending'||initial.state==='unknown'?initial.receipt:null);
  let confirmedPrior=null,mayConfirm=false,capReached=initial.canSubmit===false;
  const usedIds=new Set([initial.receipt,storedId].filter(Boolean));
  let sentFor=null,draftClock=null,sentClock=null,recoverDraft=false,clockDraft=false;
  let refreshAt='info',manualCheckNeeded=false,wasHidden=Boolean(doc.hidden);
  // Small-screen Return stays a newline even when a hardware keyboard or mouse
  // changes the input modality. Any coarse pointer is also conservative.
  const phoneMedia=doc.defaultView?.matchMedia?.('(max-width: 700px), (any-pointer: coarse)');
  const phoneReturn=()=>phoneMedia?.matches===true;
  let answerAck=null,pollTimer=null,pollReceipt=null,pollWaited=0,polling=false,followUps=0;
  let spokenFor=null,spokenTimer=null;
  const answerKey=()=>current?.receipt&&['waiting','answered'].includes(current.answer?.state)?current.receipt+':'+current.answer.state:null;
  // Write only real changes: rewriting equal text repeats announcements, and
  // rebuilding or hiding a control drops focus and the phone keyboard.
  const put=(el,key,value)=>{if(el[key]!==value)el[key]=value;};
  function hideAnswer(){put(answerText,'textContent','');put(answerText,'hidden',true);put(answerSource,'hidden',true);put(answerPanel,'tabIndex',-1);}
  function hush(){clearTimeout(spokenTimer);spokenTimer=null;put(answerSpoken,'textContent','');}
  // An explicit clear leaves no copy behind, the spoken one included.
  function clearAnswer(){hush();hideAnswer();}
  // A bounded transcript scrolls itself only when the owner was already at
  // its end, or explicitly sent a new question. Never move the input focus.
  function followsEnd(){
    const {scrollHeight,clientHeight,scrollTop}=conversation;
    return [scrollHeight,clientHeight,scrollTop].every(Number.isFinite)&&scrollHeight-clientHeight-scrollTop<=32;
  }
  function revealLatest(){
    if(Number.isFinite(conversation.scrollHeight)&&conversation.scrollTop!==conversation.scrollHeight)
      conversation.scrollTop=conversation.scrollHeight;
  }
  // A newly arrived answer is shown from its start, with its question above
  // when that takes little of the view.
  const answerMark=()=>current?.answer?.state==='answered'?current.receipt+':'+current.answer.answeredAt:null;
  function revealAnswer(){
    const view=conversation.clientHeight,box=el=>el.getBoundingClientRect?.();
    const outer=box(conversation),reply=box(answerPanel),asked=previous.hidden?null:box(previous);
    if(!outer||!reply||!view){revealLatest();return;}
    const at=rect=>rect.top-outer.top+conversation.scrollTop;
    const from=asked&&reply.top-asked.top<=view*.4?asked:reply;
    conversation.scrollTop=Math.max(0,at(from)-8);
  }
  function speakOnce(key,text){
    if(spokenFor===key)return;
    spokenFor=key;hush();answerSpoken.textContent=text;spokenTimer=setTimeout(hush,spokenMs);
  }
  function cancelPoll(){if(pollTimer!==null)clearTimeout(pollTimer);pollTimer=null;}
  function renderAnswer({matched=true}={}){
    const answer=current?.answer;
    const hasConversation=Boolean(current?.receipt||lockId||sentFor);
    put(empty,'hidden',hasConversation);put(answerPanel,'hidden',!hasConversation);
    if(matched&&answer?.state==='answered'){
      put(answerStatus,'textContent','Claude answered.');put(answerText,'textContent',answer.text);put(answerText,'hidden',false);
      put(answerSource,'hidden',sentFor===current.receipt);put(answerPanel,'tabIndex',0);
      const chars=[...answer.text];
      speakOnce(current.receipt+':'+answer.answeredAt,chars.length<=spokenLimit?'Claude answered: '+answer.text:
        'Claude answered. It begins: '+chars.slice(0,spokenLimit).join('')+'… The full answer is in the Claude answer region.');
      return;
    }
    hideAnswer();
    const text=!matched?'The answer to this question is not confirmed. Check launch status.':
      !answer?'Answers stay in Claude.':
      answer.state==='none'?'No answer is available in CrewWard.':
      answer.state==='expired'?'Answer delivery to CrewWard has ended. The 30-minute window may have expired or reply settings may have changed. The Claude session may still hold an answer.':
      'Waiting for Claude’s answer. It can arrive in CrewWard within 30 minutes of the question.';
    put(answerStatus,'textContent',text);speakOnce(current?.receipt+':'+text,text);
  }
  // What a background read is for: an awaited answer, or a launch from this
  // page whose reply never arrived.
  const awaiting=()=>verified&&current?.answer?.state==='waiting'&&Boolean(current.receipt)&&!confirmedPrior;
  const following=()=>followUps>0&&!verified&&Boolean(sentFor)&&sentFor===lockId;
  function requireManualCheck(message){
    manualCheckNeeded=true;put(answerStatus,'textContent',message);compactHeader();
  }
  function schedulePoll({now=false}={}){
    cancelPoll();
    if(doc.hidden){wasHidden=true;return false;}
    if(disposed||busy||polling||!(awaiting()||following()))return false;
    const receipt=current?.receipt;
    if(pollReceipt!==receipt){pollReceipt=receipt;pollWaited=0;}
    // A visibility resume is not a new budget. Even a zero-delay read
    // consumes a polling quantum, so tab toggles cannot create extra reads.
    if(awaiting()&&pollWaited>=answerPollBudgetMs){
      requireManualCheck('Automatic answer checks have ended. Check launch status for the latest answer.');
      return false;
    }
    const delay=now?0:following()||pollWaited<earlyPollWindowMs?earlyPollMs:answerPollMs;
    pollTimer=setTimeout(async()=>{
      pollTimer=null;if(doc.hidden){wasHidden=true;return;}
      if(!allowed()||busy||!(awaiting()||following()))return;
      pollWaited+=Math.max(delay,earlyPollMs);
      // Recovery has a finite five-attempt budget even if the desk pane is
      // closed. A hidden document never re-arms from this callback.
      if(following())followUps--;
      if(content.closest?.('[hidden]')){schedulePoll();return;}
      await run('poll');
    },delay);
    return true;
  }
  const nowMono=()=>{try{return doc.defaultView?.performance?.now?.()??Date.now();}catch{return Date.now();}};
  function stopClock(clock){if(clock)clearTimeout(clock.timer);}
  function makeClock(clear){
    const started=Date.now(),mono=nowMono();
    return {started,mono,timer:setTimeout(clear,privacyLifetimeMs)};
  }
  function elapsed(clock){
    if(!clock)return false;
    return Date.now()-clock.started>=privacyLifetimeMs||nowMono()-clock.mono>=privacyLifetimeMs;
  }
  function clearDraft(){
    stopClock(draftClock);draftClock=null;recoverDraft=clockDraft=false;input.value='';count.textContent='0 of 1000 characters used';inputError.textContent='';
  }
  function clearSent(){
    stopClock(sentClock);sentClock=null;sentText.textContent='';sentFor=null;previous.hidden=true;
  }
  // A refusal may have said that the unsent text is still in the box. Once it
  // is gone, by time or by the owner, that sentence must not stay.
  function dropKeptNote(replacement){
    if(status.textContent.endsWith(keptNote))status.textContent=status.textContent.slice(0,-keptNote.length)+replacement;
  }
  function expireDraft(){if(disposed)return;clearDraft();dropKeptNote(' Your unsent text was cleared for privacy.');sync();}
  function expireSent(){
    if(disposed)return;stopClock(sentClock);sentClock=null;
    if(sentFor)sentText.textContent='Question text cleared for privacy.';
  }
  function purgeElapsed(){if(elapsed(draftClock))expireDraft();if(elapsed(sentClock))expireSent();}
  const onVisibility=()=>{
    const hidden=Boolean(doc.hidden),changed=hidden!==wasHidden;wasHidden=hidden;
    if(hidden){cancelPoll();return;}
    purgeElapsed();if(changed)schedulePoll({now:true});
  };
  function retire(){
    if(disposed)return;disposed=true;ticket++;cancelPoll();clearAnswer();answerStatus.textContent='';answerAck=null;client.end?.();
    stopClock(draftClock);stopClock(sentClock);draftClock=sentClock=null;
    lockId=confirmedPrior=sentFor=storedId=null;current=null;usedIds.clear();
    input.value='';sentText.textContent='';count.textContent='';inputError.textContent='';
    send.disabled=refresh.disabled=confirm.disabled=input.disabled=true;
    form.removeEventListener('submit',submit);input.removeEventListener('input',update);input.removeEventListener('keydown',onKey);reload.removeEventListener('click',reloadWorkspace);
    selectDraft.removeEventListener('click',selectUnsentDraft);discardDraft.removeEventListener('click',clearUnsentDraft);
    refresh.removeEventListener('click',check);confirm.removeEventListener('click',acknowledge);confirmEndAnswer.removeEventListener('click',acknowledgeAnswerEnd);
    doc.removeEventListener?.('visibilitychange',onVisibility);phoneMedia?.removeEventListener?.('change',syncKeyboard);
    clearLink();status.textContent='';content.replaceChildren();content.hidden=true;
  }
  function allowed(){if(disposed)return false;if(!active()){retire();return false;}purgeElapsed();return true;}
  function focusVisible(el){
    if(content.isConnected!==false&&!content.closest?.('[hidden]'))el.focus?.({preventScroll:true});
  }
  function clearLink(){
    if(sessionLink){if(sessionLink.removeAttribute)sessionLink.removeAttribute('href');else sessionLink.href='';sessionLink.textContent='';sessionLink=undefined;}
    destination.replaceChildren();destination.hidden=true;
  }
  function showLink(url,label='Open in Claude'){
    const safe=claudeFreshSessionUrl(url);
    if(safe&&sessionLink?.href===safe&&sessionLink.textContent===label)return;
    clearLink();if(!safe)return;
    const link=node('a',label);link.setAttribute('data-test-a-session-link','');link.href=safe;link.target='_blank';link.rel='noopener noreferrer';link.referrerPolicy='no-referrer';
    sessionLink=link;destination.append(link);destination.hidden=false;
  }
  function canCompose(){
    return verified&&!capReached&&!storageProblem&&!busy&&(!lockId&&(current?.state==='ready'||terminalStates.has(current?.state))||
      lockId&&confirmedPrior===lockId&&mayConfirm);
  }
  function sync(){
    const show=Boolean(canCompose()&&!mustReload);
    // A restored, definitely-unsent draft can still be selected and copied
    // while status or a required upgrade blocks sending. No new storage.
    const showDraft=show||Boolean(input.value&&(upgradeRequired||clockDraft)&&!busy);
    const heldByClock=!upgradeRequired&&clockDraft&&!show&&!busy&&Boolean(input.value);
    put(form,'hidden',!showDraft);put(input,'disabled',!showDraft);put(input,'readOnly',!show);
    const key=answerKey(),needsEnd=mustEnd();
    put(endAnswer,'hidden',!show||!needsEnd||!input.value);put(confirmEndAnswer,'disabled',endAnswer.hidden);
    put(endAnswerNotice,'textContent',current?.answer?.state==='waiting'?'Sending a new question ends the previous question’s chance to receive an answer here.':'Sending a new question deletes the previous answer from CrewWard.');
    put(replaces,'hidden',!show||needsEnd||current?.answer?.state!=='answered');
    compactHeader();
    put(send,'disabled',!show||!validQuestionText(input.value)||needsEnd);put(count,'hidden',input.value.length<800);
    put(blockedComposer,'hidden',show);put(keyboardHint,'hidden',!show);put(reload,'disabled',busy||Boolean(input.value));
    put(upgrade,'hidden',!upgradeRequired&&!heldByClock);
    if(heldByClock){
      put(upgradeNote,'textContent','Your text was not sent. You can copy or clear it here.');
      put(selectDraft,'hidden',false);put(discardDraft,'hidden',false);put(selectDraft,'disabled',false);put(discardDraft,'disabled',false);
    }
    if(upgradeRequired){
      put(upgradeNote,'textContent',busy?'CrewWard has changed. Wait for this request before reloading.':input.value?
        'CrewWard has changed. Copy or clear your unsent draft to reload. It stays here for at most five minutes. CrewWard does not save it.':
        (mustReload?'Reload to use the current version of this page.':'CrewWard has changed. Reload this tab when convenient.')+
          (lockId?' Your earlier question may have arrived; don’t send it again.'+(storedId===lockId&&!storageProblem?' This tab still remembers it after the reload.':''):''));
      put(selectDraft,'hidden',!input.value);put(discardDraft,'hidden',!input.value);
      put(selectDraft,'disabled',busy||!input.value);put(discardDraft,'disabled',busy||!input.value);
      if(reload.parentNode!==upgrade&&reload.parent!==upgrade)upgrade.append(reload);
    }
    put(risk,'hidden',busy||mustReload||capReached||storageProblem||!lockId||!mayConfirm||confirmedPrior===lockId);
    put(confirm,'disabled',risk.hidden);put(refresh,'disabled',busy);put(limit,'hidden',!capReached);put(storageNotice,'hidden',!storageProblem);
  }
  // A settled question needs one compact row. Anything uncertain keeps its
  // full status sentence and the status button in view.
  function syncKeyboard(){
    const phone=phoneReturn(),hint=phone?'Return adds a line · use Send to start a new conversation.':'Enter sends · Shift+Enter adds a line.';
    if(input.enterKeyHint!==(phone?'enter':'send'))input.setAttribute('enterkeyhint',phone?'enter':'send');
    put(keyboardHint,'textContent',hint);
  }
  function compactHeader(){
    const settled=verified&&!lockId&&!capReached&&!storageProblem;
    const word=!settled?'':current?.state==='ready'?'Ready':current?.state!=='launched'?'':
      {waiting:'Waiting',answered:'Answered',expired:'Ended'}[current.answer?.state]??'';
    put(short,'textContent',word);put(short,'hidden',!word);put(status,'className',word?'cw-chat-quiet':'');
    const place=settled&&!manualCheckNeeded?'info':'title';
    if(place!==refreshAt){refreshAt=place;if(place==='info')info.append(refresh);else titleRow.append(refresh);}
  }
  function update(){
    if(!allowed())return;
    count.textContent=input.value.length+' of '+questionLimit+' characters used';
    inputError.textContent=input.value.length>questionLimit?'This question is too long. Shorten it to 1000 characters or fewer; nothing has been sent.':
      input.value&&!validQuestionText(input.value)?'Enter a nonblank plain-text question. Line breaks are allowed; other control characters are not.':'';
    if(input.value&&!draftClock)draftClock=makeClock(expireDraft);else if(!input.value){stopClock(draftClock);draftClock=null;}
    sync();
  }
  function revokeConfirmation(){
    if(confirmedPrior&&!recoverDraft&&!upgradeRequired)clearDraft();
    confirmedPrior=null;mayConfirm=false;
  }
  function unknown(message){
    verified=false;manualCheckNeeded=true;revokeConfirmation();clearLink();clearAnswer();cancelPoll();answerAck=null;answerStatus.textContent='Answer status could not be verified. Check launch status.';
    status.textContent=capReached?'Test limit reached for now. Check launch status after older settled requests expire.':
      message??'Launch could not be confirmed. Check launch status before preparing another question.';
    sync();
  }
  function applyKnown(next,{manual=false,fromLaunch=false}={}){
    const follow=followsEnd(),oldMark=answerMark();verified=true;manualCheckNeeded=false;const oldAnswerKey=answerKey();current=next;if(oldAnswerKey!==answerKey())answerAck=null;if(next.receipt)usedIds.add(next.receipt);
    capReached=next.canSubmit===false;
    revokeConfirmation();if(next.state!=='launched')clearLink();
    if(terminalStates.has(next.state)&&storedId===next.receipt){
      if(marker.clear(storedId))storedId=null;else storageProblem=true;
    }
    if(next.state==='ready'){lockId=null;status.textContent='Ready for a question.';}
    else if(next.state==='pending'){lockId=next.receipt;status.textContent='Claude launch is pending. Check its status; do not send again.';}
    else if(next.state==='unknown'){
      lockId=next.receipt;mayConfirm=manual&&!capReached&&!storageProblem;
      status.textContent=mayConfirm?'Launch could not be confirmed. You may prepare a new question only after acknowledging the earlier question may have arrived.':'Launch could not be confirmed. Check launch status before preparing another question.';
    }else{
      lockId=null;
      if(next.state==='launched'){status.textContent=next.answer?'Claude has started.':'Claude has started. The answer is in Claude.';showLink(next.sessionUrl);}
      else if(next.state==='rejected')status.textContent='Claude did not accept the question. You can type a new question.';
      else{status.textContent='The earlier launch receipt expired. You can type a new question.';if(!recoverDraft&&!upgradeRequired)clearDraft();clearSent();}
    }
    // Status from a different tab has no question text in this page.
    if(next.receipt&&sentFor&&next.receipt!==sentFor)clearSent();
    renderAnswer();sync();schedulePoll();
    if(follow){const mark=answerMark();if(!mark)revealLatest();else if(mark!==oldMark)revealAnswer();}
    if(fromLaunch){if(next.state==='rejected'&&canCompose())focusVisible(input);else focusVisible(status);}
  }
  function applyRead(next,{manual=true}={}){
    if(!next||next.available!==true){unknown('Test A availability could not be verified. Check launch status again.');return;}
    capReached=next.canSubmit===false;
    if(!lockId||next.receipt===lockId){applyKnown(next,{manual});return;}
    // A missing original receipt may be tombstoned only by the server's
    // atomic ACK operation. Never infer that a transport failure was unsent.
    verified=true;manualCheckNeeded=true;revokeConfirmation();const oldAnswerKey=answerKey();current=next;if(oldAnswerKey!==answerKey())answerAck=null;clearLink();
    if(next.receipt)usedIds.add(next.receipt);
    if(next.state==='ready'||terminalStates.has(next.state)){
      mayConfirm=manual&&!capReached&&!storageProblem;
      if(capReached){
        status.textContent='Test limit reached for now. The original question remains unconfirmed.';
        if(next.state==='launched')showLink(next.sessionUrl,'Open the earlier Claude session (not this question)');
      }else status.textContent='The original launch is unconfirmed. The earlier question may have arrived; explicitly acknowledge that risk to prepare a new question.';
    }else{
      status.textContent='Another launch is pending or uncertain. This page cannot confirm the earlier question. Check launch status again, or open this page in a new tab to view the reported status. Do not send another question until both attempts are reconciled.';
    }
    renderAnswer({matched:false});sync();schedulePoll();
  }
  const sameLaunch=(a,b)=>['available','state','receipt','canSubmit','sessionUrl'].every(key=>a?.[key]===b?.[key]);
  const sameAnswer=(a,b)=>['state','text','answeredAt','expiresAt'].every(key=>a?.[key]===b?.[key]);
  // A background read may only change what it found changed. A failed read found
  // nothing, so the page stays as it is and the next poll tries again.
  function applyPoll(next){
    // After a lost launch reply, only a read naming this very question may
    // change the page. Anything else leaves the owner's manual check in charge.
    if(!verified){
      if(next?.available===true&&next.receipt===lockId)applyRead(next,{manual:false});
      else schedulePoll();
      return;
    }
    if(!next){
      if(schedulePoll())put(answerStatus,'textContent','Could not check for the answer just now. Trying again shortly.');
      else requireManualCheck('Answer status could not be verified. Check launch status.');
      return;
    }
    const focused=doc.activeElement,ours=content.contains?.(focused)===true,top=ours?focused.getBoundingClientRect().top:0;
    if(sameLaunch(current,next)){
      manualCheckNeeded=false;
      const changed=!sameAnswer(current.answer,next.answer),follow=changed&&followsEnd(),oldMark=answerMark();
      if(changed){const oldKey=answerKey();current=next;if(oldKey!==answerKey())answerAck=null;}
      renderAnswer({matched:!lockId||next.receipt===lockId});sync();schedulePoll();
      if(follow){const mark=answerMark();if(!mark)revealLatest();else if(mark!==oldMark)revealAnswer();}
      // An answer above the field must not push it away from someone typing.
      const moved=ours?focused.getBoundingClientRect().top-top:0;if(moved)doc.defaultView?.scrollBy?.(0,moved);
      return;
    }
    applyRead(next,{manual:false});
    if(ours&&(!content.contains(focused)||focused.disabled||focused.closest('[hidden]')))focusVisible(status);
  }
  // Ending an awaited answer, or any answer while a launch is uncertain, takes
  // the owner's confirmation. A settled answer is simply replaced.
  function mustEnd(){
    const key=answerKey();
    return Boolean(key&&answerAck!==key&&(current.answer.state==='waiting'||lockId||current.state==='unknown'||current.state==='pending'));
  }
  function acknowledgeAnswerEnd(){
    if(!allowed()||!canCompose()||!answerKey())return;
    answerAck=answerKey();sync();focusVisible(input);
  }
  function acknowledge(){
    if(!allowed()||busy||capReached||storageProblem||!lockId||!mayConfirm||confirmedPrior)return;
    confirmedPrior=lockId;cancelPoll();ticket++;polling=false;if(!recoverDraft)clearDraft();clearSent();
    status.textContent='You acknowledged the earlier question may have arrived. Type a new question, then choose Send.';
    sync();focusVisible(input);
  }
  function clockRejected(earlier,payload){
    // The server verified only the new ID was never claimed. For an ACK
    // submission the earlier uncertainty still exists and its exact marker
    // must be restored; a failed local replace/remove stays fail closed.
    const expected=storedId;
    const restored=earlier.storedId?marker.set(earlier.storedId,expected):marker.clear(expected);
    if(restored)storedId=earlier.storedId;else storageProblem=true;
    lockId=earlier.lockId;current=earlier.current;verified=false;manualCheckNeeded=true;
    revokeConfirmation();clearDraft();clearSent();clearLink();clearAnswer();cancelPoll();answerAck=null;answerStatus.textContent='Check launch status to see the latest answer.';
    restoreDraft(earlier,payload);clockDraft=recoverDraft;
    status.textContent=(lockId?
      'This new question was not sent. Check your phone’s date and time. The earlier question may have arrived; check launch status and acknowledge that risk again after correcting the time.':
      'No question was sent. Check your phone’s date and time. Correct the time, then check launch status before you send.')+(recoverDraft?keptNote:'');
    sync();focusVisible(status);
  }
  function restoreDraft(earlier,payload){
    // Restore exactly the unsent text without extending its privacy deadline.
    const clock=earlier.draftClock;
    if(clock){
      const remaining=privacyLifetimeMs-Math.max(0,Date.now()-clock.started,nowMono()-clock.mono);
      if(remaining>0){input.value=payload.text;count.textContent=input.value.length+' of '+questionLimit+' characters used';
        recoverDraft=true;draftClock={started:clock.started,mono:clock.mono,timer:setTimeout(expireDraft,remaining)};}
    }
  }
  function definiteRefusal(earlier,payload,error){
    const expected=storedId;
    const restored=earlier.storedId?marker.set(earlier.storedId,expected):marker.clear(expected);
    if(restored)storedId=earlier.storedId;else storageProblem=true;
    lockId=earlier.lockId;current=earlier.current;verified=false;manualCheckNeeded=true;followUps=0;
    revokeConfirmation();clearDraft();clearSent();clearLink();clearAnswer();cancelPoll();answerAck=null;
    restoreDraft(earlier,payload);
    if(error==='launch-precondition-required'){upgradeRequired=true;mustReload=true;}
    const kept=recoverDraft?keptNote:'';
    const earlierRisk=lockId?' Your earlier launch is still unconfirmed.':'';
    status.textContent=error==='launch-precondition-required'?
      'This question was not sent. CrewWard needs an updated chat page. Check launch status and reload after saving or clearing any draft. Never resend an uncertain question.'+earlierRisk+kept:
      'This question was not sent: the conversation changed. Check launch status.'+earlierRisk+kept;
    answerStatus.textContent='Check launch status to see the latest answer.';
    sync();focusVisible(status);
  }
  async function run(action,payload,earlier){
    // A poll never blocks the owner; anything the owner does supersedes it.
    cancelPoll();polling=action==='poll';if(!polling){busy=true;sync();}const own=++ticket;
    let result;
    try{result=await (action==='launch'?client.launch(payload):client.check());}catch{}
    if(!allowed()||own!==ticket)return;
    busy=polling=false;
    if(result?.kind==='denied'||result?.kind==='access-redirect'){
      const uncertain=Boolean(lockId)||action==='launch';retire();onDenied?.({uncertain});return;
    }
    considerBuild(result?.state?.buildId??result?.buildId);
    if(upgradeRequired&&input.value&&draftClock)recoverDraft=true;
    if(action==='launch'&&result?.kind==='clock-ahead'&&earlier&&result.requestId===payload.requestId&&
      result.requestId===lockId&&result.requestId===storedId){clockRejected(earlier,payload);return;}
    if(action==='launch'&&result?.kind==='definite-refusal'&&earlier&&result.requestId===payload.requestId&&
      result.requestId===lockId&&result.requestId===storedId){definiteRefusal(earlier,payload,result.error);return;}
    if(upgradeRequired)sync();
    if(action==='poll'){applyPoll(result?.kind==='status'?result.state:null);return;}
    if(result?.state?.canSubmit===false)capReached=true;
    if(result?.kind!=='status'){
      if(action==='launch')followUps=launchFollowUps;
      unknown(action==='launch'?'Launch could not be confirmed. Check launch status before preparing another question.':'Launch status could not be verified. Check again before preparing a new question.');
      focusVisible(status);if(action==='launch')schedulePoll();return;
    }
    if(action==='launch'){
      if(result.state.available!==true||result.state.receipt!==lockId||result.state.state==='ready'){
        unknown();focusVisible(status);return;
      }
      applyKnown(result.state,{fromLaunch:true});
    }else applyRead(result.state,{manual:action==='check'});
  }
  function submit(event){
    event.preventDefault();
    if(!allowed()||mustReload||!canCompose()||!validQuestionText(input.value)||mustEnd())return;
    let id;
    try{id=newRequestId();}catch{}
    if(!receiptOk(id)||usedIds.has(id)||id===lockId){
      inputError.textContent='Could not prepare a unique request. No question was sent.';return;
    }
    const text=input.value,ack=confirmedPrior;
    const observed={receipt:current?.receipt??null,answerState:current?.answer?.state??'none'};
    const acknowledgesAnswer=answerKey()&&answerAck===answerKey()?{receipt:observed.receipt,state:observed.answerState}:undefined;
    const earlier={storedId,lockId,current,draftClock};
    // Persist before any network request. A same-tab reload cannot silently
    // forget an unresolved attempt, even if it never reached the server.
    if(!marker.set(id,storedId)){storageProblem=true;status.textContent='Could not preserve the request in this tab. No question was sent.';sync();focusVisible(status);return;}
    storedId=id;usedIds.add(id);lockId=id;revokeConfirmation();clearDraft();clearSent();clearLink();
    sentFor=id;sentText.textContent=text;previous.hidden=false;put(empty,'hidden',true);put(answerPanel,'hidden',false);sentClock=makeClock(expireSent);
    current={state:'pending',receipt:id};answerAck=null;clearAnswer();answerStatus.textContent='Checking whether an answer will be available here.';
    status.textContent='Starting a new Claude session…';
    const payload={requestId:id,text,observed,...(ack?{acknowledgesUnknown:ack}:{}),
      ...(acknowledgesAnswer?{acknowledgesAnswer}:{})};
    const pending=run('launch',payload,earlier);revealLatest();focusVisible(status);return pending;
  }
  function onKey(event){
    if(event.key!=='Enter'||phoneReturn()||event.shiftKey||event.altKey||event.ctrlKey||event.metaKey||event.isComposing||event.keyCode===229)return;
    // Enter has exactly the same explicit new-conversation guard as the
    // button. A blocked or invalid question is never submitted.
    if(!allowed()||send.disabled||!canCompose()||!validQuestionText(input.value))return;
    return submit(event);
  }
  function selectUnsentDraft(){
    if(!allowed()||busy||!(upgradeRequired||clockDraft)||!input.value)return;
    // Owner may choose platform Copy after selecting. Never access the
    // clipboard or transfer any draft automatically.
    focusVisible(input);input.select?.();
  }
  function clearUnsentDraft(){
    if(!allowed()||busy||!(upgradeRequired||clockDraft)||!input.value)return;
    clearDraft();dropKeptNote('');sync();focusVisible(upgradeRequired?reload:status);
  }
  function reloadWorkspace(){
    // Never silently discard a draft or start a session on refresh.
    if(!allowed()||busy||input.value)return;
    doc.defaultView?.location?.reload?.();
  }
  function check(){
    if(!allowed()||busy)return;
    revokeConfirmation();status.textContent='Checking launch status…';return run('check');
  }
  input.addEventListener('input',update);input.addEventListener('keydown',onKey);form.addEventListener('submit',submit);reload.addEventListener('click',reloadWorkspace);
  selectDraft.addEventListener('click',selectUnsentDraft);discardDraft.addEventListener('click',clearUnsentDraft);
  refresh.addEventListener('click',check);confirm.addEventListener('click',acknowledge);confirmEndAnswer.addEventListener('click',acknowledgeAnswerEnd);
  doc.addEventListener?.('visibilitychange',onVisibility);phoneMedia?.addEventListener?.('change',syncKeyboard);syncKeyboard();
  if(storedId&&initial.receipt!==storedId){
    status.textContent='An earlier question from this tab remains unconfirmed. Check launch status before preparing another question.';renderAnswer({matched:false});
    sync();
  }else applyKnown(initial);
  return Object.freeze({id:feature,label:'Claude (Test A)',content,restore:retire});
}
