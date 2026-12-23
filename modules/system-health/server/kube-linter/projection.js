const { ORG, HISTORY_DAYS, HISTORY_LIMIT, LANES } = require('./github');

const STATUS_ORDER = ['failed', 'pending', 'unavailable', 'succeeded', 'neutral', 'no-runs'];
const RESULT = new Set(['failed', 'succeeded']);
const EVIDENCE = ['confirmed', 'access-unavailable', 'not-confirmed', 'no-upload-step', 'query-unavailable'];
const PREFIX = `${ORG}--`;

function isRepoKey(key) {
  if (typeof key !== 'string' || !key.startsWith(PREFIX) || key.length > PREFIX.length + 100) return false;
  const name = key.slice(PREFIX.length);
  // Explicitly reject whitespace including a trailing newline. The length and
  // character checks also keep this linear for arbitrary route parameters.
  return !!name && !name.startsWith('.') && !/[^A-Za-z0-9_.-]/.test(name);
}

function counts(keys) {
  return Object.fromEntries(keys.map(key => [key, 0]));
}

function laneData(workflow, lane) {
  if (workflow.lanes?.[lane]) return workflow.lanes[lane];
  // Read the first implementation's stored data until hourly refresh upgrades it.
  if (workflow.event === lane) return { history: workflow.history || [], codeScanning: { status: 'not-confirmed' } };
  return null;
}

function runProjection(run, workflow) {
  return {
    id: run.id, attempt: run.attempt, number: run.number, at: run.at, updatedAt: run.updatedAt || run.at,
    status: run.status, workflow: workflow.name
  };
}

function newest(items, key) {
  return items.reduce((max, run) => !max || Date.parse(run[key]) > Date.parse(max[key]) ? run : max, null);
}

function projectRepo(repo, lane) {
  const workflows = repo.workflows.flatMap(workflow => {
    const data = laneData(workflow, lane);
    return data ? [{ ...workflow, ...data }] : [];
  });
  if (!workflows.length) return null;
  const statuses = counts(STATUS_ORDER);
  const evidence = counts(EVIDENCE);
  const recent = [];
  let uploaded = 0;
  let completed = 0;
  let runCount = 0;
  for (const workflow of workflows) {
    const latest = workflow.history[0];
    statuses[latest?.status || 'no-runs']++;
    evidence[workflow.codeScanning.status]++;
    const done = workflow.history.find(run => run.status !== 'pending');
    if (done) {
      completed++;
      if (done.evidence === 'upload-reported') uploaded++;
    }
    runCount += workflow.history.length;
    recent.push(...workflow.history.map(run => runProjection(run, workflow)));
  }
  const status = STATUS_ORDER.find(value => statuses[value] > 0);
  return {
    key: `${PREFIX}${repo.name}`, name: repo.name, branch: repo.branch, workflowCount: workflows.length,
    status, statuses, evidence, uploaded, completed, runCount,
    latestActivity: newest(recent, 'updatedAt'),
    lastResult: newest(recent.filter(run => RESULT.has(run.status)), 'updatedAt')
  };
}

function projectLane(repositories, lane) {
  const statuses = counts(STATUS_ORDER);
  const evidence = counts(EVIDENCE);
  let workflowCount = 0;
  let runCount = 0;
  let uploaded = 0;
  let completed = 0;
  const recentFailures = [];
  const repos = [];
  for (const repo of repositories) {
    const row = projectRepo(repo, lane);
    if (!row) continue;
    repos.push(row);
    statuses[row.status]++;
    for (const status of EVIDENCE) evidence[status] += row.evidence[status];
    workflowCount += row.workflowCount;
    runCount += row.runCount;
    uploaded += row.uploaded;
    completed += row.completed;
    for (const workflow of repo.workflows) {
      const failure = laneData(workflow, lane)?.history.find(run => run.status === 'failed');
      if (!failure) continue;
      recentFailures.push({
        ...runProjection(failure, workflow), key: row.key, repo: repo.name,
        checks: failure.checks.filter(check => ['failure', 'timed_out'].includes(check.conclusion)).slice(0, 3)
      });
    }
  }
  repos.sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || a.name.localeCompare(b.name));
  recentFailures.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  return { repos, workflowCount, runCount, statuses, evidence, uploaded, completed, recentFailures: recentFailures.slice(0, 8) };
}

function metadata(snapshot, lastRefresh) {
  return {
    org: ORG, historyDays: HISTORY_DAYS, historyLimit: HISTORY_LIMIT,
    lastSyncedAt: snapshot?.lastSyncedAt || null,
    discoveryAt: snapshot?.inventory?.checkedAt || null,
    lastRefresh
  };
}

function summary(snapshot, lastRefresh) {
  const repositories = snapshot?.repositories || [];
  return {
    ...metadata(snapshot, lastRefresh),
    inventory: { repoCount: repositories.length, workflowCount: repositories.reduce((sum, repo) => sum + repo.workflows.length, 0) },
    lanes: Object.fromEntries(LANES.map(lane => [lane, projectLane(repositories, lane)]))
  };
}

function detail(snapshot, lastRefresh, key) {
  const name = key.slice(PREFIX.length);
  const repo = snapshot?.repositories?.find(row => row.name.toLowerCase() === name.toLowerCase());
  if (!repo) return null;
  return {
    ...metadata(snapshot, lastRefresh), key: `${PREFIX}${repo.name}`, name: repo.name, branch: repo.branch,
    lanes: Object.fromEntries(LANES.map(lane => [lane, projectRepo(repo, lane)])),
    workflows: repo.workflows.map(workflow => ({
      id: workflow.id, name: workflow.name, path: workflow.path,
      lanes: Object.fromEntries(LANES.flatMap(lane => {
        const data = laneData(workflow, lane);
        return data ? [[lane, data]] : [];
      }))
    }))
  };
}

module.exports = { isRepoKey, summary, detail };
