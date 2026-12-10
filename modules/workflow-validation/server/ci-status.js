const { EnvHttpProxyAgent, fetch: gitlabFetch } = require('undici');

const JOB_URL = 'https://gitlab.cee.redhat.com/workflow-validation/rhoai-customer-workflows/-/jobs/';
const PROJECT_ID = 387270;
const JOB_API = `https://gitlab.cee.redhat.com/api/v4/projects/${PROJECT_ID}/jobs/`;
const JOB_ID = /^[1-9]\d{0,15}$/;
const STATES = new Set(['running', 'success', 'failed', 'canceled']);
const CACHE_MS = 10_000;
const CACHE_LIMIT = 200;
const TRACE_TAIL_BYTES = 65_536;
const GITLAB_REQUEST_TIMEOUT_MS = 4_000;
const RCA_COMPLETION_LINE = '[workflow-reporter] RCA agent completed';

async function hasCompletionTag(fetchImpl, jobId, options, signal) {
  try {
    const response = await fetchImpl(`${JOB_API}${jobId}/trace`, {
      ...options,
      headers: { ...options.headers, Accept: 'text/plain', 'Accept-Encoding': 'identity', Range: `bytes=-${TRACE_TAIL_BYTES}` },
      signal: AbortSignal.any([signal, AbortSignal.timeout(GITLAB_REQUEST_TIMEOUT_MS)])
    });
    const length = response.headers.get('Content-Length');
    const smallFullTrace = response.status === 200 && length && Number(length) <= TRACE_TAIL_BYTES;
    if (response.status !== 206 && !smallFullTrace) {
      await response.body?.cancel();
      return false;
    }
    const tag = `WFV_CI_COMPLETE job=${jobId}`;
    const trace = await response.text();
    // GitLab identifies timestamped stdout with a stream prefix such as 01O.
    return trace.split(/\r?\n/).some(line => {
      const message = line.replace(/^\d{4}-\d{2}-\d{2}T\S+Z \d{2}O /, '');
      return message === tag || message === RCA_COMPLETION_LINE;
    });
  } catch {
    return false;
  }
}

function ciJobReference(announcement) {
  const id = announcement?.ci_job_id;
  const pipelineId = announcement?.ci_pipeline_id;
  if (typeof id !== 'string' || !JOB_ID.test(id) || typeof pipelineId !== 'string' || !JOB_ID.test(pipelineId)) return null;
  const url = `${JOB_URL}${id}`;
  return announcement.ci_job_url === url ? { id, pipelineId, url } : null;
}

function createCiStatusLookup(getToken, fetchImpl = gitlabFetch) {
  const cache = new Map();
  const latestRequests = new Map();
  let dispatcher;

  return async function lookup(job, { refresh, signal }) {
    const fallback = { state: 'unknown', url: job.url };
    const token = getToken();
    if (!token || signal.aborted) return fallback;

    const key = `${job.pipelineId}/${job.id}`;
    const cached = cache.get(key);
    if (!refresh && cached?.expiresAt > Date.now()) return cached.status;

    const request = Symbol();
    latestRequests.set(key, request);
    try {
      const options = {
        headers: { 'PRIVATE-TOKEN': token, Accept: 'application/json' },
        dispatcher: dispatcher ??= new EnvHttpProxyAgent(),
        redirect: 'error'
      };
      const response = await fetchImpl(`${JOB_API}${job.id}`, {
        ...options,
        signal: AbortSignal.any([signal, AbortSignal.timeout(GITLAB_REQUEST_TIMEOUT_MS)])
      });
      if (!response.ok) {
        await response.body?.cancel();
        return fallback;
      }
      const result = await response.json();
      if (String(result.id) !== job.id || String(result.pipeline?.id) !== job.pipelineId
          || result.pipeline?.project_id !== PROJECT_ID || !STATES.has(result.status)) return fallback;

      const completed = result.status === 'failed' && await hasCompletionTag(fetchImpl, job.id, options, signal);
      const status = { state: completed ? 'completed' : result.status, url: job.url };
      if (latestRequests.get(key) !== request) {
        const newer = cache.get(key);
        return newer?.expiresAt > Date.now() ? newer.status : status;
      }
      cache.delete(key);
      cache.set(key, { status, expiresAt: Date.now() + CACHE_MS });
      if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
      return status;
    } catch {
      return fallback;
    } finally {
      if (latestRequests.get(key) === request) latestRequests.delete(key);
    }
  };
}

module.exports = { ciJobReference, createCiStatusLookup };
