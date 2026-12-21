const express = require('express');
const projection = require('./projection');
const { REPORTS_KEY, LAST_FETCH_KEY, FETCH_TIMEOUT_MS, createScheduler } = require('./scheduler');

module.exports = function registerKubeLinter(router, context) {
  const { storage, requireAuth, requireAdmin, requireScope } = context;
  const child = express.Router();
  const scheduler = createScheduler(context);

  /**
   * @openapi
   * /api/modules/system-health/kube-linter/summary:
   *   get:
   *     summary: Kube-linter inventory, recent failures and latest status by run lane
   *     tags: [System Health - Kube-linter]
   *     responses:
   *       200:
   *         description: Summary projection for default-branch pushes and pull request runs
   */
  child.get('/summary', requireAuth, requireScope('system-health:read'), async (req, res) => {
    const [snapshot, lastRefresh] = await Promise.all([
      storage.readFromStorage(REPORTS_KEY),
      storage.readFromStorage(LAST_FETCH_KEY)
    ]);
    res.json(projection.summary(snapshot, lastRefresh));
  });

  /**
   * @openapi
   * /api/modules/system-health/kube-linter/repos/{repoKey}:
   *   get:
   *     summary: Kube-linter workflows and run-level evidence for a tracked repository
   *     tags: [System Health - Kube-linter]
   *     parameters:
   *       - in: path
   *         name: repoKey
   *         required: true
   *         schema: { type: string }
   *         description: Repository key in owner--repo form
   *     responses:
   *       200:
   *         description: Bounded run and job results, separated by trigger
   *       400:
   *         description: Invalid repository key
   *       404:
   *         description: Repository not tracked
   */
  child.get('/repos/:repoKey', requireAuth, requireScope('system-health:read'), async (req, res) => {
    const { repoKey } = req.params;
    if (!projection.isRepoKey(repoKey)) return res.status(400).json({ error: 'Invalid repository key. Expected opendatahub-io--repo.' });
    const [snapshot, lastRefresh] = await Promise.all([
      storage.readFromStorage(REPORTS_KEY), storage.readFromStorage(LAST_FETCH_KEY)
    ]);
    const detail = projection.detail(snapshot, lastRefresh, repoKey);
    if (!detail) return res.status(404).json({ error: 'Repository is not tracked by Kube-linter.' });
    res.json(detail);
  });

  /**
   * @openapi
   * /api/modules/system-health/kube-linter/refresh:
   *   post:
   *     summary: Refresh kube-linter results from GitHub (admin only)
   *     tags: [System Health - Kube-linter]
   *     responses:
   *       200:
   *         description: Refresh succeeded, skipped, or failed upstream; see response status
   *       429:
   *         description: Manual refresh cooldown active
   *       500:
   *         description: Refresh status could not be persisted
   */
  child.post('/refresh', requireAdmin, requireScope('system-health:write'), async (req, res) => {
    try {
      const result = await scheduler.run({ manual: true });
      if (result.status === 'cooldown') res.set('Retry-After', String(result.retryAfter)).status(429);
      res.json(result);
    } catch {
      res.status(500).json({ status: 'error', message: 'Could not save kube-linter refresh status' });
    }
  });

  router.use('/kube-linter', child);
  context.registerRefresh?.('kube-linter', {
    order: 83,
    timeout: FETCH_TIMEOUT_MS + 5000,
    cadence: '1h',
    description: 'Fetches kube-linter step results from GitHub Actions push or PR runs.',
    async handler() {
      const result = await scheduler.run();
      if (result.status === 'skipped') return new context.RefreshSkip(result.message);
      if (result.status !== 'success') throw new Error(result.message);
      return result;
    }
  });
};
