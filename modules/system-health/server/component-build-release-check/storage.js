const { HISTORY_LIMIT, LANES, combineStatuses } = require('./github-fetch');
const createRecord = require('./recoverable-record');

const REPORTS_KEY = 'system-health/component-build-release-check/reports.json';
const REPORTS_ALTERNATE_KEY = 'system-health/component-build-release-check/reports-alternate.json';
const LAST_ERROR_KEY = 'system-health/component-build-release-check/last-error.json';
const LAST_ERROR_ALTERNATE_KEY = 'system-health/component-build-release-check/last-error-alternate.json';

function validRepoKey(key) {
  if (typeof key !== 'string' || key.length > 202 || /[^a-zA-Z0-9._-]/.test(key)) return false;
  const separator = key.indexOf('--');
  return separator > 0 && separator <= 100 && key.length > separator + 2 && key.length - separator - 2 <= 100;
}

const repoKey = (slug) => slug.replace('/', '--');
const github = (repo) => `https://github.com/${repo}`;
const runLink = (entry, run) => `${github(entry.repo)}/actions/runs/${run.id}`;
const jobLink = (url, check) => `${url}/job/${check.jobId}`;

async function readSnapshot(storage) {
  const snapshot = await createRecord(storage, [REPORTS_KEY, REPORTS_ALTERNATE_KEY]).read();
  return snapshot?.schemaVersion === 2 && Array.isArray(snapshot.repos) ? snapshot : null;
}

function writeSnapshot(storage, snapshot) {
  return createRecord(storage, [REPORTS_KEY, REPORTS_ALTERNATE_KEY]).write(snapshot);
}

async function lastErrorSince(storage, date) {
  const error = await createRecord(storage, [LAST_ERROR_KEY, LAST_ERROR_ALTERNATE_KEY]).read();
  return error?.at && (!date || error.at >= date) ? error : null;
}

function writeLastError(storage, error) {
  return createRecord(storage, [LAST_ERROR_KEY, LAST_ERROR_ALTERNATE_KEY]).write(error);
}
function projectRepo(entry) {
  const coverage = LANES.filter((lane) => entry.workflows.some(({ lanes }) => lanes.includes(lane)));
  const runs = entry.workflows.flatMap((workflow) => workflow.runs.map((run) => ({ ...run, lanes: workflow.lanes })))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const lanes = Object.fromEntries(LANES.map((lane) => {
    const window = runs.filter((run) => run.lanes.includes(lane) || run.checks.some((check) => check.lane === lane))
      .slice(0, HISTORY_LIMIT);
    const latest = window[0];
    const conclusive = window.find((run) => ['failed', 'passed'].includes(run.laneResults[lane]));
    return [lane, {
      status: latest?.laneResults[lane] || 'unavailable',
      latestResultAt: conclusive?.createdAt || null,
      passed: window.filter((run) => run.laneResults[lane] === 'passed').length,
      failed: window.filter((run) => run.laneResults[lane] === 'failed').length,
      trend: window.map((run) => ({ id: run.id, status: run.laneResults[lane], url: `${runLink(entry, run)}/attempts/${run.attempt}` }))
    }];
  }));
  return {
    key: repoKey(entry.repo), repo: entry.repo, coverage, lanes,
    status: combineStatuses(coverage.map((lane) => lanes[lane].status)),
    workflowCount: entry.workflows.length,
    prOnly: entry.workflows.every((w) => w.reviewedRunId),
    latestActivityAt: runs[0]?.createdAt || null
  };
}

async function readSummary(storage) {
  const snapshot = await readSnapshot(storage);
  const repos = (snapshot?.repos || []).map(projectRepo);
  const allRuns = (snapshot?.repos || []).flatMap((entry) => entry.workflows.flatMap((workflow) => workflow.runs.map((run) => ({ entry, workflow, run }))));
  const recentFailures = allRuns.sort((a, b) => b.run.createdAt.localeCompare(a.run.createdAt)).flatMap(({ entry, workflow, run }) =>
    run.checks.filter(({ status }) => status === 'failed').map((check) => ({
      repo: entry.repo, repoKey: repoKey(entry.repo), workflow: workflow.name, check: check.name, lane: check.lane,
      date: run.createdAt, url: jobLink(runLink(entry, run), check)
    }))).slice(0, 6);
  return {
    lastSyncedAt: snapshot?.lastSyncedAt || null,
    lastError: await lastErrorSince(storage, snapshot?.lastSyncedAt),
    discovery: snapshot?.discovery || null,
    historyLimit: HISTORY_LIMIT,
    totals: {
      repos: repos.length,
      workflows: repos.reduce((sum, entry) => sum + entry.workflowCount, 0),
      build: repos.filter(({ coverage }) => coverage.includes('build')).length,
      runtime: repos.filter(({ coverage }) => coverage.includes('runtime')).length,
      fullL2: repos.filter(({ coverage }) => coverage.includes('full-l2')).length,
      failing: repos.filter(({ status }) => status === 'failed').length
    },
    repos,
    recentFailures
  };
}

async function readDetail(storage, key) {
  const snapshot = await readSnapshot(storage);
  const entry = snapshot?.repos.find((r) => repoKey(r.repo) === key);
  if (!entry) return null;
  const base = github(entry.repo);
  return {
    ...projectRepo(entry), repoUrl: base, lastSyncedAt: snapshot.lastSyncedAt, coverageNote: entry.coverageNote,
    lastError: await lastErrorSince(storage, snapshot.lastSyncedAt),
    workflows: entry.workflows.map((workflow) => ({
      id: workflow.id, name: workflow.name, path: workflow.path, lanes: workflow.lanes, active: workflow.active,
      reviewedRunId: workflow.reviewedRunId,
      definitionUrl: `${base}/blob/${workflow.definitionRef}/${workflow.path}`,
      runsUrl: `${base}/actions/workflows/${workflow.path.split('/').pop()}`,
      runs: workflow.runs.map((run) => {
        const url = runLink(entry, run);
        const jobs = new Map();
        for (const check of run.checks) {
          const jobUrl = jobLink(url, check);
          if (!jobs.has(check.jobId)) jobs.set(check.jobId, {
            id: check.jobId, name: check.jobName, conclusion: check.jobStatus, url: jobUrl, steps: []
          });
          jobs.get(check.jobId).steps.push({
            name: check.name, lane: check.lane, status: check.status,
            url: check.number ? `${jobUrl}#step:${check.number}:1` : jobUrl
          });
        }
        return {
          id: run.id, attempt: run.attempt, createdAt: run.createdAt, workflowStatus: run.workflowStatus, laneResults: run.laneResults,
          url: `${url}/attempts/${run.attempt}`,
          definitionUrl: run.definitionBlob ? `${base}/blob/${run.commit}/${workflow.path}` : null,
          jobs: [...jobs.values()], unmatched: run.unmatched,
          artifactCount: run.artifactCount,
          artifacts: run.artifacts.map((artifact) => ({ ...artifact, expired: artifact.expired || (artifact.expiresAt && Date.parse(artifact.expiresAt) <= Date.now()), url: `${url}/artifacts/${artifact.id}` }))
        };
      })
    }))
  };
}

module.exports = {
  REPORTS_KEY, REPORTS_ALTERNATE_KEY, LAST_ERROR_KEY, LAST_ERROR_ALTERNATE_KEY,
  validRepoKey, readSnapshot, writeSnapshot, writeLastError, readSummary, readDetail
};
