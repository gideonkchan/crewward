import test from 'node:test';
import assert from 'node:assert/strict';
import {meetingPanel} from '../site/meetings.mjs';
import {sampleMeeting} from '../site/meeting-data.mjs';
import {mountMeetingLinks} from '../site/interactions.mjs';

test('the owner starts with three executive sections, with deeper views closed', () => {
  const panel = meetingPanel();
  const summary = panel.slice(0,panel.indexOf('<details id="meeting-recap"'));
  for(const title of ['Executive summary','What was decided','Who acts next','What needs you']) assert.ok(summary.includes(title));
  assert.match(summary,/Awaiting acknowledgment/);
  assert.match(summary,/Accepted · not yet complete/);
  assert.match(panel,/<details id="meeting-recap" class="meet-detail">/);
  assert.match(panel,/<details id="meeting-transcript" class="meet-detail meet-transcript">/);
  assert.equal((panel.match(/id="meeting-turn-/g)??[]).length,sampleMeeting.turns.length);
  assert.doesNotMatch(summary,/<li id="meeting-turn-/);
});
test('transcript text is escaped and never interpreted as markup', () => {
  const x = structuredClone(sampleMeeting);
  x.turns[0].text='<script>untrusted-text</script>';
  assert.match(meetingPanel(x),/&lt;script&gt;untrusted-text&lt;\/script&gt;/);
  assert.doesNotMatch(meetingPanel(x),/<script>/);
});
test('the transcript opens only when an evidence link is explicitly chosen', () => {
  let click, focused = false, open = false, prevented = false, scrolled = false;
  const detail = {set open(v){open=v;}};
  const target = {focus(){focused=true;},scrollIntoView(){scrolled=true;}};
  const link = {getAttribute(){return '#meeting-turn-example';},hasAttribute(){return true;},addEventListener(_,f){click=f;}};
  mountMeetingLinks({getElementById:id=>id==='meeting-transcript'?detail:target,querySelectorAll:()=>[link]});
  assert.equal(open,false);
  click({preventDefault(){prevented=true;}});
  assert.ok(open && focused && prevented && scrolled);
});
