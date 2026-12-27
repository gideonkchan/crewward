import assert from 'node:assert/strict';
import test from 'node:test';
import {adminContent} from '../site/admin.mjs';
import {mountMailboxView} from '../site/mailbox-view.mjs';

function fixture(reads, clearReply = () => empty) {
  const doc = {hidden:true, activeElement: null, handlers:{},
    addEventListener(type,fn,opts) {
      this.handlers[type] = fn;
      opts?.signal?.addEventListener('abort',() => {if (this.handlers[type] === fn) delete this.handlers[type];});
    },
    defaultView: {addEventListener() {}, innerHeight:500, scrollX:0, scrollY:0}};
  const focus = next => {
    if (doc.activeElement !== next) doc.activeElement?.handlers?.blur?.();
    doc.activeElement = next;
  };
  const make = () => ({
    handlers: {}, attributes: {}, value: '', textContent: '', hidden: false, maxLength: 600,
    setAttribute(name,value) { this.attributes[name] = value; },
    removeAttribute(name) { delete this.attributes[name]; },
    addEventListener(event, cb) { this.handlers[event] = cb; },
    querySelector() { return null; },
    focus() { focus(this); this.handlers.focus?.(); },
  });
  const ui = Object.fromEntries(
    'status exchange question answer sent replied refresh form input send clear confirm cancel count'.split(' ')
      .map(key => [key, make()]),
  );
  const area = {...make(), querySelector(selector) { return ui[selector.slice(14,-1)]; }};
  let readCount = 0, asked = 0;
  const body = make();
  Object.defineProperty(ui.refresh,'disabled',{
    set(disabled) {
      this.nativeDisabled = disabled;
      if (disabled && doc.activeElement === this) body.focus();
    },
    get() {return this.nativeDisabled;},
  });
  const submitClear = make();
  ui.confirm.querySelector = () => submitClear;
  ui.confirm.contains = node => node === submitClear || node === ui.cancel;
  const scrolls = [];
  const back = make();
  const measure = control => {
    control.keyboardVisible = true;
    control.onScreen = true;
    control.matches = selector => selector === ':focus-visible' ? control.keyboardVisible :
      selector === '[data-admin-back]' && control === back;
    control.getBoundingClientRect = () => {
      const top = control.onScreen ? (ui.form.hidden ? 360 : 560) : 750;
      return {top,bottom:top+32,height:32};
    };
    control.scrollIntoView = ({block}) => scrolls.push([control === back ? 'back' : 'refresh',block]);
  };
  measure(back);
  measure(ui.refresh);
  ui.form.getBoundingClientRect = () => ({top:400,bottom:560,height:160});
  ui.form.scrollIntoView = ({block}) => scrolls.push(['form',block]);
  ui.input.scrollIntoView = ({block}) => scrolls.push(['input',block]);
  const view = mountMailboxView({querySelector: () => area, contains: node => node === back}, doc, () => ({
    read: async () => { readCount++; return reads.shift(); },
    ask: async () => { asked++; return {kind: 'ready', data: {state: 'waiting', receipt: 'fixture'}}; },
    clear: async () => clearReply(),
    end() {},
  }));
  return {ui, area, view, doc, back, submitClear, scrolls, focus, readCount: () => readCount, asked: () => asked};
}

const empty = {kind: 'ready', data: {state: 'empty'}};
const answered = {kind:'ready',data:{state:'answered',receipt:'original',question:'q',answer:'a'}};

test('signed-in mailbox field keeps both count and privacy guidance accessible without live announcements', () => {
  const html = adminContent('/');
  assert.match(html, /maxlength="600"[^>]*aria-describedby="cw-mailbox-count cw-mailbox-privacy"/);
  assert.match(html, /<p id="cw-mailbox-count" data-mailbox-count>0 of 600 characters used<\/p>/);
  assert.match(html, /id="cw-mailbox-privacy">Anyone with this site's administrator password can read and ask in this inbox\. Do not include passwords/);
});

test('typing updates the native-length count, does not submit and is cleared on sign-out', async () => {
  const {ui, area, view, asked} = fixture([empty]);
  await view.start('local stub');
  assert.equal(ui.form.hidden, false);
  ui.input.value = '  漢字🙂 ';
  ui.input.handlers.input();
  assert.equal(ui.count.textContent, '7 of 600 characters used');
  assert.equal(asked(), 0);
  ui.input.value = 'a'.repeat(600);
  ui.input.handlers.input();
  assert.equal(ui.count.textContent, '600 of 600 characters used');
  view.end();
  assert.equal(area.hidden, true);
  assert.equal(ui.input.value, '');
  assert.equal(ui.count.textContent, '0 of 600 characters used');
});

test('accepted delivery resets the counter rather than leaving draft metadata visible', async t => {
  const {ui, view, asked} = fixture([empty]);
  t.after(() => view.end());
  await view.start('local stub');
  ui.input.value = 'Synthetic question';
  ui.input.handlers.input();
  assert.equal(ui.count.textContent, '18 of 600 characters used');
  await ui.form.handlers.submit({preventDefault() {}});
  assert.equal(asked(), 1);
  assert.equal(ui.form.hidden, true);
  assert.equal(ui.count.textContent, '0 of 600 characters used');
});

test('first keyboard focus reveals the composer and its guidance as one group', async t => {
  const {ui, view, scrolls} = fixture([empty]);
  t.after(() => view.end());
  await view.start('local stub');
  assert.deepEqual(scrolls, [], 'sign-in does not scroll to the composer');
  ui.input.focus();
  assert.deepEqual(scrolls, [['form','center']]);
  ui.form.getBoundingClientRect = () => ({top:20,bottom:480,height:460});
  ui.input.focus();
  assert.equal(scrolls.length, 1, 'already visible group does not scroll again');
  ui.form.getBoundingClientRect = () => ({top:20,bottom:620,height:600});
  ui.input.focus();
  assert.deepEqual(scrolls.at(-1), ['input','nearest']);
});

test('confirmed clear keeps pending focus and moves to the new draft only if still in the confirmation', async t => {
  for (const moveAway of [false,true]) {
    let finish;
    const {ui, view, doc, submitClear} = fixture([answered],() => new Promise(resolve => {finish=resolve;}));
    doc.hidden=false;
    t.after(() => view.end());
    await view.start('local stub');
    ui.clear.handlers.click();
    assert.equal(doc.activeElement, submitClear);
    const clearing = ui.confirm.handlers.submit({preventDefault() {}});
    assert.equal(ui.confirm.hidden, false, 'do not hide focused confirmation while clear is pending');
    if (moveAway) doc.activeElement = {outsideMailbox:true};
    const outside = doc.activeElement;
    finish(empty);
    await clearing;
    assert.equal(ui.confirm.hidden, true);
    assert.equal(ui.form.hidden, false);
    assert.equal(doc.activeElement, moveAway ? outside : ui.input);
  }
});

test('uncertain clear keeps focus in the mailbox, and only confirmed readback opens the draft', async t => {
  const {ui, view, doc} = fixture([answered,empty],() => ({kind:'unavailable'}));
  doc.hidden=false;
  t.after(() => view.end());
  await view.start('local stub');
  ui.clear.handlers.click();
  await ui.confirm.handlers.submit({preventDefault() {}});
  assert.equal(doc.activeElement,ui.refresh);
  assert.equal(ui.form.hidden,true);
  ui.refresh.handlers.click();
  assert.equal(doc.activeElement,ui.refresh,'native disabled must not move focused Refresh to body');
  assert.equal(ui.refresh.attributes['aria-disabled'],'true');
  await new Promise(setImmediate);
  assert.equal(ui.refresh.attributes['aria-disabled'],undefined);
  assert.equal(ui.form.hidden,false);
  assert.equal(doc.activeElement,ui.input);
});

test('ambiguous clear refresh neither duplicates a read nor takes back focus after the user moves away', async t => {
  let resolveRead;
  const pendingRead = new Promise(resolve => {resolveRead = resolve;});
  const {ui, view, doc, focus, readCount} = fixture([answered,pendingRead],() => ({kind:'unavailable'}));
  t.after(() => view.end());
  await view.start('local stub');
  ui.clear.handlers.click();
  await ui.confirm.handlers.submit({preventDefault() {}});
  ui.refresh.handlers.click();
  ui.refresh.handlers.click();
  assert.equal(readCount(),2,'busy guard refuses repeat Refresh activation');
  const elsewhere = {outsideMailbox:true};
  focus(elsewhere);
  resolveRead(empty);
  await new Promise(setImmediate);
  assert.equal(ui.form.hidden,false);
  assert.equal(doc.activeElement,elsewhere);
});

test('an ordinary explicit Refresh does not autofocus the draft', async t => {
  const {ui, view, doc} = fixture([empty,empty]);
  t.after(() => view.end());
  await view.start('local stub');
  ui.refresh.focus();
  ui.refresh.handlers.click();
  assert.equal(doc.activeElement,ui.refresh);
  await new Promise(setImmediate);
  assert.equal(doc.activeElement,ui.refresh);
});

test('a visibility-driven confirmation does not autofocus the draft', async t => {
  const {ui, view, doc} = fixture([answered,empty],() => ({kind:'unavailable'}));
  doc.hidden=false;
  t.after(() => view.end());
  await view.start('local stub');
  ui.clear.handlers.click();
  await ui.confirm.handlers.submit({preventDefault() {}});
  doc.hidden=true;doc.handlers.visibilitychange();
  doc.hidden = false;
  doc.handlers.visibilitychange();
  await new Promise(setImmediate);
  assert.equal(ui.form.hidden,false);
  assert.equal(doc.activeElement,ui.refresh);
});

for (const [controlName, action, expected] of [
    ['refresh', 'none', [['refresh','nearest']]],
    ['back', 'none', [['back','nearest']]],
    ['refresh', 'manual-scroll', []],
    ['refresh', 'layout-auto-scroll', [['refresh','nearest']]],
    ['back', 'scroll-key', []],
    ['refresh', 'touch-scroll', []],
    ['back', 'pointer-scrollbar', []],
    ['refresh', 'move-away', []],
    ['back', 'already-offscreen', []],
    ['refresh', 'pointer', []],
]) {
  test(`composer expansion retains focus and respects scrolling: ${controlName}/${action}`, async t => {
    let finish;
    const pending = new Promise(resolve => {finish=resolve;});
    const {ui, view, doc, back, scrolls, focus} = fixture([{kind:'unavailable'},pending]);
    t.after(() => view.end());
    await view.start('local stub');
    const control = controlName === 'back' ? back : ui.refresh;
    control.onScreen = action !== 'already-offscreen';
    control.keyboardVisible = action !== 'pointer';
    control.focus();
    ui.refresh.handlers.click();
    if (action === 'manual-scroll') {
      doc.handlers.wheel?.({});
      doc.defaultView.scrollY = 97;
    }
    if (action === 'layout-auto-scroll') doc.defaultView.scrollY = 64;
    if (action === 'scroll-key') doc.handlers.keydown?.({key:'PageDown'});
    if (action === 'touch-scroll') doc.handlers.touchstart?.({});
    if (action === 'pointer-scrollbar') doc.handlers.pointerdown?.({});
    if (action === 'move-away') focus({elsewhere:true});
    const active = doc.activeElement;
    finish(empty);
    await new Promise(setImmediate);
    assert.equal(ui.form.hidden,false);
    assert.deepEqual(scrolls,expected,controlName + ':' + action);
    assert.equal(doc.activeElement,active,'anchoring scroll must not change focus');
    assert.equal(doc.handlers.wheel,undefined,'intent listener must be removed after read');
  });
}

test('scheduled recovery keeps a keyboard-focused Back visible with focus-outline clearance', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  let finish;
  const pending = new Promise(resolve => {finish=resolve;});
  const {ui, view, doc, back, scrolls} = fixture(
    [answered,{kind:'unavailable'},pending],() => ({kind:'unavailable'}),
  );
  t.after(() => view.end());
  doc.hidden = false;
  await view.start('local stub');
  ui.clear.handlers.click();
  await ui.confirm.handlers.submit({preventDefault() {}});
  ui.refresh.handlers.click();
  await new Promise(setImmediate);
  back.focus();
  back.getBoundingClientRect = () => ({
    top: ui.form.hidden ? 430 : 464, bottom:ui.form.hidden ? 462 : 496, height:32,
  });
  t.mock.timers.tick(15000);
  doc.defaultView.scrollY = 64; // browser's layout adjustment, not scroll intent
  finish(empty);
  await new Promise(setImmediate);
  assert.equal(ui.form.hidden,false);
  assert.equal(doc.activeElement,back);
  assert.deepEqual(scrolls,[['back','nearest']]);
});

test('pending layout observation ends on sign-out', async () => {
  let finish;
  const pending = new Promise(resolve => {finish=resolve;});
  const {ui,view,doc,scrolls} = fixture([{kind:'unavailable'},pending]);
  await view.start('local stub');
  ui.refresh.focus();
  ui.refresh.handlers.click();
  assert.equal(typeof doc.handlers.wheel,'function');
  view.end();
  assert.equal(doc.handlers.wheel,undefined);
  finish(empty);
  await new Promise(setImmediate);
  assert.deepEqual(scrolls,[]);
  assert.equal(ui.form.hidden,true);
});
test('failed clear never takes focus back into a hidden agent pane',async t=>{
 let finish;const {ui,area,view,doc,submitClear}=fixture([answered],()=>new Promise(r=>{finish=r;}));
 doc.hidden=false;let hiddenPane=false;area.closest=()=>hiddenPane?{}:null;
 await view.start('local stub');t.after(()=>view.end());
 ui.clear.handlers.click();assert.equal(doc.activeElement,submitClear);
 const clearing=ui.confirm.handlers.submit({preventDefault(){}});hiddenPane=true;
 finish({kind:'unavailable'});await clearing;
 assert.notEqual(doc.activeElement,ui.refresh);
});
