import {createMailboxSession} from './midas-mailbox.mjs';
import {clearRenderedMeetingText} from './private-meetings.mjs';

const OUTAGE_READ_DELAYS = [15_000, 30_000, 60_000];
const ASK_WIRE_MARGIN_MS = 5_000;
const ASK_WINDOW_MS = 600_000;
// Only explicit rejections are known not sent; an earlier ambiguous attempt
// with the same request ID remains ambiguous until a matching confirmation.
const explicitlyRejected = code => code === 400 || code === 429;

const messages = {
  denied:'Mailbox access was not verified. Sign in again to retry.',
  disabled:'The Codex Manager inbox is not available for this site.',
  unavailable:'Could not verify the mailbox right now. Check again to retry.',
  initialCheckFailed:'Inbox check failed. Check again to retry.',
  notSent:'Not sent. Try again.',
  notSentEditable:'Not sent. You can change your question or try again.',
  expiredEditable:'This retry is too old. Change your question to send a new submission.',
  uncertainSend:'Could not confirm the send. Retry the same question or end this session.',
  conflict:'The exchange changed before your request could finish. Check again before submitting.',
  limited:'Too many requests. Wait a moment before checking again.',
  pendingUnavailable:'Delivery status is unavailable. Your question was accepted, but its current status is unknown. Do not send it again.',
  unconfirmedOccupied:'The inbox has an exchange, but we cannot confirm it belongs to this submission. Do not send again. End this session and sign in again to view the current inbox.',
  pendingMismatch:'Could not match this response to your last confirmed question. Check again; do not send it again.',
  invalid:'Enter a question of up to 600 characters.',
};

export function mountMailboxView(panel, doc, connect = createMailboxSession, {onExpiry,onAccessLost,onState,allowRejectedEdit=false} = {}) {
  const area = panel.querySelector('[data-mailbox]');
  if (!area) return null;
  const read = name => area.querySelector(`[data-mailbox-${name}]`);
  const status = read('status'), exchange = read('exchange'), question = read('question');
  const answer = read('answer'), sent = read('sent'), replied = read('replied'), replyHeading=read('reply-heading');
  const refresh = read('refresh'), form = read('form'), input = read('input');
  const send = read('send'), clear = read('clear'), confirm = read('confirm');
  const cancel = read('cancel'), count = read('count');
  let session, sessionCurrent, result, retry, timer, pendingExchange, clearingReceipt, generation = 0, busy = false;
  let consecutiveReadFailures = 0;
  let askFailure;
  let permitted = false, confirming = false;
  let retainRefreshFocus = false, restoreDraftAfterRead = false, readAnchorController;
  area.hidden = true;
  status.tabIndex=-1;
  const visibleAgent=()=>!doc.hidden&&!area.hidden&&!area.closest?.('[hidden]');
  const reportState=value=>{try{onState?.(value);}catch{/* UI observer does not affect transport. */}};

  function privateText(el,value) {
    if(el.textContent===value)return;
    clearRenderedMeetingText(el);
    el.textContent=value;
  }
  function stamp(el, value) {
    el.dateTime = value || '';
    privateText(el,value ? new Date(value).toLocaleString() : '');
    el.hidden = !value;
  }

  function renderDraftCount() {
    // Match the textarea's native maxlength, including whitespace.
    if (count) count.textContent = `${input.value.length} of ${input.maxLength} characters used`;
  }

  function revealComposer() {
    const view = doc.defaultView;
    const rect = form.getBoundingClientRect?.();
    if (!view || !rect) return;
    const viewport = view.visualViewport;
    const top = viewport?.offsetTop ?? 0;
    const height = viewport?.height ?? view.innerHeight;
    if (!height || (rect.top >= top && rect.bottom <= top + height)) return;
    if (rect.height + 16 <= height) form.scrollIntoView({block:'center',inline:'nearest'});
    else input.scrollIntoView({block:'nearest',inline:'nearest'});
  }

  function focusedReadAnchor() {
    // Only the two controls below the composer can be moved by its expansion.
    const control = doc.activeElement;
    if (!control?.matches?.(':focus-visible') ||
        (control !== refresh && !(control.matches('[data-admin-back]') && panel.contains(control)))) return;
    const view = doc.defaultView;
    const rect = control.getBoundingClientRect();
    const top = view.visualViewport?.offsetTop ?? 0;
    const height = view.visualViewport?.height ?? view.innerHeight;
    if (height && rect.height > 0 && rect.bottom > top && rect.top < top + height) {
      return control;
    }
  }

  function observeReadAnchor(control) {
    if (!control) return;
    const controller = new AbortController();
    const options = {capture:true,passive:true,signal:controller.signal};
    const cancel = () => controller.abort();
    for (const type of ['wheel','touchstart','pointerdown']) {
      doc.addEventListener?.(type,cancel,options);
    }
    doc.addEventListener?.('keydown',event => {
      if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','PageUp','PageDown','Home','End',' ','Spacebar','Tab']
        .includes(event.key)) cancel();
    },options);
    doc.addEventListener?.('focusin',event => {if (event.target !== control) cancel();},options);
    readAnchorController = controller;
    return controller;
  }

  function restoreReadAnchor(control) {
    if (doc.activeElement !== control || !control.matches(':focus-visible')) return;
    const view = doc.defaultView, viewport = view.visualViewport;
    const top = viewport?.offsetTop ?? 0;
    const height = viewport?.height ?? view.innerHeight;
    const rect = control.getBoundingClientRect();
    if (rect.height > 0 && (rect.top < top + 7 || rect.bottom > top + height - 7)) {
      control.scrollIntoView({block:'nearest',inline:'nearest'});
    }
  }

  // Only the protected Midas pilot opts in. Its 400 is a proven pre-forward
  // rejection; require empty readback and no earlier ambiguous attempt.
  const canEditRejected = ()=>allowRejectedEdit===true && Boolean(retry) &&
    askFailure==='rejected400' && result?.state==='empty';
  function renderSendLabel() {
    send.textContent = retry && result?.state==='empty' && !busy ?
      (canEditRejected() && input.value.trim()!==retry.text ? 'Send revised question' : 'Retry same question') : 'Send question';
  }
  function render(message) {
    renderDraftCount();
    const waiting = result?.state === 'waiting';
    const answered = result?.state === 'answered';
    status.textContent = message ?? (waiting ? 'Waiting for the Codex Manager.' : answered ?
      'Reply received.' : result?.state === 'empty' ? 'No current question.' : '');
    exchange.hidden = !waiting && !answered;
    privateText(question,result?.question ?? '');
    privateText(answer,result?.answer ?? '');
    answer.hidden = !answered;
    if (replyHeading) replyHeading.hidden = !answered;
    stamp(sent,result?.askedAt);
    stamp(replied,result?.answeredAt);
    form.hidden = result?.state !== 'empty';
    clear.hidden = !answered || confirming;
    confirm.hidden = !answered || !confirming;
    refresh.disabled = busy && !retainRefreshFocus;
    if (busy && retainRefreshFocus) refresh.setAttribute?.('aria-disabled','true');
    else refresh.removeAttribute?.('aria-disabled');
    input.disabled = busy || Boolean(retry && result?.state === 'empty' && !canEditRejected());
    send.disabled = clear.disabled = busy;
    renderSendLabel();
  }

  function schedule(delay = 8000) {
    clearTimeout(timer);
    if (!doc.hidden && pendingExchange && session) {
      timer = setTimeout(() => {
        if (!doc.hidden) void run('read');
      },result?.state === 'answered' ? Math.max(delay,15000) : delay);
    }
  }

  function end(notify=true) {
    generation++;
    readAnchorController?.abort();
    readAnchorController = undefined;
    session?.end();
    session = sessionCurrent = result = retry = pendingExchange = clearingReceipt = undefined;
    permitted = confirming = busy = retainRefreshFocus = restoreDraftAfterRead = false;
    consecutiveReadFailures = 0;
    askFailure = undefined;
    input.value = '';
    area.hidden = true;
    clearTimeout(timer);
    render('');
    if(notify!==false)reportState('unavailable');
  }

  function permittedSession() {
    if (!session) return false;
    if (!sessionCurrent || sessionCurrent()) return true;
    end();
    onExpiry?.();
    return false;
  }
  async function run(action, manualRefresh = false, visibleBeforeRead) {
    if (!permittedSession() || busy) return;
    const readAnchor = action === 'read' ? visibleBeforeRead ?? focusedReadAnchor() : undefined;
    const revision = generation;
    const current = result;
    const unchanged = result?.receipt;
    if (action === 'ask' && current?.state !== 'empty') return;
    if (action === 'clear' && (current?.state !== 'answered' || !confirming)) return;
    const sendAnchor=action==='ask'&&visibleAgent()&&(doc.activeElement===send||doc.activeElement===input)?doc.activeElement:undefined;
    const observer=observeReadAnchor(readAnchor??sendAnchor);
    clearTimeout(timer);
    busy = true;
    // Native disabled blurs a focused button. Keep it focusable while the
    // existing busy guard suppresses repeat activation.
    retainRefreshFocus = action === 'read' && doc.activeElement === refresh;
    restoreDraftAfterRead = retainRefreshFocus && manualRefresh &&
      Boolean(clearingReceipt && clearingReceipt === pendingExchange?.receipt);
    let pending;
    if (action === 'ask') {
      const draft = input.value.trim();
      if (!draft || draft.length > 600 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(draft)) {
        busy = false;
        observer?.abort();if(readAnchorController===observer)readAnchorController=undefined;
        render(messages.invalid);
        return;
      }
      const now = Date.now();
      const edited = Boolean(retry && draft!==retry.text);
      const revised = edited && canEditRejected();
      // The old request window protects same-ID retries, not a deliberately
      // revised question after a proven pre-forward rejection. A backward
      // device clock or expired administrator session still refuses either.
      const clockChanged = Boolean(retry && now < retry.createdAt);
      const retryTooOld = Boolean(retry && (now - retry.createdAt >= ASK_WINDOW_MS ||
          now - retry.requestedAt >= ASK_WINDOW_MS));
      if (clockChanged || (retryTooOld && !revised)) {
        busy = false;
        observer?.abort();if(readAnchorController===observer)readAnchorController=undefined;
        render(!clockChanged && canEditRejected() ? messages.expiredEditable :
          'This submission is too old to retry or the device clock changed. End this session and sign in again before sending a new question.');
        return;
      }
      if (edited && !revised) {
        // A disabled composer cannot turn an uncertain retry into a new ask.
        busy=false; observer?.abort();if(readAnchorController===observer)readAnchorController=undefined;
        input.value=retry.text;
        render(askFailure==='uncertain' ? messages.uncertainSend : messages.notSent);
        return;
      }
      // Keep the actual local start separately. A small past-only wire margin
      // tolerates a fast device clock without extending the server window.
      if (!retry || revised) {
        const id=crypto.randomUUID();
        if (retry && id===retry.id) {
          busy=false; observer?.abort();if(readAnchorController===observer)readAnchorController=undefined;
          render('Could not prepare a new question. Try again.');
          return;
        }
        askFailure=undefined;retry={text:draft,id,createdAt:now,requestedAt:now-ASK_WIRE_MARGIN_MS};
      }
      reportState('checking');
      pending = session.ask(retry.text,retry.id,retry.requestedAt);
    } else if (action === 'clear') {
      clearingReceipt = unchanged;
      reportState('checking');
      pending = session.clear(unchanged);
    } else pending = session.read();
    render();
    let reply, userMoved;
    try {
      reply = await pending;
      userMoved = observer?.signal.aborted;
    } finally {
      observer?.abort();
      if (readAnchorController === observer) readAnchorController = undefined;
    }
    if (revision !== generation || !permittedSession()) return;
    const restoreFocus = restoreDraftAfterRead && doc.activeElement === refresh;
    busy = retainRefreshFocus = restoreDraftAfterRead = false;
    if (action === 'ask') askFailure = reply.kind === 'ready' ? undefined : (askFailure === 'uncertain' || !explicitlyRejected(reply.httpStatus) ? 'uncertain' : reply.httpStatus === 400 ? 'rejected400' : 'rejected');
    if (reply.kind === 'ready') {
      permitted = true;
      area.hidden = false;
      const clearedAfterReadback = action === 'read' && pendingExchange &&
        clearingReceipt === pendingExchange.receipt && reply.data.state === 'empty';
      const focusComposer = reply.data.state === 'empty' && (
        (action === 'clear' && confirm.contains?.(doc.activeElement)) ||
        (clearedAfterReadback && restoreFocus)
      );
      if (action === 'read' && retry && !pendingExchange && reply.data.state !== 'empty') {
        // GET does not identify the original ask idempotency key. Equal text
        // cannot prove this response was created by the uncertain attempt.
        result = undefined;
        confirming = false;
        input.value = '';
        reportState('unknown');
        render(messages.unconfirmedOccupied);
        return;
      }
      if (action === 'read' && pendingExchange && !clearedAfterReadback &&
          (reply.data.receipt !== pendingExchange.receipt || reply.data.question !== pendingExchange.question ||
            reply.data.askedAt !== pendingExchange.askedAt)) {
        result = undefined;
        confirming = false;
        reportState('unknown');
        render(messages.pendingMismatch);
        schedule(15000);
        return;
      }
      result = reply.data;
      reportState(result.state);
      consecutiveReadFailures = 0;
      clearingReceipt = undefined;
      if (result.state === 'waiting' || result.state === 'answered') {
        pendingExchange = {receipt:result.receipt,question:result.question,askedAt:result.askedAt};
      }
      else pendingExchange = undefined;
      if (result.state !== 'empty' || action === 'ask') {
        retry = undefined;
        askFailure = undefined;
        input.value = '';
      }
      confirming = false;
      if (retry && result.state === 'empty' && !canEditRejected()) input.value = retry.text;
      // Layout can move the viewport while waiting. Only deliberate input or
      // changed focus vetoes restoring a previously visible keyboard anchor.
      const keepAnchor = readAnchor && !userMoved && result.state === 'empty' && form.hidden;
      render(retry && result.state === 'empty' ? (canEditRejected() ? messages.notSentEditable :
        (['rejected','rejected400'].includes(askFailure) ? messages.notSent : messages.uncertainSend)) : undefined);
      if (focusComposer&&visibleAgent())input.focus();
      else if(action==='ask'&&sendAnchor&&!userMoved&&visibleAgent()&&
          (doc.activeElement===sendAnchor||doc.activeElement===doc.body||!doc.activeElement))status.focus();
      else if (keepAnchor) restoreReadAnchor(readAnchor);
      schedule();
      return;
    }
    if (reply.kind === 'denied' || reply.kind === 'disabled') {
      const hadSession = Boolean(session);
      end();
      if (hadSession) {
        area.hidden = false;
        render(messages[reply.kind]);
        refresh.disabled = true;
      }
      onAccessLost?.(reply.kind);
      return;
    }
    const focusRefresh = action === 'clear' && confirm.contains?.(doc.activeElement);
    // An unsuccessful read never leaves potentially stale private text on screen.
    result = undefined;
    confirming = false;
    reportState('unknown');
    if (permitted || action === 'read' || reply.kind === 'unavailable' || reply.kind === 'limited') {
      area.hidden = false;
      render(!permitted && action === 'read' ? messages.initialCheckFailed : pendingExchange && (reply.kind === 'unavailable' || reply.kind === 'limited') ? messages.pendingUnavailable : messages[reply.kind] ?? messages.unavailable);
    }
    if (focusRefresh && visibleAgent()) refresh.focus();
    if (action === 'ask') {
      await run('read');
      return;
    }
    if (action === 'read' && (reply.kind === 'unavailable' || reply.kind === 'limited')) {
      // Keep checking an acknowledged exchange without hammering an outage.
      // Neither this timer nor a visibility change ever repeats an ask or clear.
      const i = Math.min(consecutiveReadFailures, OUTAGE_READ_DELAYS.length - 1);
      consecutiveReadFailures = i + 1;
      schedule(OUTAGE_READ_DELAYS[i]);
    }
  }

  input.addEventListener('input',()=>{renderDraftCount();renderSendLabel();});
  input.addEventListener('focus',revealComposer);
  refresh.addEventListener('blur',() => {restoreDraftAfterRead = false;});
  refresh.addEventListener('click',() => void run('read',true));
  form.addEventListener('submit',e => {e.preventDefault(); return run('ask');});
  clear.addEventListener('click',() => {confirming = true; render(); confirm.querySelector('button')?.focus();});
  confirm.addEventListener('submit',e => {e.preventDefault(); return run('clear');});
  cancel.addEventListener('click',() => {if (busy) return; confirming = false; render(); clear.focus();});
  doc.addEventListener?.('visibilitychange',() => {
    if (doc.hidden) {
      clearTimeout(timer);
    } else if (pendingExchange && session) {
      const visibleBeforeRead = focusedReadAnchor();
      result = undefined;
      confirming = false;
      reportState('checking');
      render('Checking mailbox access…');
      void run('read',false,visibleBeforeRead);
    }
  });
  doc.defaultView?.addEventListener('pagehide', end);
  return {
    start(meta,bearer,ownerProof,isCurrent) {
      end(false);reportState('checking');
      sessionCurrent = isCurrent;
      session = connect(meta,bearer,ownerProof);
      return run('read');
    },
    end,
  };
}
