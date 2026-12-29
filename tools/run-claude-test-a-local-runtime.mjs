// LOCAL TEST ONLY: no credentials, no provider traffic or deployment.
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {runExactLocalRuntimeTests} from '../local-test/claude-test-a-entry-runtime.mjs';
const bundlePath=fileURLToPath(new URL('../.crewward-test/claude-test-a-local-worker.mjs',import.meta.url));
const outcomes=await runExactLocalRuntimeTests({bundlePath});
assert.equal(outcomes.length,46);
const safeError=value=>String(value??'no detail').replace(/sk-ant-oat01-[A-Za-z0-9_-]+/g,'[redacted-token]').replace(/Bearer\s+[^\s]+/gi,'Bearer [redacted]').replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g,'[redacted-jwt]').slice(0,300);
for(const result of outcomes)console.log((result.passed?'PASS ':'FAIL ')+result.name+(result.passed?'':' · '+safeError(result.error)));
assert.equal(outcomes.every(x=>x.passed),true,'at least one local runtime fixture failed');
