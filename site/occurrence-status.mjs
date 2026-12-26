// Inputs are normalized by the caller after source authentication and scope matching.
// Do not pass raw GitHub comments or browser-submitted flags to this classifier.
const output = (state, source = null, observedAt = null) => ({state, source, observedAt});
const identifier = x => typeof x === 'string' && x.length > 0 && x.length <= 200 && !/\s/.test(x);
const epoch = x => Number.isSafeInteger(x) && x >= 0;
const untrustedKinds = new Set(['schedule', 'assignment', 'pull-request']);
const signalKinds = new Set(['run-receipt', 'operator-report', 'dependency-check']);

export function classifyOccurrence({workId, occurrenceId, currentRunId, observations, now, maxAgeMs} = {}) {
  const unknown = () => output('unknown');
  if (!identifier(workId) || !identifier(occurrenceId) || !epoch(now) ||
      !Number.isSafeInteger(maxAgeMs) || maxAgeMs <= 0 || !Array.isArray(observations) ||
      currentRunId != null && !identifier(currentRunId)) return unknown();

  const runtime = [], planning = [];
  for (const record of observations) {
    if (!record || record.workId !== workId || record.occurrenceId !== occurrenceId) continue;
    if (untrustedKinds.has(record.kind) || !signalKinds.has(record.kind)) continue;
    if (record.kind === 'run-receipt' && (!currentRunId || record.runId !== currentRunId)) continue;
    if (record.kind === 'operator-report' &&
        ((currentRunId && record.runId !== currentRunId) ||
         (record.runId != null && !identifier(record.runId)))) continue;

    const time = record.observedAt;
    if (!epoch(time) || time > now) return unknown();
    let state;
    if (record.kind === 'dependency-check') {
      state = record.result === 'clear' ? 'ready' : record.result === 'blocked' ? 'waiting' : 'unknown';
    } else {
      // A schedule date cannot stand in for startedAt. Completion must occur after start.
      const started = epoch(record.startedAt) && record.startedAt <= time;
      state = started && record.result === 'running' ? 'running' :
        started && record.result === 'done' && epoch(record.completedAt) &&
        record.startedAt <= record.completedAt && record.completedAt <= time ? 'done' : 'unknown';
    }
    (record.kind === 'dependency-check' ? planning : runtime).push({state, source:record.kind, observedAt:time});
  }

  // Planning evidence never fills a hole in runtime observability.
  const rows = runtime.length ? runtime : planning;
  let latest = null;
  for (const row of rows) {
    if (!latest || row.observedAt > latest.observedAt) latest = row;
  }
  if (!latest || now - latest.observedAt >= maxAgeMs || latest.state === 'unknown' ||
      rows.some(row => row.observedAt === latest.observedAt && row.state !== latest.state)) return unknown();
  if (latest.state === 'running' && rows.some(row => row.state === 'done')) return unknown();

  // Matching evidence at the same time should not make the source depend on array order.
  const receipt = rows.find(row => row.observedAt === latest.observedAt && row.source === 'run-receipt');
  return receipt ?? latest;
}
