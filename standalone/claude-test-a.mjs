// Presentation only. The standalone Worker must verify the owner on every
// request and reconcile every explicit Test A request receipt server-side.
const feature='claude-test-a';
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
const answerPollMs=15000;
const maxAnswerPolls=120;
const spokenLimit=200;
const spokenMs=10000;
const requestTimeoutMs=15000;
const receiptOk=value=>typeof value==='string'&&receiptPattern.test(value);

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
    typeof value.text==='string'&&value.text.length<=8000)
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
  return Object.freeze({available:true,state:value.state,receipt:value.receipt,canSubmit:value.canSubmit!==false,...(url?{sessionUrl:url}:{}),...(answer?{answer}:{})});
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
          Object.keys(value).sort().join(',')==='available,error,feature,requestId,version'&&
          value.version===2&&value.feature===feature&&value.available===true&&
          value.error==='request-clock-ahead'&&receiptOk(value.requestId)&&value.requestId===body?.requestId;
        return definite?{kind:'clock-ahead',requestId:value.requestId}:{kind:'unknown'};
      }
      // Preserve the prior 4 KiB limit for responses without the optional answer.
      if(size>4096&&value?.answer===undefined)return {kind:'unknown'};
      const state=normalizeStatus(value);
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
      const {requestId,text,acknowledgesUnknown}=payload??{};
      return receiptOk(requestId)&&validQuestionText(text)&&
        (acknowledgesUnknown===undefined||receiptOk(acknowledgesUnknown)&&acknowledgesUnknown!==requestId)
        ?request(launchPath,'POST',{version:2,requestId,text,...(acknowledgesUnknown===undefined?{}:{acknowledgesUnknown})})
        :Promise.resolve({kind:'unknown'});
    },end});
}

export function mountTestAPanel(doc,client,initial,{canUseSession,onDenied,newRequestId=requestId,storage}={}){
  const active=()=>{try{return typeof canUseSession==='function'&&canUseSession()===true;}catch{return false;}};
  if(!active()||initial?.available!==true||!states.has(initial.state)||
    (initial.state==='ready'?initial.receipt!==null:!receiptOk(initial.receipt))||
    typeof client?.check!=='function'||typeof client?.launch!=='function')return null;
  const node=(tag,text)=>{const el=doc.createElement(tag);if(text!==undefined)el.textContent=text;return el;};
  const content=node('section');content.className='cw-test-a';content.setAttribute('aria-label','Claude (Test A)');
  const heading=node('h2','Claude (Test A)');
  const detail=node('p','Each question starts a new Claude session. It does not continue an existing conversation.');
  const status=node('p');status.setAttribute('role','status');status.setAttribute('aria-live','polite');status.tabIndex=-1;
  const limit=node('p');limit.hidden=true;limit.textContent='Test limit reached for now. Check launch status again after older settled requests expire (within 24 hours).';
  const storageNotice=node('p','Sending is paused: this tab could not safely preserve or reconcile its unresolved request. Restore session storage and reload this tab, then check launch status. Do not resend an uncertain question.');
  storageNotice.hidden=true;storageNotice.setAttribute('role','alert');
  const previous=node('section');previous.hidden=true;previous.setAttribute('aria-label','Previous question');
  const sentHeading=node('h3','Your submitted question');
  const sentText=node('p');sentText.setAttribute('data-test-a-question-text','');
  previous.append(sentHeading,sentText);
  const form=node('form');form.autocomplete='off';
  const label=node('label','Your question');label.htmlFor='cw-test-a-question';
  const input=node('textarea');input.id='cw-test-a-question';input.required=true;
  input.rows=4;input.autocomplete='off';
  input.setAttribute('aria-describedby','cw-test-a-count cw-test-a-privacy cw-test-a-input-error');
  const count=node('p','0 of 1000 characters used');count.id='cw-test-a-count';
  const privacy=node('p','Use a harmless plain-text question. Do not include passwords, keys or sensitive client details. CrewWard shows the text only in this tab and clears it within five minutes or sooner on workspace close or expiry. If a launch remains unconfirmed, this tab keeps only its request reference to prevent accidental repeats after reload. Claude receives the question in a new session.');
  privacy.id='cw-test-a-privacy';
  const inputError=node('p');inputError.id='cw-test-a-input-error';inputError.setAttribute('role','alert');
  const send=node('button','Send question');send.type='submit';
  form.append(label,input,count,inputError,send);
  const risk=node('section');risk.hidden=true;
  const riskText=node('p','The earlier question may have arrived in Claude. Sending another could start a second session.');
  const confirm=node('button','I understand. Prepare a new question');confirm.type='button';
  risk.append(riskText,confirm);
  const refresh=node('button','Check launch status');refresh.type='button';
  const destination=node('p');destination.hidden=true;
  const answerPanel=node('section');answerPanel.setAttribute('aria-label','Claude answer');
  const answerHeading=node('h3','Claude answer');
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
  content.append(heading,detail,privacy,status,destination,limit,storageNotice,previous,answerPanel,endAnswer,form,risk,refresh);

  let disposed=false,busy=false,ticket=0,sessionLink;
  const marker=createTabMarker(storage),initialMarker=marker.read();
  let storedId=initialMarker.ok?initialMarker.requestId:null,storageProblem=!initialMarker.ok;
  let verified=true,current=initial,lockId=storedId||(initial.state==='pending'||initial.state==='unknown'?initial.receipt:null);
  let confirmedPrior=null,mayConfirm=false,capReached=initial.canSubmit===false;
  const usedIds=new Set([initial.receipt,storedId].filter(Boolean));
  let sentFor=null,draftClock=null,sentClock=null;
  let answerAck=null,pollTimer=null,pollReceipt=null,polls=0,polling=false;
  let spokenFor=null,spokenTimer=null;
  const answerKey=()=>current?.receipt&&['waiting','answered'].includes(current.answer?.state)?current.receipt+':'+current.answer.state:null;
  // Write only real changes: rewriting equal text repeats announcements, and
  // rebuilding or hiding a control drops focus and the phone keyboard.
  const put=(el,key,value)=>{if(el[key]!==value)el[key]=value;};
  function hideAnswer(){put(answerText,'textContent','');put(answerText,'hidden',true);put(answerSource,'hidden',true);put(answerPanel,'tabIndex',-1);}
  function hush(){clearTimeout(spokenTimer);spokenTimer=null;put(answerSpoken,'textContent','');}
  // An explicit clear leaves no copy behind, the spoken one included.
  function clearAnswer(){hush();hideAnswer();}
  function speakOnce(key,text){
    if(spokenFor===key)return;
    spokenFor=key;hush();answerSpoken.textContent=text;spokenTimer=setTimeout(hush,spokenMs);
  }
  function cancelPoll(){if(pollTimer!==null)clearTimeout(pollTimer);pollTimer=null;}
  function renderAnswer({matched=true}={}){
    const answer=current?.answer;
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
  function schedulePoll(){
    cancelPoll();
    if(disposed||!verified||busy||polling||current?.answer?.state!=='waiting'||!current.receipt||confirmedPrior)return;
    if(pollReceipt!==current.receipt){pollReceipt=current.receipt;polls=0;}
    if(polls>=maxAnswerPolls||doc.hidden)return;
    pollTimer=setTimeout(async()=>{
      pollTimer=null;if(!allowed()||busy||!verified||confirmedPrior)return;
      polls++;if(doc.hidden||content.closest?.('[hidden]')){schedulePoll();return;}
      await run('poll');
    },answerPollMs);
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
    stopClock(draftClock);draftClock=null;input.value='';count.textContent='0 of 1000 characters used';inputError.textContent='';
  }
  function clearSent(){
    stopClock(sentClock);sentClock=null;sentText.textContent='';sentFor=null;previous.hidden=true;
  }
  function expireDraft(){if(disposed)return;clearDraft();sync();}
  function expireSent(){
    if(disposed)return;stopClock(sentClock);sentClock=null;
    if(sentFor)sentText.textContent='Question text cleared for privacy.';
  }
  function purgeElapsed(){if(elapsed(draftClock))expireDraft();if(elapsed(sentClock))expireSent();}
  const onVisibility=()=>{if(doc.hidden)cancelPoll();else{purgeElapsed();schedulePoll();}};
  function retire(){
    if(disposed)return;disposed=true;ticket++;cancelPoll();clearAnswer();answerStatus.textContent='';answerAck=null;client.end?.();
    stopClock(draftClock);stopClock(sentClock);draftClock=sentClock=null;
    lockId=confirmedPrior=sentFor=storedId=null;current=null;usedIds.clear();
    input.value='';sentText.textContent='';count.textContent='';inputError.textContent='';
    send.disabled=refresh.disabled=confirm.disabled=input.disabled=true;
    form.removeEventListener('submit',submit);input.removeEventListener('input',update);
    refresh.removeEventListener('click',check);confirm.removeEventListener('click',acknowledge);confirmEndAnswer.removeEventListener('click',acknowledgeAnswerEnd);
    doc.removeEventListener?.('visibilitychange',onVisibility);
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
  function showLink(url,label='Open the new Claude session'){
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
    const show=Boolean(canCompose());put(form,'hidden',!show);put(input,'disabled',!show);
    const key=answerKey(),needsEnd=Boolean(key&&answerAck!==key);
    put(endAnswer,'hidden',!show||!needsEnd);put(confirmEndAnswer,'disabled',endAnswer.hidden);
    put(endAnswerNotice,'textContent',current?.answer?.state==='waiting'?'Sending a new question ends the previous question’s chance to receive an answer here.':'Sending a new question deletes the previous answer from CrewWard.');
    put(send,'disabled',!show||!validQuestionText(input.value)||needsEnd);
    put(risk,'hidden',busy||capReached||storageProblem||!lockId||!mayConfirm||confirmedPrior===lockId);
    put(confirm,'disabled',risk.hidden);put(refresh,'disabled',busy);put(limit,'hidden',!capReached);put(storageNotice,'hidden',!storageProblem);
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
    if(confirmedPrior)clearDraft();
    confirmedPrior=null;mayConfirm=false;
  }
  function unknown(message){
    verified=false;revokeConfirmation();clearLink();clearAnswer();cancelPoll();answerAck=null;answerStatus.textContent='Answer status could not be verified. Check launch status.';
    status.textContent=capReached?'Test limit reached for now. Check launch status after older settled requests expire.':
      message??'Launch could not be confirmed. Check launch status before preparing another question.';
    sync();
  }
  function applyKnown(next,{manual=false,fromLaunch=false}={}){
    verified=true;const oldAnswerKey=answerKey();current=next;if(oldAnswerKey!==answerKey())answerAck=null;if(next.receipt)usedIds.add(next.receipt);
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
      else{status.textContent='The earlier launch receipt expired. You can type a new question.';clearDraft();clearSent();}
    }
    // Status from a different tab has no question text in this page.
    if(next.receipt&&sentFor&&next.receipt!==sentFor)clearSent();
    renderAnswer();sync();schedulePoll();
    if(fromLaunch){if(next.state==='rejected'&&canCompose())focusVisible(input);else focusVisible(status);}
  }
  function applyRead(next,{manual=true}={}){
    if(!next||next.available!==true){unknown('Test A availability could not be verified. Check launch status again.');return;}
    capReached=next.canSubmit===false;
    if(!lockId||next.receipt===lockId){applyKnown(next,{manual});return;}
    // A missing original receipt may be tombstoned only by the server's
    // atomic ACK operation. Never infer that a transport failure was unsent.
    verified=true;revokeConfirmation();const oldAnswerKey=answerKey();current=next;if(oldAnswerKey!==answerKey())answerAck=null;clearLink();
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
    if(!next){
      schedulePoll();
      put(answerStatus,'textContent',pollTimer===null?'Answer status could not be verified. Check launch status.':'Could not check for the answer just now. Trying again shortly.');
      return;
    }
    const focused=doc.activeElement,ours=content.contains?.(focused)===true,top=ours?focused.getBoundingClientRect().top:0;
    if(sameLaunch(current,next)){
      if(!sameAnswer(current.answer,next.answer)){const oldKey=answerKey();current=next;if(oldKey!==answerKey())answerAck=null;}
      renderAnswer({matched:!lockId||next.receipt===lockId});sync();schedulePoll();
      // An answer above the field must not push it away from someone typing.
      const moved=ours?focused.getBoundingClientRect().top-top:0;if(moved)doc.defaultView?.scrollBy?.(0,moved);
      return;
    }
    applyRead(next,{manual:false});
    if(ours&&(!content.contains(focused)||focused.disabled||focused.closest('[hidden]')))focusVisible(status);
  }
  function acknowledgeAnswerEnd(){
    if(!allowed()||!canCompose()||!answerKey())return;
    answerAck=answerKey();sync();focusVisible(input);
  }
  function acknowledge(){
    if(!allowed()||busy||capReached||storageProblem||!lockId||!mayConfirm||confirmedPrior)return;
    confirmedPrior=lockId;cancelPoll();ticket++;polling=false;clearDraft();clearSent();
    status.textContent='You acknowledged the earlier question may have arrived. Type a new question, then choose Send.';
    sync();focusVisible(input);
  }
  function clockRejected(earlier){
    // The server verified only the new ID was never claimed. For an ACK
    // submission the earlier uncertainty still exists and its exact marker
    // must be restored; a failed local replace/remove stays fail closed.
    const expected=storedId;
    const restored=earlier.storedId?marker.set(earlier.storedId,expected):marker.clear(expected);
    if(restored)storedId=earlier.storedId;else storageProblem=true;
    lockId=earlier.lockId;current=earlier.current;verified=false;
    revokeConfirmation();clearDraft();clearSent();clearLink();clearAnswer();cancelPoll();answerAck=null;answerStatus.textContent='Check launch status to see the latest answer.';
    status.textContent=lockId?
      'This new question was not sent. Check your phone’s date and time. The earlier question may have arrived; check launch status and acknowledge that risk again after correcting the time.':
      'No question was sent. Check your phone’s date and time. Correct the time, check launch status, then prepare a new question.';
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
    if(action==='launch'&&result?.kind==='clock-ahead'&&earlier&&result.requestId===payload.requestId&&
      result.requestId===lockId&&result.requestId===storedId){clockRejected(earlier);return;}
    if(action==='poll'){applyPoll(result?.kind==='status'?result.state:null);return;}
    if(result?.state?.canSubmit===false)capReached=true;
    if(result?.kind!=='status'){
      unknown(action==='launch'?'Launch could not be confirmed. Check launch status before preparing another question.':'Launch status could not be verified. Check again before preparing a new question.');
      focusVisible(status);return;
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
    if(!allowed()||!canCompose()||!validQuestionText(input.value)||answerKey()&&answerAck!==answerKey())return;
    let id;
    try{id=newRequestId();}catch{}
    if(!receiptOk(id)||usedIds.has(id)||id===lockId){
      inputError.textContent='Could not prepare a unique request. No question was sent.';return;
    }
    const text=input.value,ack=confirmedPrior;
    const earlier={storedId,lockId,current};
    // Persist before any network request. A same-tab reload cannot silently
    // forget an unresolved attempt, even if it never reached the server.
    if(!marker.set(id,storedId)){storageProblem=true;status.textContent='Could not preserve the request in this tab. No question was sent.';sync();focusVisible(status);return;}
    storedId=id;usedIds.add(id);lockId=id;revokeConfirmation();clearDraft();clearSent();clearLink();
    sentFor=id;sentText.textContent=text;previous.hidden=false;sentClock=makeClock(expireSent);
    current={state:'pending',receipt:id};answerAck=null;clearAnswer();answerStatus.textContent='Checking whether an answer will be available here.';
    status.textContent='Starting a new Claude session…';
    const payload={requestId:id,text,...(ack?{acknowledgesUnknown:ack}:{})};
    const pending=run('launch',payload,earlier);focusVisible(status);return pending;
  }
  function check(){
    if(!allowed()||busy)return;
    revokeConfirmation();status.textContent='Checking launch status…';return run('check');
  }
  input.addEventListener('input',update);form.addEventListener('submit',submit);
  refresh.addEventListener('click',check);confirm.addEventListener('click',acknowledge);confirmEndAnswer.addEventListener('click',acknowledgeAnswerEnd);
  doc.addEventListener?.('visibilitychange',onVisibility);
  if(storedId&&initial.receipt!==storedId){
    status.textContent='An earlier question from this tab remains unconfirmed. Check launch status before preparing another question.';renderAnswer({matched:false});
    sync();
  }else applyKnown(initial);
  return Object.freeze({id:feature,label:'Claude (Test A)',content,restore:retire});
}
