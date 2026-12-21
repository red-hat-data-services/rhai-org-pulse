const github = require('./github');
const githubAppToken = require('../../../../shared/server/github-app-token');

const REPORTS_KEY = 'system-health/kube-linter/reports.json';
const LAST_FETCH_KEY = 'system-health/kube-linter/last-fetch.json';
const FETCH_TIMEOUT_MS = 5 * 60 * 1000;
const COOLDOWN_MS = 5 * 60 * 1000;

function createScheduler(context, collect = github.collect) {
  const { storage } = context;
  let busy = false;
  let lastSuccess = null;

  async function run({ manual = false } = {}) {
    if (process.env.DEMO_MODE === 'true') return { status: 'skipped', message: 'Refresh disabled in demo mode' };
    if (busy) return { status: 'skipped', message: 'Kube-linter refresh already in progress' };
    const elapsed = Date.now() - lastSuccess;
    if (manual && lastSuccess !== null && elapsed < COOLDOWN_MS) {
      return { status: 'cooldown', retryAfter: Math.ceil((COOLDOWN_MS - elapsed) / 1000) };
    }

    busy = true;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    let result;
    try {
      try {
        // Check the App even when there is no PAT-backed platform secret.
        const token = githubAppToken.getTokenSync() || context.secrets?.GITHUB_TOKEN;
        if (!token) {
          result = { status: 'error', message: 'GitHub credentials are not configured' };
        } else {
          const previous = await storage.readFromStorage(REPORTS_KEY);
          signal.throwIfAborted();
          const snapshot = await collect({ client: github.createClient(token, signal), previous, signal });
          signal.throwIfAborted();
          // Do not race this write against the timeout. A second refresh cannot
          // start until any write already under way has settled.
          await storage.writeToStorage(REPORTS_KEY, snapshot);
          result = snapshot.repositories.length ? { status: 'success' }
            : { status: 'skipped', message: 'No matching active kube-linter workflows in the discovery scope' };
        }
      } catch (error) {
        const code = Number.isInteger(error.status) ? ` (HTTP ${error.status})` : '';
        result = {
          status: 'error',
          message: signal.aborted ? 'Kube-linter refresh timed out' : `Could not refresh kube-linter evidence${code}`
        };
      }
      result.timestamp = new Date().toISOString();
      await storage.writeToStorage(LAST_FETCH_KEY, result);
      if (result.status === 'success') lastSuccess = Date.now();
      return result;
    } finally {
      clearTimeout(timer);
      busy = false;
    }
  }

  return { run };
}

module.exports = { REPORTS_KEY, LAST_FETCH_KEY, FETCH_TIMEOUT_MS, createScheduler };
