const { EnvHttpProxyAgent, fetch } = require('undici');

const REPORT_URL = 'https://workflow-validation-insights-91b4f9.pages.redhat.com/';
const CACHE_KEY = 'workflow-validation-report-cache/report.json';
const SEED_KEY = 'workflow-validation-report/report.json';
const REFRESH_MS = 60 * 60 * 1000;
const RETRY_MS = 5 * 60 * 1000;
const MAX_REPORT_BYTES = 5 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 8000;

function isGraph(graph) {
  return Array.isArray(graph?.nodes) && Array.isArray(graph?.edges);
}

function parseGraph(html) {
  // The Pages build writes a JSON literal into its own script element.
  const script = html.match(/<script>\s*const GRAPH_DATA\s*=\s*([\s\S]*?);\s*<\/script>/);
  let graph;
  if (script) {
    try {
      graph = JSON.parse(script[1]);
    } catch {
      throw new Error('The published Insights report contains invalid graph JSON');
    }
  }
  if (!isGraph(graph)) throw new Error('The published Insights report does not contain a graph');
  return graph;
}

async function downloadSnapshot(fetchImpl, dispatcher, etag) {
  const headers = { Accept: 'text/html' };
  if (etag) headers['If-None-Match'] = etag;
  const response = await fetchImpl(REPORT_URL, {
    headers,
    dispatcher,
    redirect: 'error',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  });
  if (response.status === 304 && etag) return null;
  const contentType = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  const length = Number(response.headers.get('content-length'));
  if (!response.ok || contentType !== 'text/html' || !response.body || length > MAX_REPORT_BYTES) {
    await response.body?.cancel();
    throw new Error(`Unexpected response from Workflow Validation Insights (HTTP ${response.status})`);
  }

  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > MAX_REPORT_BYTES) throw new Error('The published Insights report exceeds the size limit');
    chunks.push(chunk);
  }
  const graph = parseGraph(Buffer.concat(chunks, size).toString('utf8'));
  return { graph, etag: response.headers.get('etag') };
}

function createInsightsData({ readFromStorage, writeToStorage, fetchImpl = fetch, now = Date.now, logger = console }) {
  let dispatcher;
  let snapshot;
  let loaded;
  let updating;
  let needsSave = false;
  let nextRefreshAt = 0;

  async function readSnapshot(key) {
    try {
      const saved = await readFromStorage?.(key);
      return isGraph(saved?.graph) ? saved : null;
    } catch {
      return null;
    }
  }

  function loadSnapshot() {
    return loaded ??= (async () => {
      snapshot = (await readSnapshot(CACHE_KEY)) ?? (await readSnapshot(SEED_KEY));
    })();
  }

  async function updateSnapshot() {
    await loadSnapshot();
    dispatcher ??= new EnvHttpProxyAgent();
    const updated = await downloadSnapshot(fetchImpl, dispatcher, snapshot?.etag);
    if (updated) {
      snapshot = updated;
      needsSave = true;
    }
    if (needsSave) {
      await writeToStorage?.(CACHE_KEY, snapshot);
      needsSave = false;
    }
    nextRefreshAt = now() + REFRESH_MS;
    return { status: 'success' };
  }

  function refresh() {
    return updating ??= updateSnapshot().catch(error => {
      nextRefreshAt = now() + RETRY_MS;
      logger.warn('[workflow-validation] Customers report refresh failed:', error.message, error.cause?.code || '');
      throw error;
    }).finally(() => { updating = null; });
  }

  async function getGraph() {
    await loadSnapshot();
    if (now() >= nextRefreshAt) {
      const pending = refresh().catch(() => { /* Keep the last successful report. */ });
      if (!snapshot) await pending;
    }
    return snapshot?.graph;
  }

  return { getGraph, refresh };
}

module.exports = { createInsightsData };
