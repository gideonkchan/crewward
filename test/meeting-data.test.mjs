import assert from 'node:assert/strict';
import {test} from 'node:test';
import {sampleMeeting, validateMeeting} from '../site/meeting-data.mjs';

const fixture = () => structuredClone(sampleMeeting);
test('fictional meeting carries all four closeout states without treating a handoff as done', () => {
  const result = validateMeeting(fixture());
  assert.deepEqual(new Set(result.outcomes.map(item => item.status)),
    new Set(['decided', 'accepted', 'pending', 'owner-decision']));
  assert.match(result.outcomes.find(item => item.status === 'accepted').detail, /No check has been reported/);
});
test('an assignment or an acknowledgement from another participant is not acceptance', () => {
  const a = fixture();
  a.outcomes.find(item => item.status === 'accepted').turnIds = ['qa-request'];
  assert.throws(() => validateMeeting(a), /named owner/);
  const b = fixture();
  b.turns.find(turn => turn.kind === 'acceptance').speakerId = 'chair';
  assert.throws(() => validateMeeting(b), /named owner/);
  const c = fixture();
  c.outcomes.find(item => item.status === 'pending').status = 'accepted';
  assert.throws(() => validateMeeting(c), /named owner/);
});
test('an acknowledgement cannot be borrowed from a different decision', () => {
  const copy = fixture();
  copy.outcomes.find(item => item.status === 'pending').turnIds = ['qa-acceptance'];
  assert.throws(() => validateMeeting(copy), /same outcome/);
});
test('deadline alone does not create an owner decision', () => {
  const copy = fixture();
  copy.turns.find(turn => turn.kind === 'owner-request').kind = 'assignment';
  assert.throws(() => validateMeeting(copy), /explicit request/);
});
test('rejects unsafe and duplicate IDs, unknown owners, impossible dates and reordered transcript', () => {
  for (const mutate of [
    copy => {copy.outcomes[0].id = 'dot#hash';},
    copy => {copy.turns[1].id = copy.turns[0].id;},
    copy => {copy.outcomes[0].ownerId = 'missing';},
    copy => {copy.endAt = '2026-02-31T16:15:00Z';},
    copy => {copy.turns.reverse();},
    copy => {copy.turns[0].at = '2026-12-15T17:00:00Z';},
    copy => {copy.fixtureMode = false;}
  ]) {
    const copy = fixture();
    mutate(copy);
    assert.throws(() => validateMeeting(copy), /Invalid sample meeting/);
  }
});
