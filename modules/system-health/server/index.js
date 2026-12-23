const express = require('express');
const registerDisconnectedRoutes = require('./disconnected/routes');
const disconnectedScheduler = require('./disconnected/scheduler');
const registerQualityRoutes = require('./quality/routes');
const qualityScheduler = require('./quality/scheduler');
const aicpE2ERoutes = require('./odh-e2e-health/routes');
const aicpE2EScheduler = require('./odh-e2e-health/scheduler');
const blockerJiras = require('./odh-e2e-health/blocker-jiras');
const registerPromotionGatesRoutes = require('./promotion-gates/routes');
const registerApiContractsRoutes = require('./api-contracts/routes');
const apiContractsScheduler = require('./api-contracts/scheduler');

module.exports = function registerRoutes(router, context) {
  const { storage, requireAuth, requireAdmin, requireScope } = context;

  // Note: test-dashboard static files are served via:
  // - Development: Vite dev server middleware (vite.config.mjs)
  // - Production: Vite build copies files to dist/test-dashboard/ which Express serves at root level
  // The module router prefix (/api/modules/system-health/) doesn't apply to static file serving.

  disconnectedScheduler.init(context.secrets);
  qualityScheduler.init(context.secrets);
  apiContractsScheduler.init(context.secrets);

  context.registerScopes([
    { key: 'system-health:read', label: 'System Health (Read)', description: 'Read system health data', category: 'System Health' },
    { key: 'system-health:write', label: 'System Health (Write)', description: 'Push system health data', category: 'System Health' }
  ]);

  const disconnectedRouter = express.Router();
  registerDisconnectedRoutes(disconnectedRouter, {
    storage,
    requireAuth,
    requireAdmin,
    requireScope,
    scheduler: disconnectedScheduler
  });
  router.use('/disconnected', disconnectedRouter);

  const qualityRouter = express.Router();
  registerQualityRoutes(qualityRouter, {
    storage,
    requireAuth,
    requireAdmin,
    requireScope,
    scheduler: qualityScheduler
  });
  router.use('/quality', qualityRouter);

  const aicpE2ERouter = express.Router();
  aicpE2ERoutes(aicpE2ERouter, {
    storage,
    requireAuth,
    requireAdmin,
    requireScope
  });
  router.use('/odh-e2e-health', aicpE2ERouter);

  const promotionGatesRouter = express.Router();
  registerPromotionGatesRoutes(promotionGatesRouter, {
    storage,
    requireAdmin
  });
  router.use('/promotion-gates', promotionGatesRouter);

  const apiContractsRouter = express.Router();
  registerApiContractsRoutes(apiContractsRouter, {
    storage,
    requireAuth,
    requireAdmin,
    requireScope,
    scheduler: apiContractsScheduler
  });
  router.use('/api-contracts', apiContractsRouter);

  if (context.registerRefresh) {
    context.registerRefresh('disconnected-readiness', {
      order: 80,
      timeout: 600000,
      cadence: '1h',
      description: 'Fetches disconnected readiness reports from GitHub Actions artifacts.',
      handler: async function () {
        return disconnectedScheduler.runFetch(storage);
      }
    });

    context.registerRefresh('quality-reports', {
      order: 85,
      timeout: 600000,
      cadence: '24h',
      description: 'Fetches quality analysis reports from GitLab CI pipeline artifacts.',
      handler: async function () {
        return qualityScheduler.runFetch(storage);
      }
    });

    context.registerRefresh('api-contracts', {
      order: 82,
      // Let the scheduler cancel GitHub requests and save its receipt before
      // the platform's (non-cancelling) timeout is reached.
      timeout: apiContractsScheduler.FETCH_TIMEOUT_MS + 5000,
      cadence: '1h',
      description: 'Fetches API-contract workflow runs, jobs and reports from GitHub Actions.',
      handler: async function () {
        const result = await apiContractsScheduler.runFetch(storage);
        if (result.status === 'skipped' || result.status === 'no_workflows') {
          return new context.RefreshSkip(result.message);
        }
        if (result.status !== 'success') throw new Error(result.message);
        return result;
      }
    });

    context.registerRefresh('odh-e2e-health', {
      order: 90,
      timeout: 300000, // 5 minutes
      cadence: '1h', // Check every hour for new data
      description: 'Fetches opendatahub-operator E2E test health data from OpenShift Prow CI.',
      handler: async function () {
        return aicpE2EScheduler.refreshE2EHealthData({
          logger: console,
          config: context.secrets,
          storage: storage
        });
      }
    });

    context.registerRefresh('odh-e2e-blocker-jiras', {
      order: 91,
      timeout: 120000, // 2 minutes
      cadence: '1h',
      description: 'Fetches auto-filed opendatahub-operator E2E blocker JIRAs from Jira.',
      handler: async function () {
        return blockerJiras.refreshBlockerJiras({
          logger: console,
          config: context.secrets,
          storage: storage
        });
      }
    });

  }

  if (context.registerDiagnostics) {
    context.registerDiagnostics(async function () {
      const disconnectedData = await storage.readFromStorage('system-health/disconnected/reports.json');
      const disconnectedLastFetch = await storage.readFromStorage('system-health/disconnected/last-fetch.json');
      const qualityData = await storage.readFromStorage('system-health/quality/reports.json');
      const qualityLastFetch = await storage.readFromStorage('system-health/quality/last-fetch.json');
      const odhE2EData = await storage.readFromStorage('system-health/odh-e2e-health.json');
      const blockerJiraData = await storage.readFromStorage('system-health/odh-e2e-blocker-jiras.json');
      const apiContractsData = await storage.readFromStorage('system-health/api-contracts/reports.json');
      const apiContractsLastFetch = await storage.readFromStorage('system-health/api-contracts/last-fetch.json');

      return {
        disconnected: {
          dataAvailable: !!(disconnectedData && disconnectedData.repos && Object.keys(disconnectedData.repos).length > 0),
          repoCount: disconnectedData ? Object.keys(disconnectedData.repos || {}).length : 0,
          fetchedAt: disconnectedData ? disconnectedData.lastSyncedAt : null,
          lastFetchStatus: disconnectedLastFetch ? disconnectedLastFetch.status : null,
          tokenSource: disconnectedScheduler.getTokenSource()
        },
        quality: {
          dataAvailable: !!(qualityData && qualityData.reports && Object.keys(qualityData.reports).length > 0),
          repoCount: qualityData ? Object.keys(qualityData.reports || {}).length : 0,
          fetchedAt: qualityData ? qualityData.lastSyncedAt : null,
          lastFetchStatus: qualityLastFetch ? qualityLastFetch.status : null,
          tokenSource: qualityScheduler.getTokenSource()
        },
        aicpE2E: {
          dataAvailable: !!(odhE2EData && odhE2EData.recentRuns && odhE2EData.recentRuns.length > 0),
          runsCount: odhE2EData ? (odhE2EData.recentRuns?.length || 0) : 0,
          accumulatedRunsCount: odhE2EData ? (odhE2EData.accumulatedRuns?.length || 0) : 0,
          fetchedAt: odhE2EData ? odhE2EData.lastSyncedAt : null,
          dataSource: odhE2EData ? (odhE2EData.dataSource || 'unknown') : 'none',
          prowJobsMetrics: odhE2EData?.prowJobsMetrics ? {
            totalProwJobs: odhE2EData.prowJobsMetrics.totalProwJobs || 0,
            filteredJobs: odhE2EData.prowJobsMetrics.filteredJobs || 0,
            dataTransferMB: odhE2EData.prowJobsMetrics.dataTransferMB || 0
          } : null,
          suiteHealth: odhE2EData?.suites ? {
            odh: odhE2EData.suites.odh?.dailyStatus?.status || 'unknown',
            rhoai: odhE2EData.suites.rhoai?.dailyStatus?.status || 'unknown'
          } : null,
          componentStats: odhE2EData ? Object.keys(odhE2EData.componentStats || {}).length : 0,
          historicalTrends: odhE2EData?.historical_trends ? odhE2EData.historical_trends.daily_status?.length || 0 : 0
        },
        blockerJiras: {
          available: !!(blockerJiraData && blockerJiraData.available),
          reason: blockerJiraData ? (blockerJiraData.reason || null) : null,
          count: blockerJiraData ? (blockerJiraData.count || 0) : 0,
          fetchedAt: blockerJiraData ? blockerJiraData.lastSyncedAt : null
        },
        apiContracts: {
          dataAvailable: !!(apiContractsData && apiContractsData.repos &&
            Object.keys(apiContractsData.repos).length > 0),
          repoCount: apiContractsData ? Object.keys(apiContractsData.repos || {}).length : 0,
          fetchedAt: apiContractsData ? apiContractsData.lastSyncedAt : null,
          lastFetchStatus: apiContractsLastFetch ? apiContractsLastFetch.status : null,
          tokenSource: apiContractsScheduler.getTokenSource()
        }
      };
    });
  }
};
