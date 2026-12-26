import test from 'node:test';
import assert from 'node:assert/strict';
import {makeManagerQuestion} from '../site/manager-question.mjs';

test('includes an evidence link only when deliberately selected and plainly addressable',()=>{
  const options={question:'  Who reviews this? ',taskTitle:'Task title',taskKey:'T12',evidenceUrl:'https://example.test/path'};
  assert.equal(makeManagerQuestion(options),'Task: Task title\nTask ID: T12\nQuestion for Codex Manager: Who reviews this?');
  assert.match(makeManagerQuestion({...options,includeEvidence:true}),/Unverified evidence link: https:\/\/example.test\/path/);
  for(const evidenceUrl of ['https://example.test/path?q=a','https://example.test/path#part','http://example.test','https://name:pass@example.test','javascript:alert(1)']){
    assert.doesNotMatch(makeManagerQuestion({...options,includeEvidence:true,evidenceUrl}),/Unverified evidence link/);
  }
  assert.equal(makeManagerQuestion({...options,question:''}),null);
  assert.equal(makeManagerQuestion({...options,question:'x'.repeat(601)}),null);
});
