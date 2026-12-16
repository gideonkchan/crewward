import { ownRepo, branch, lanes } from '../pilot/evidence.mjs';

const root = 'https://api.github.com/repos/' + ownRepo;
const maxBytes = 512 * 1024;
const maxRuns = 8;
const revision = /^[a-f0-9]{40}$/;
const allowedEvents = new Set(['push', 'schedule', 'workflow_dispatch']);

async function readJson(response) {
  if (!response.ok || response.redirected || !response.body ||
      Number(response.headers.get('content-length')) > maxBytes) throw Error('Unavailable response');
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0, value = '';
  try {
    for (;;) {
      const { done, value: chunk } = await reader.read();
      if (done) break;
      bytes += chunk.byteLength;
      if (bytes > maxBytes) throw Error('Response too large');
      value += decoder.decode(chunk, { stream: true });
    }
    return JSON.parse(value + decoder.decode());
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

function statusOf(run) {
  if (run.status === 'in_progress') return 'Running';
  if (['queued', 'requested', 'waiting', 'pending'].includes(run.status)) return 'Waiting';
  if (run.status !== 'completed') return null;
  if (run.conclusion === 'cancelled') return 'Cancelled';
  if (['failure', 'timed_out', 'action_required', 'startup_failure'].includes(run.conclusion)) return 'Reported failed';
  return 'Finished without proof';
}

export function createGithubEvidenceSource({ token, fetcher = fetch, now = Date.now } = {}) {
  const result = (state, rows = []) => ({ provider: 'github', state, observedAt: new Date(now()).toISOString(), rows });
  const configured = typeof token === 'string' && /^[a-zA-Z0-9_]+$/.test(token) && token.length <= 512;
  return async function read() {
    if (!configured) return result('not_configured');
    const signal = AbortSignal.timeout(5000);
    const get = async (path) => readJson(await fetcher(root + path, {
      method: 'GET', redirect: 'error', signal, cache: 'no-store',
      headers: {
        authorization: 'Bearer ' + token,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'user-agent': 'CrewWard-readonly-pilot',
      },
    }));
    const readHead = async () => {
      const data = await get('/git/ref/heads/' + branch);
      if (data?.ref !== 'refs/heads/' + branch || data.object?.type !== 'commit' ||
          typeof data.object.sha !== 'string' || !revision.test(data.object.sha)) throw Error('Unknown revision');
      return data.object.sha;
    };
    const collect = async () => {
      const head = await readHead();
      const pages = await Promise.all(Object.entries(lanes).map(async ([id, lane]) => {
        const query = new URLSearchParams({ branch, per_page: String(maxRuns) });
        if (lane.event) query.set('event', lane.event);
        const data = await get('/actions/workflows/' + id + '/runs?' + query);
        if (!Array.isArray(data?.workflow_runs) || data.workflow_runs.length > maxRuns) throw Error('Incomplete workflow');
        const rows = [];
        for (const run of data.workflow_runs) {
          if (run?.workflow_id !== Number(id) || run.repository?.full_name !== ownRepo ||
              run.head_branch !== branch || run.head_sha !== head ||
              !allowedEvents.has(run.event) || (lane.event && run.event !== lane.event) ||
              !Number.isSafeInteger(run.id) || run.id < 1 || !Number.isSafeInteger(run.run_attempt) || run.run_attempt < 1 ||
              typeof run.updated_at !== 'string' || !/^\d{4}-\d\d-\d\dT/.test(run.updated_at)) continue;
          const updated = Date.parse(run.updated_at), status = statusOf(run);
          if (!Number.isFinite(updated) || !status) continue;
          rows.push({ label: lane.label, status, updatedAt: new Date(updated).toISOString(),
            url: 'https://github.com/' + ownRepo + '/actions/runs/' + run.id });
        }
        return rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 1);
      }));
      if (head !== await readHead() || pages.some(rows => rows.length === 0)) return result('unavailable');
      return result('connected', pages.flat());
    };
    let abort;
    const deadline = new Promise((_, reject) => {
      abort = () => reject(Error('Provider timed out'));
      signal.addEventListener('abort', abort, { once: true });
    });
    try {
      return await Promise.race([collect(), deadline]);
    } catch {
      return result('unavailable');
    } finally {
      signal.removeEventListener('abort', abort);
    }
  };
}
