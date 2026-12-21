const express = require('express');
const { Octokit } = require('@octokit/rest');
const githubAppToken = require('../../../../shared/server/github-app-token');
const { GitHubEvidenceError, fetchSnapshot } = require('./github-fetch');
const { REPORTS_KEY, LAST_ERROR_KEY, readSnapshot, readSummary, readDetail, validRepoKey } = require('./storage');

const FETCH_TIMEOUT_MS = 240_000;
const COOLDOWN_MS = 5 * 60_000;

/**
 * @openapi
 * /api/modules/system-health/component-build-release-check/summary:
 *   get:
 *     summary: Read the Discovered component build release workflows and recent check outcomes
 *     tags: [System Health - Component Build Release Check]
 *     responses:
 *       200:
 *         description: Component coverage, recent PR attempts, and last successful refresh
 *       401:
 *         description: Authentication required
 *       403:
 *         description: Missing System Health read scope
 * /api/modules/system-health/component-build-release-check/repos/{repoKey}:
 *   get:
 *     summary: Read workflow, attempt, job, step, and artifact evidence for one discovered repository
 *     tags: [System Health - Component Build Release Check]
 *     parameters:
 *       - { in: path, name: repoKey, required: true, schema: { type: string }, description: Repository key in owner--repo form }
 *     responses:
 *       200:
 *         description: Bounded workflow and evidence history
 *       400:
 *         description: Invalid repository key
 *       404:
 *         description: Repository not in the discovered inventory
 * /api/modules/system-health/component-build-release-check/refresh:
 *   post:
 *     summary: Refresh the discovered workflow evidence from GitHub Actions (admin only)
 *     tags: [System Health - Component Build Release Check]
 *     responses:
 *       200:
 *         description: Refresh succeeded or was skipped (demo or already in progress)
 *       403:
 *         description: Admin access and System Health write scope required
 *       429:
 *         description: Manual refresh cooldown active
 *       502:
 *         description: Refresh failed; the last successful snapshot remains available
 */
module.exports = function registerComponentBuildReleaseCheck(router, context) {
  const { storage, requireAuth, requireAdmin, requireScope } = context;
  let fetching = false;
  let lastSuccess = null;

  async function refresh({ manual = false } = {}) {
    if (process.env.DEMO_MODE === 'true') return { status: 'skipped', message: 'Refresh disabled in demo mode.' };
    if (fetching) return { status: 'skipped', message: 'Refresh already in progress.' };
    const remaining = lastSuccess === null ? 0 : lastSuccess + COOLDOWN_MS - Date.now();
    if (manual && remaining > 0) return { status: 'cooldown', retryAfter: Math.ceil(remaining / 1000) };

    fetching = true;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('GitHub Actions refresh timed out.')), FETCH_TIMEOUT_MS);
    try {
      const token = githubAppToken.getTokenSync() || context.secrets?.GITHUB_TOKEN;
      if (!token) return { status: 'skipped', message: 'No GitHub App token or GITHUB_TOKEN configured.' };
      const octokit = new Octokit({ auth: token, log: { debug() {}, info() {}, warn() {}, error() {} }, request: { signal: controller.signal } });
      const snapshot = await fetchSnapshot(octokit, controller.signal, await readSnapshot(storage));
      controller.signal.throwIfAborted();
      // Commit point: an in-flight storage write cannot be cancelled. Keep the
      // shared lock until it settles, even if the platform deadline fires.
      clearTimeout(timer);
      await storage.writeToStorage(REPORTS_KEY, snapshot);
      lastSuccess = Date.now();
      return { status: 'success', lastSyncedAt: snapshot.lastSyncedAt };
    } catch (error) {
      const message = controller.signal.aborted
        ? 'GitHub Actions refresh timed out.'
        : error instanceof GitHubEvidenceError ? error.message : 'Could not refresh component build release check evidence.';
      try {
        await storage.writeToStorage(LAST_ERROR_KEY, { at: new Date().toISOString(), message });
      } catch {
        console.warn('[component-build-release-check] Could not save refresh error');
      }
      return { status: 'error', message };
    } finally {
      clearTimeout(timer);
      fetching = false;
    }
  }

  const child = express.Router();
  child.get('/summary', requireAuth, requireScope('system-health:read'), async (req, res) => {
    res.json(await readSummary(storage));
  });
  child.get('/repos/:repoKey', requireAuth, requireScope('system-health:read'), async (req, res) => {
    const { repoKey } = req.params;
    if (!validRepoKey(repoKey)) return res.status(400).json({ error: 'Invalid repository key. Expected owner--repo.' });
    const detail = await readDetail(storage, repoKey);
    if (!detail) return res.status(404).json({ error: 'Repository not in the discovered inventory.' });
    res.json(detail);
  });
  child.post('/refresh', requireAdmin, requireScope('system-health:write'), async (req, res) => {
    const result = await refresh({ manual: true });
    if (result.status === 'cooldown') {
      return res.set('Retry-After', String(result.retryAfter)).status(429)
        .json({ ...result, error: `Refresh cooldown: try again in ${result.retryAfter}s.` });
    }
    if (result.status === 'error') return res.status(502).json({ ...result, error: result.message });
    res.json(result);
  });
  router.use('/component-build-release-check', child);

  context.registerRefresh?.('component-build-release-check', {
    order: 83,
    cadence: '1h',
    timeout: FETCH_TIMEOUT_MS + 5000,
    description: 'Discovers and fetches component build release checks from GitHub Actions.',
    handler: async function () {
      const result = await refresh();
      if (result.status === 'skipped') return new context.RefreshSkip(result.message);
      if (result.status === 'error') throw new Error(result.message);
      return result;
    }
  });
};
