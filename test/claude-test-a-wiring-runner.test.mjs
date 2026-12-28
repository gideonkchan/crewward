import test from 'node:test';
import assert from 'node:assert/strict';
import * as core from '../server/claude-test-a-offline.mjs';
import * as worker from '../server/claude-test-a-worker.mjs';
import {createQuestionProvider} from '../server/claude-test-a-provider.mjs';
import * as composition from '../server/claude-test-a-composition.mjs';
import * as entryCore from '../server/claude-test-a-entry-core.mjs';
import {runTests as offline} from './claude-test-a-offline.test.mjs';
import {runTests as wiring} from './claude-test-a-worker.test.mjs';
import {runTests as provider} from './claude-test-a-provider.test.mjs';
import {runTests as compose} from './claude-test-a-composition.test.mjs';
import {runTests as entry} from './claude-test-a-entry-core.test.mjs';

const execute=(name,count,fn,input)=>test(name,async t=>{
  const results=await fn(input);
  assert.equal(results.length,count);
  for(const result of results)await t.test(result.name,()=>assert.equal(result.passed,true,result.error));
});
execute('offline v3 fixture actually executes',22,offline,core);
execute('HTTP/SQLite v3 fixture actually executes',11,wiring,{...worker,...core});
execute('fixed routine typed-question fixture actually executes',19,provider,createQuestionProvider);
execute('composition asset fixture actually executes',3,compose,composition);
execute('entry-core fixture actually executes',9,entry,{...entryCore,...core});
