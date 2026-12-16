import test from 'node:test';
import assert from 'node:assert/strict';
import { createGithubEvidenceSource } from '../private-pilot/github-source.mjs';

const branch = 'build/phase-0-1a';
const repository = 'midasappai/midas';
const head = 'a'.repeat(40);
const now = () => Date.parse('2026-12-16T08:00:00Z');
const token = 'synthetic_test_token';
function setup({ move = false, missing = false, forbidden = false, old = false, redirect = false, oversize = false } = {}) {
  const calls = [];
  let heads = 0;
  const read = createGithubEvidenceSource({ token, now, fetcher: async (url, opts) => {
    calls.push({ url, opts });
    const path = new URL(url).pathname;
    if (path.includes('/git/ref/')) {
      const sha = ++heads === 2 && move ? 'b'.repeat(40) : head;
      return Response.json({ ref: 'refs/heads/' + branch, object: { type: 'commit', sha } });
    }
    if (oversize) return new Response(' '.repeat(530000));
    if (redirect) return new Response(null, { status: 302, headers: { location: 'https://example.invalid/' } });
    const wf = path.match(/\/workflows\/(\d+)\/runs$/)?.[1];
    if (!wf) throw new Error('Unexpected provider path');
    if (forbidden && wf === '434414475') return new Response(null, { status: 403 });
    if (missing && wf === '434414475') return Response.json({total_count:0,workflow_runs:[]});
    return Response.json({ workflow_runs: [{
      id: Number(wf), workflow_id: Number(wf), head_sha: old ? 'b'.repeat(40) : head, head_branch: branch,
      run_attempt: 1, repository: { full_name: repository }, event: 'schedule', status: 'completed',
      conclusion: 'success', updated_at: '2026-12-16T07:00:00Z', title: 'Do not expose this', html_url: 'ignored',
    }] });
  } });
  return { read, calls };
}

test('fixed read-only metadata requests; no foreign links, titles, credentials or proof claims', async () => {
  const { read, calls } = setup();
  const result = await read();
  assert.equal(result.state, 'connected');
  assert.equal(result.observedAt, '2026-12-16T08:00:00.000Z');
  assert.equal(result.rows.length, 2);
  assert.deepEqual(result.lanes.map(lane => lane.state), ['observed', 'observed']);
  assert.ok(result.rows.every(r => r.status === 'Finished without proof'));
  assert.ok(result.rows.every(r => /^https:\/\/github\.com\/midasappai\/midas\/actions\/runs\/\d+$/.test(r.url)));
  assert.ok(result.rows.every(r => Object.keys(r).sort().join(',') === 'label,status,updatedAt,url'));
  assert.doesNotMatch(JSON.stringify(result), /synthetic_test_token|Do not expose/);
  assert.equal(calls.length, 4);
  for (const { url, opts } of calls) {
    assert.ok(url.startsWith('https://api.github.com/repos/midasappai/midas/'));
    assert.equal(opts.method, 'GET');
    if (url.includes('/runs?')) assert.equal(new URL(url).searchParams.get('head_sha'), head);
    assert.equal(opts.redirect, 'error');
    assert.equal(opts.headers.authorization, 'Bearer ' + token);
  }
});

test('missing or malformed credential makes no provider request', async () => {
  for (const value of ['', 'a\nb', undefined]) {
    const r = await createGithubEvidenceSource({ token: value, now, fetcher: () => assert.fail('Unexpected request') })();
    assert.equal(r.state, 'not_configured');
    assert.deepEqual(r.rows, []);
  }
});

for (const mode of ['move', 'old', 'redirect', 'oversize']) {
  test(mode + ': reports no current rows when coverage cannot be verified', async () => {
    const { read, calls } = setup({ [mode]: true });
    const r = await read();
    assert.equal(r.state, 'unavailable');
    assert.deepEqual(r.rows, []);
    assert.ok(calls.length <= 4);
    assert.ok(calls.every(({ url }) => new URL(url).hostname === 'api.github.com'));
  });
}

for (const [mode, expected] of [['missing','missing'],['forbidden','unavailable']]) {
  test(mode + ': stable verification retains the other exact-head lane', async () => {
    const {read,calls} = setup({[mode]:true});
    const r = await read();
    assert.equal(r.state,'partial');
    assert.deepEqual(r.rows.map(row => row.label),['Nightly CI']);
    assert.deepEqual(r.lanes,[{label:'Nightly CI',state:'observed'},{label:'Post-merge CI',state:expected}]);
    assert.equal(calls.length,4);
  });

  test(mode + ' plus revision movement discards otherwise valid evidence', async () => {
    const {read} = setup({move:true,[mode]:true});
    const r = await read();
    assert.equal(r.state,'unavailable');
    assert.deepEqual(r.rows,[]);
    assert.deepEqual(r.lanes.map(lane => lane.state),['unavailable','unavailable']);
  });
}
