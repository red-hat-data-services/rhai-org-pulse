const { computeTotals, buildRecentFailures } = require('./transform');

const REPORTS_KEY = 'system-health/api-contracts/reports.json';
const DISCOVERY_KEY = 'system-health/api-contracts/discovery.json';
const LAST_FETCH_KEY = 'system-health/api-contracts/last-fetch.json';

const POISONED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function emptyReports() {
  return { lastSyncedAt: null, generatedAt: null, org: null, repoCount: 0, repos: {} };
}

async function readReports(readFromStorage) {
  const data = await readFromStorage(REPORTS_KEY);
  if (!data || typeof data !== 'object' || !data.repos || typeof data.repos !== 'object') {
    return emptyReports();
  }
  return data;
}

async function writeReports(writeToStorage, data) {
  await writeToStorage(REPORTS_KEY, data);
}

async function readDiscovery(readFromStorage) {
  const data = await readFromStorage(DISCOVERY_KEY);
  if (!data || typeof data !== 'object' || !Array.isArray(data.repos)) return null;
  return data;
}

async function writeDiscovery(writeToStorage, data) {
  await writeToStorage(DISCOVERY_KEY, data);
}

function repoKeyFromSlug(slug) {
  return String(slug || '').replace('/', '--');
}

function isValidRepoKey(repoKey) {
  if (typeof repoKey !== 'string') return false;
  // Check the delimiter separately: hyphens are also valid inside a name.
  const separator = repoKey.indexOf('--');
  return separator > 0 && separator + 2 < repoKey.length && !/[^a-zA-Z0-9._-]/.test(repoKey);
}

function slugFromRepoKey(repoKey) {
  if (!isValidRepoKey(repoKey)) return null;
  const separator = String(repoKey).indexOf('--');
  return `${repoKey.slice(0, separator)}/${repoKey.slice(separator + 2)}`;
}

function repoEntries(data) {
  return Object.entries(data.repos || {})
    .filter(([key, entry]) => !POISONED_KEYS.has(key) && entry && typeof entry === 'object' && entry.repo)
    .map(([key, entry]) => ({ key, entry }));
}

function repoListProjection(entry) {
  return {
    id: repoKeyFromSlug(entry.repo),
    repo: entry.repo,
    name: entry.name || entry.repo.split('/').pop(),
    url: entry.url || `https://github.com/${entry.repo}`,
    status: entry.status || 'no-runs',
    kinds: Array.isArray(entry.kinds) ? entry.kinds : [],
    workflowCount: entry.workflowCount || 0,
    checkCount: entry.checkCount || 0,
    passedChecks: entry.passedChecks || 0,
    failedChecks: entry.failedChecks || 0,
    pendingChecks: entry.pendingChecks || 0,
    neutralChecks: entry.neutralChecks || 0,
    reportCount: entry.reportCount || 0,
    breakingFindings: entry.breakingFindings || 0,
    warningCount: entry.warningCount || 0,
    validationFindings: entry.validationFindings || 0,
    latestRunAt: entry.latestRunAt || null,
    latestResultAt: entry.latestResultAt || null,
    stale: Boolean(entry.stale)
  };
}

function getSummaryProjection(data) {
  const entries = repoEntries(data);
  const repos = entries.map(({ entry }) => entry);
  const list = entries
    .map(({ entry }) => repoListProjection(entry))
    .sort((a, b) => a.name.localeCompare(b.name));

  return {
    lastSyncedAt: data.lastSyncedAt || null,
    generatedAt: data.generatedAt || null,
    org: data.org || null,
    discovery: data.discovery || null,
    repoCount: data.repoCount ?? repos.length,
    totals: computeTotals(repos),
    repos: list,
    recentFailures: buildRecentFailures(repos)
  };
}

function getRepoDetail(data, repoKey) {
  if (POISONED_KEYS.has(repoKey)) return null;
  const entry = data.repos?.[repoKey];
  if (!entry || typeof entry !== 'object') return null;
  return {
    ...entry,
    id: repoKey,
    lastSyncedAt: data.lastSyncedAt || null
  };
}

module.exports = {
  REPORTS_KEY,
  DISCOVERY_KEY,
  LAST_FETCH_KEY,
  emptyReports,
  readReports,
  writeReports,
  readDiscovery,
  writeDiscovery,
  repoKeyFromSlug,
  isValidRepoKey,
  slugFromRepoKey,
  getSummaryProjection,
  getRepoDetail
};
