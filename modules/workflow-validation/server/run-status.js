const { RUN_STATUS_INDEX, readAll } = require('./opensearch');

const STALE_AFTER_MS = 120_000;
const statuses = new Set(['waiting', 'running', 'finished', 'interrupted']);
const fields = ['telemetry_suite', 'invocation_id', 'status', 'started_at', 'updated_at'];
const runKey = (suite, invocationId) => JSON.stringify([suite, invocationId]);

function parseStatus(doc) {
  if (!statuses.has(doc?.status) || !Number.isFinite(Date.parse(doc.started_at)) || !Number.isFinite(Date.parse(doc.updated_at))) return null;
  return { state: doc.status, startedAt: doc.started_at, updatedAt: doc.updated_at };
}

function currentRunStatus(status, now = Date.now()) {
  if ((status?.state === 'waiting' || status?.state === 'running') && now - Date.parse(status.updatedAt) >= STALE_AFTER_MS) {
    return { ...status, state: 'unknown' };
  }
  return status;
}

async function mergeRunStatuses(rows, search, isClosed) {
  let documents;
  try {
    documents = await readAll(search, RUN_STATUS_INDEX, { _source: fields,
      sort: [{ telemetry_suite: 'asc' }, { invocation_id: 'asc' }] }, isClosed);
  } catch { return rows; }

  const byRun = new Map(rows.map(row => [runKey(row.suite, row.invocationId), row]));
  for (const doc of documents) {
    const { telemetry_suite: suite, invocation_id: invocationId } = doc;
    const runStatus = parseStatus(doc);
    if (!runStatus || typeof suite !== 'string' || !suite || typeof invocationId !== 'string' || !invocationId) continue;
    const key = runKey(suite, invocationId);
    const row = byRun.get(key) ?? { suite, invocationId, timestamp: null, rhoaiVersion: null, hasExecutions: false };
    byRun.set(key, { ...row, runStatus });
  }
  return [...byRun.values()];
}

async function readRunStatus(suite, invocationId, search) {
  try {
    const result = await search(RUN_STATUS_INDEX, { size: 1, _source: fields, query: { bool: { filter: [
      { term: { telemetry_suite: suite } }, { term: { invocation_id: invocationId } }
    ] } } });
    if (result.timed_out || result._shards?.failed) return null;
    return currentRunStatus(parseStatus(result.hits?.hits?.[0]?._source));
  } catch { return null; }
}

module.exports = { currentRunStatus, mergeRunStatuses, readRunStatus };
