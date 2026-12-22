import test from 'node:test';
import assert from 'node:assert/strict';
import {matchedUsage,measureTransport} from '../tools/mailbox-benchmark.mjs';

test('offline transport trace measures real client behavior, not modeled quota',async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:Date.parse('2026-12-22T12:00:00Z')});
  const report=await measureTransport(async ms=>{
    t.mock.timers.tick(ms);
    await new Promise(resolve=>setImmediate(resolve));
  });
  assert.deepEqual(report.crewWard.transport,{adminSignIn:1,ownerPairingFixture:1,mailboxRead:7,mailboxPost:2,mailboxClear:2});
  assert.equal(report.crewWard.mailboxHttpRequests,11);
  assert.equal(report.crewWard.actualModelInvocations,0);
  assert.equal(report.crewWard.actualQuotaDelta,null);
  assert.equal(report.directBaseline.realUsage,null);
  assert.deepEqual(report.crewWard.visibilityPerTurn.map(row=>[row.directFixtureReplyMs,row.crewVisibleReplyMs,
    row.addedVisibilityMs,row.mailboxReads]),[[20000,24000,4000,3],[20000,24000,4000,3]]);
  assert.deepEqual(report.idle,{emptyForegroundReadsIn60s:0,answeredUnclearedForegroundReadsIn60s:4,
    hiddenPendingReadsIn60s:0,visibleResumeReads:1});
  assert.deepEqual(report.safety.deliberateRetry,{automaticPosts:0,totalPosts:2,
    matchingIdempotencyTuple:true,fixtureAcceptedUniqueAsks:1});
  assert.deepEqual(report.safety.lostAcknowledgement,{additionalPosts:0,fixtureAcceptedUniqueAsks:1,questionHidden:true});
  assert.deepEqual(report.safety.localExpiry,{additionalRequests:0,signInShown:false,reconfirmShown:true,privateViewHidden:true});
  assert.doesNotMatch(JSON.stringify(report),/synthetic\.fixture|benchmark-receipt|Synthetic first question|Synthetic reply/);
});

test('rounded meter snapshots cannot certify small overhead when resolution is inadequate',()=>{
  assert.deepEqual(matchedUsage({directStart:80,directEnd:80,crewStart:80,crewEnd:80,meterStep:1}),
    {kind:'insufficient',direct:0,crew:0});
  assert.equal(matchedUsage({directStart:80,directEnd:79,crewStart:79,crewEnd:78,meterStep:1}).kind,'insufficient');
  assert.equal(matchedUsage({directStart:80,directEnd:79,crewStart:79,crewEnd:80,meterStep:1}).kind,'insufficient');
  const uncertain=matchedUsage({directStart:80,directEnd:70,crewStart:70,crewEnd:60,meterStep:1});
  assert.equal(uncertain.pointPercent,0);
  assert.ok(uncertain.upperPercent>5);
  assert.equal(uncertain.verdict,'unresolved');
  assert.equal(matchedUsage({directStart:80,directEnd:70,crewStart:70,crewEnd:60,meterStep:.1}).verdict,
    'compatible-with-target');
  assert.equal(matchedUsage({directStart:80,directEnd:70,crewStart:70,crewEnd:58,meterStep:.1}).verdict,
    'above-target');
});
