const {
  readReports,
  getSummaryProjection,
  getRepoDetail,
  isValidRepoKey
} = require('./storage');

/**
 * @openapi
 * /api/modules/system-health/api-contracts/summary:
 *   get:
 *     summary: API-contract test summary for every onboarded repository
 *     tags: [System Health - API Contracts]
 *     parameters:
 *       - in: query
 *         name: status
 *         schema: { type: string, enum: [pass, fail, pending, neutral, no-runs] }
 *       - in: query
 *         name: kind
 *         schema: { type: string, enum: [openapi, crd, manifest, consumer] }
 *     responses:
 *       200:
 *         description: Summary with per-repo projections, totals and recent failures
 */

/**
 * @openapi
 * /api/modules/system-health/api-contracts/status:
 *   get:
 *     summary: API-contract data freshness information
 *     tags: [System Health - API Contracts]
 *     responses:
 *       200:
 *         description: Data freshness info
 */

/**
 * @openapi
 * /api/modules/system-health/api-contracts/repos/{repoKey}:
 *   get:
 *     summary: Workflows, checks and contract reports for one repository
 *     tags: [System Health - API Contracts]
 *     parameters:
 *       - in: path
 *         name: repoKey
 *         required: true
 *         schema: { type: string }
 *         description: Repo key in owner--repo format
 *     responses:
 *       200:
 *         description: Repository detail with workflow snapshots
 *       400:
 *         description: Invalid repo key format
 *       404:
 *         description: Repository not tracked
 */

/**
 * @openapi
 * /api/modules/system-health/api-contracts/refresh:
 *   post:
 *     summary: Trigger a manual GitHub Actions fetch (admin only)
 *     tags: [System Health - API Contracts]
 *     responses:
 *       200:
 *         description: Refresh result
 *       429:
 *         description: Cooldown active
 */

module.exports = function registerApiContractsRoutes(router, context) {
  const { storage, requireAuth, requireAdmin, requireScope } = context;
  const { readFromStorage } = storage;

  router.get('/summary', requireAuth, requireScope('system-health:read'), async function(req, res) {
    const data = await readReports(readFromStorage);
    const summary = getSummaryProjection(data);

    let repos = summary.repos;
    if (req.query.status) {
      repos = repos.filter((repo) => repo.status === req.query.status);
    }
    if (req.query.kind) {
      repos = repos.filter((repo) => (repo.kinds || []).includes(req.query.kind));
    }

    res.json({ ...summary, repos });
  });

  router.get('/status', requireAuth, requireScope('system-health:read'), async function(req, res) {
    const data = await readReports(readFromStorage);
    res.json({
      dataAvailable: Object.keys(data.repos || {}).length > 0,
      lastSyncedAt: data.lastSyncedAt || null,
      org: data.org || null,
      repoCount: data.repoCount ?? Object.keys(data.repos || {}).length
    });
  });

  router.get('/repos/:repoKey', requireAuth, requireScope('system-health:read'), async function(req, res) {
    const { repoKey } = req.params;
    if (!isValidRepoKey(repoKey)) {
      return res.status(400).json({ error: 'Invalid repo key format. Expected owner--repo.' });
    }

    const data = await readReports(readFromStorage);
    const detail = getRepoDetail(data, repoKey);
    if (!detail) {
      return res.status(404).json({ error: `No API-contract data for ${repoKey}` });
    }
    res.json(detail);
  });

  if (context.scheduler) {
    router.post('/refresh', requireAdmin, requireScope('system-health:write'), async function(req, res) {
      try {
        const result = await context.scheduler.manualRefresh(context.storage);
        if (result.httpStatus === 429) {
          return res.set('Retry-After', String(result.retryAfter))
            .status(429).json({ status: result.status, retryAfter: result.retryAfter });
        }
        res.json(result);
      } catch (error) {
        res.status(500).json({ status: 'error', message: error.message });
      }
    });
  }
};
