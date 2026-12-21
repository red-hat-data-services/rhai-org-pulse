const githubFetch = require('./github-fetch');
const { LAST_FETCH_KEY } = require('./storage');
const githubAppToken = require('../../../../shared/server/github-app-token');

let fetchInProgress = false;
let lastSuccessfulFetch = 0;
const COOLDOWN_MS = 5 * 60 * 1000;
const FETCH_TIMEOUT_MS = 10 * 60 * 1000;

let _secrets = {};

function init(secrets) {
  _secrets = secrets || {};
}

function getToken() {
  return githubAppToken.getTokenSync() || _secrets.GITHUB_TOKEN || null;
}

function getTokenSource() {
  if (githubAppToken.getTokenSync()) return 'GitHub App';
  if (_secrets.GITHUB_TOKEN) return 'GITHUB_TOKEN';
  return null;
}

async function runFetch(storage) {
  if (process.env.DEMO_MODE === 'true') {
    return { status: 'skipped', message: 'Refresh disabled in demo mode' };
  }
  if (fetchInProgress) {
    return { status: 'skipped', message: 'Fetch already in progress' };
  }

  fetchInProgress = true;
  const controller = new AbortController();
  // Don't release the lock on timeout: requests must settle and any storage
  // write already underway must finish before another refresh can start.
  const timer = setTimeout(() => {
    controller.abort(new Error('API-contract refresh timed out'));
  }, FETCH_TIMEOUT_MS);
  try {
    const token = getToken();
    if (!token) throw new Error('No GitHub App token or GITHUB_TOKEN configured.');
    const result = await githubFetch.fetchAndStore({ storage, token, signal: controller.signal });
    controller.signal.throwIfAborted();
    await storage.writeToStorage(LAST_FETCH_KEY, result);
    if (result.status === 'success') {
      lastSuccessfulFetch = Date.now();
    }
    return result;
  } catch (error) {
    console.error('[system-health/api-contracts] Fetch error: %s', error.message);
    const result = {
      status: 'error',
      message: error.message,
      timestamp: new Date().toISOString()
    };
    await storage.writeToStorage(LAST_FETCH_KEY, result);
    return result;
  } finally {
    clearTimeout(timer);
    fetchInProgress = false;
  }
}

async function manualRefresh(storage) {
  if (process.env.DEMO_MODE === 'true' || fetchInProgress) return runFetch(storage);
  const elapsed = Date.now() - lastSuccessfulFetch;
  if (lastSuccessfulFetch > 0 && elapsed < COOLDOWN_MS) {
    const retryAfter = Math.ceil((COOLDOWN_MS - elapsed) / 1000);
    return { status: 'cooldown', retryAfter, httpStatus: 429 };
  }
  return runFetch(storage);
}

function isFetchInProgress() {
  return fetchInProgress;
}

module.exports = {
  FETCH_TIMEOUT_MS,
  init,
  getToken,
  getTokenSource,
  runFetch,
  manualRefresh,
  isFetchInProgress
};
