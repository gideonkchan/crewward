import {createMailboxSession} from './midas-mailbox.mjs';

const OUTAGE_READ_DELAYS = [15_000, 30_000, 60_000];

const messages = {
  denied:'Mailbox access was not verified. Sign in again to retry.',
  disabled:'Midas accepted your administrator sign-in. Live agent connections are not set up yet.',
  unavailable:'Could not verify the mailbox right now. Check again to retry.',
  conflict:'The exchange changed before your request could finish. Check again before submitting.',
  limited:'Too many requests. Wait a moment before checking again.',
  pendingUnavailable:'Delivery status is unavailable. Your question was accepted, but its current status is unknown. Do not send it again.',
  unconfirmedOccupied:'The inbox has an exchange, but we cannot confirm it belongs to this submission. Do not send again. End this session and sign in again to view the current inbox.',
  pendingMismatch:'Could not match this response to your last confirmed question. Check again; do not send it again.',
  invalid:'Enter a question of up to 600 characters.',
};

export function mountMailboxView(panel, doc, connect = createMailboxSession) {
  const area = panel.querySelector('[data-mailbox]');
  if (!area) return null;
  const read = name => area.querySelector(`[data-mailbox-${name}]`);
  const status = read('status'), exchange = read('exchange'), question = read('question');
  const answer = read('answer'), sent = read('sent'), replied = read('replied');
  const refresh = read('refresh'), form = read('form'), input = read('input');
  const send = read('send'), clear = read('clear'), confirm = read('confirm');
  const cancel = read('cancel');
  let session, result, retry, timer, pendingExchange, clearingReceipt, generation = 0, busy = false;
  let consecutiveReadFailures = 0;
  let permitted = false, confirming = false;
  area.hidden = true;

  function stamp(el, value) {
    el.dateTime = value || '';
    el.textContent = value ? new Date(value).toLocaleString() : '';
    el.hidden = !value;
  }

  function render(message) {
    const waiting = result?.state === 'waiting';
    const answered = result?.state === 'answered';
    status.textContent = message ?? (waiting ? 'Waiting for the Codex Manager.' : answered ?
      'Reply received.' : result?.state === 'empty' ? 'No current question.' : '');
    exchange.hidden = !waiting && !answered;
    question.textContent = result?.question ?? '';
    answer.textContent = result?.answer ?? '';
    answer.hidden = !answered;
    stamp(sent,result?.askedAt);
    stamp(replied,result?.answeredAt);
    form.hidden = result?.state !== 'empty';
    clear.hidden = !answered || confirming;
    confirm.hidden = !answered || !confirming;
    refresh.disabled = busy;
    input.disabled = busy || Boolean(retry && result?.state === 'empty');
    send.disabled = clear.disabled = busy;
    send.textContent = retry && result?.state === 'empty' && !busy ? 'Retry same question' : 'Send question';
  }

  function schedule(delay = 8000) {
    clearTimeout(timer);
    if (!doc.hidden && pendingExchange && session) {
      timer = setTimeout(() => {
        if (!doc.hidden) void run('read');
      },result?.state === 'answered' ? Math.max(delay,15000) : delay);
    }
  }

  function end() {
    generation++;
    session?.end();
    session = result = retry = pendingExchange = clearingReceipt = undefined;
    permitted = confirming = busy = false;
    consecutiveReadFailures = 0;
    input.value = '';
    area.hidden = true;
    clearTimeout(timer);
    render('');
  }

  async function run(action) {
    if (!session || busy) return;
    const revision = generation;
    const current = result;
    const unchanged = result?.receipt;
    if (action === 'ask' && current?.state !== 'empty') return;
    if (action === 'clear' && (current?.state !== 'answered' || !confirming)) return;
    clearTimeout(timer);
    busy = true;
    let pending;
    if (action === 'ask') {
      const draft = input.value.trim();
      if (!draft || draft.length > 600) {
        busy = false;
        render(messages.invalid);
        return;
      }
      if (retry && Date.now() - retry.requestedAt >= 600000) {
        busy = false;
        render('This submission is too old to retry. End this session and sign in again before sending a new question.');
        return;
      }
      if (!retry) retry = {text:draft,id:crypto.randomUUID(),requestedAt:Date.now()};
      pending = session.ask(retry.text,retry.id,retry.requestedAt);
    } else if (action === 'clear') {
      confirming = false;
      clearingReceipt = unchanged;
      pending = session.clear(unchanged);
    } else pending = session.read();
    render();
    const reply = await pending;
    if (revision !== generation) return;
    busy = false;
    if (reply.kind === 'ready') {
      permitted = true;
      area.hidden = false;
      const clearedAfterReadback = action === 'read' && pendingExchange &&
        clearingReceipt === pendingExchange.receipt && reply.data.state === 'empty';
      if (action === 'read' && retry && !pendingExchange && reply.data.state !== 'empty') {
        // GET does not identify the original ask idempotency key. Equal text
        // cannot prove this response was created by the uncertain attempt.
        result = undefined;
        confirming = false;
        input.value = '';
        render(messages.unconfirmedOccupied);
        return;
      }
      if (action === 'read' && pendingExchange && !clearedAfterReadback &&
          (reply.data.receipt !== pendingExchange.receipt || reply.data.question !== pendingExchange.question ||
            reply.data.askedAt !== pendingExchange.askedAt)) {
        result = undefined;
        confirming = false;
        render(messages.pendingMismatch);
        schedule(15000);
        return;
      }
      result = reply.data;
      consecutiveReadFailures = 0;
      clearingReceipt = undefined;
      if (result.state === 'waiting' || result.state === 'answered') {
        pendingExchange = {receipt:result.receipt,question:result.question,askedAt:result.askedAt};
      }
      else pendingExchange = undefined;
      if (result.state !== 'empty' || action === 'ask') {
        retry = undefined;
        input.value = '';
      }
      confirming = false;
      if (retry && result.state === 'empty') input.value = retry.text;
      render(retry && result.state === 'empty' ?
        'No current question was found. You can retry the same submission or end this session.' : undefined);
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
      return;
    }
    // An unsuccessful read never leaves potentially stale private text on screen.
    result = undefined;
    confirming = false;
    if (permitted || reply.kind === 'unavailable' || reply.kind === 'limited') {
      area.hidden = false;
      render(pendingExchange && (reply.kind === 'unavailable' || reply.kind === 'limited') ?
        messages.pendingUnavailable : messages[reply.kind] ?? messages.unavailable);
    }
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

  refresh.addEventListener('click',() => void run('read'));
  form.addEventListener('submit',e => {e.preventDefault(); return run('ask');});
  clear.addEventListener('click',() => {confirming = true; render(); confirm.querySelector('button')?.focus();});
  confirm.addEventListener('submit',e => {e.preventDefault(); return run('clear');});
  cancel.addEventListener('click',() => {confirming = false; render(); clear.focus();});
  doc.addEventListener?.('visibilitychange',() => {
    if (doc.hidden) {
      clearTimeout(timer);
    } else if (pendingExchange && session) {
      result = undefined;
      confirming = false;
      render('Checking mailbox access…');
      void run('read');
    }
  });
  doc.defaultView?.addEventListener('pagehide', end);
  return {
    start(meta,bearer,ownerProof) {
      end();
      session = connect(meta,bearer,ownerProof);
      return run('read');
    },
    end,
  };
}
