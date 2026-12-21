const AdmZip = require('adm-zip');
const { Octokit } = require('@octokit/rest');
const {
  MAX_HISTORY,
  isContractWorkflow,
  isOnboardedWorkflowContent,
  summarizeReport,
  buildWorkflowSnapshot,
  buildRepoPayloads,
  computeTotals
} = require('./transform');
const { readReports, writeReports, readDiscovery, writeDiscovery, repoKeyFromSlug } = require('./storage');

const DEFAULT_ORG = 'opendatahub-io';
const DISCOVERY_TTL_MS = 24 * 60 * 60 * 1000;
const REPO_CONCURRENCY = 5;
const MAX_JOBS_PAGES = 3;
const MAX_ARTIFACT_PAGES = 2;
const MAX_REPORTS_PER_WORKFLOW = 12;
const MAX_ARTIFACT_BYTES = 5 * 1024 * 1024;
const MAX_REPORT_BYTES = 5 * 1024 * 1024;
const REPORT_ARTIFACT_PREFIXES = [
  'contract-report-',
  'crd-contract-report',
  'manifest-contract-report-'
];

function createOctokit(token, signal) {
  return new Octokit({
    auth: token,
    request: { signal },
    userAgent: 'org-pulse-api-contracts'
  });
}

async function paginateList(call, params, key, maxPages) {
  const items = [];
  const perPage = params.per_page || 100;
  for (let page = 1; page <= maxPages; page++) {
    const response = await call({ ...params, page, per_page: perPage });
    const data = response?.data;
    const batch = Array.isArray(data) ? data : (data?.[key] || []);
    items.push(...batch);
    if (batch.length < perPage) break;
  }
  return items;
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < items.length) {
      const index = nextIndex++;
      results[index] = await fn(items[index], index);
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, worker);
  await Promise.all(workers);
  return results;
}

function splitRepoSlug(repoSlug) {
  const separator = String(repoSlug || '').indexOf('/');
  return {
    owner: repoSlug.slice(0, separator),
    repo: repoSlug.slice(separator + 1)
  };
}

function trimWorkflow(workflow) {
  return {
    id: workflow.id,
    name: workflow.name,
    path: workflow.path,
    state: workflow.state || 'active',
    html_url: workflow.html_url || null
  };
}

async function listOrgRepos(octokit, org) {
  const repos = await paginateList(
    octokit.rest.repos.listForOrg,
    { org, type: 'public', per_page: 100 },
    null,
    5
  );
  return repos
    .filter((repo) => !repo.archived && !repo.disabled)
    .map((repo) => ({
      fullName: repo.full_name,
      name: repo.name,
      defaultBranch: repo.default_branch
    }));
}

async function getWorkflowFileContent(octokit, owner, repo, path) {
  try {
    const { data } = await octokit.rest.repos.getContent({ owner, repo, path });
    if (!data || Array.isArray(data) || data.type !== 'file') return null;
    if (data.encoding === 'base64') {
      return Buffer.from(data.content || '', 'base64').toString('utf8');
    }
    return data.content || null;
  } catch (error) {
    // Workflow-list entries can outlive the file they point at (deleted
    // workflows keep a registry id). A missing file means "not onboarded".
    if (error.status === 404) return null;
    throw error;
  }
}

async function discoverContractWorkflows({ octokit, org, signal }) {
  const orgRepos = await listOrgRepos(octokit, org);
  const errors = [];
  const candidates = [];

  await mapLimit(orgRepos, REPO_CONCURRENCY, async (repoInfo) => {
    signal?.throwIfAborted();
    const { owner, repo } = splitRepoSlug(repoInfo.fullName);
    let workflows;
    try {
      workflows = await paginateList(
        octokit.rest.actions.listRepoWorkflows,
        { owner, repo, per_page: 100 },
        'workflows',
        2
      );
    } catch (error) {
      signal?.throwIfAborted();
      errors.push(`${repoInfo.fullName}: ${error.message}`);
      return;
    }

    for (const workflow of workflows) {
      if (!isContractWorkflow(workflow)) continue;
      let content;
      try {
        content = await getWorkflowFileContent(octokit, owner, repo, workflow.path);
      } catch (error) {
        signal?.throwIfAborted();
        errors.push(`${repoInfo.fullName} ${workflow.path}: ${error.message}`);
        continue;
      }
      if (content === null || !isOnboardedWorkflowContent(content)) continue;
      candidates.push({
        repo: repoInfo.fullName,
        name: repoInfo.name,
        defaultBranch: repoInfo.defaultBranch,
        workflow: trimWorkflow(workflow)
      });
    }
  });

  const byRepo = new Map();
  for (const candidate of candidates) {
    if (!byRepo.has(candidate.repo)) {
      byRepo.set(candidate.repo, {
        repo: candidate.repo,
        name: candidate.name,
        defaultBranch: candidate.defaultBranch,
        workflows: []
      });
    }
    byRepo.get(candidate.repo).workflows.push(candidate.workflow);
  }

  const repos = [...byRepo.values()]
    .map((entry) => ({ ...entry, workflows: entry.workflows.sort((a, b) => a.name.localeCompare(b.name)) }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return {
    fetchedAt: new Date().toISOString(),
    org,
    scannedRepoCount: orgRepos.length,
    repoCount: repos.length,
    errors,
    repos
  };
}

async function loadDiscovery({ octokit, storage, org, now, signal }) {
  const cached = await readDiscovery(storage.readFromStorage);
  const hasCompleteCache = cached?.org === org && !cached.errors?.length;
  const age = cached?.fetchedAt ? now - Date.parse(cached.fetchedAt) : Infinity;
  signal?.throwIfAborted();
  if (hasCompleteCache && age >= 0 && age < DISCOVERY_TTL_MS) {
    return { discovery: cached, cache: 'fresh' };
  }

  try {
    const discovery = await discoverContractWorkflows({ octokit, org, signal });
    signal?.throwIfAborted();
    if (discovery.errors.length > 0) {
      const count = discovery.errors.length;
      throw new Error(`Incomplete workflow discovery (${count} ${count === 1 ? 'error' : 'errors'}): ${discovery.errors[0]}`);
    }
    await writeDiscovery(storage.writeToStorage, discovery);
    return { discovery, cache: 'refreshed' };
  } catch (error) {
    signal?.throwIfAborted();
    if (hasCompleteCache && cached.repos.length > 0) {
      console.warn(
        '[system-health/api-contracts] Discovery failed, reusing cached list: %s',
        error.message
      );
      return { discovery: cached, cache: 'stale', discoveryError: error.message };
    }
    throw error;
  }
}

function isReportArtifact(artifact) {
  const name = String(artifact?.name || '');
  return REPORT_ARTIFACT_PREFIXES.some((prefix) => name.startsWith(prefix));
}

function extractReportJson(buffer, maxReportBytes = MAX_REPORT_BYTES) {
  if (buffer.length > MAX_ARTIFACT_BYTES) return null;
  const zip = new AdmZip(buffer);
  for (const entry of zip.getEntries()) {
    if (entry.isDirectory) continue;
    const entryName = entry.entryName.replace(/\\/g, '/');
    if (!/(^|\/)report\.json$/.test(entryName)) continue;
    // adm-zip caps DEFLATE output at the entry's declared size. Enforce our
    // own bound on that size before inflating or parsing any report.
    const size = entry.header.size;
    if (!Number.isSafeInteger(size) || size <= 0 || size > maxReportBytes) continue;
    try {
      const content = entry.getData();
      if (content.length > maxReportBytes) continue;
      const parsed = JSON.parse(content.toString('utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch {
      continue;
    }
  }
  return null;
}

async function downloadReport(octokit, owner, repo, artifact) {
  if (artifact.size_in_bytes > MAX_ARTIFACT_BYTES) throw new Error('Report archive exceeds the size limit');
  const response = await octokit.rest.actions.downloadArtifact({
    owner,
    repo,
    artifact_id: artifact.id,
    archive_format: 'zip'
  });
  if (response.data.byteLength > MAX_ARTIFACT_BYTES) throw new Error('Report archive exceeds the size limit');
  const report = extractReportJson(Buffer.from(response.data));
  if (!report) throw new Error('Report is missing, invalid or exceeds the size limit');
  return report;
}

async function fetchWorkflowSnapshot({ octokit, repoSlug, workflow, signal }) {
  const { owner, repo } = splitRepoSlug(repoSlug);
  const runs = await paginateList(
    octokit.rest.actions.listWorkflowRuns,
    { owner, repo, workflow_id: workflow.id, per_page: MAX_HISTORY },
    'workflow_runs',
    1
  );
  const latestResult = runs.find((run) => run.status === 'completed');

  let jobs = [];
  let artifacts = [];
  const reports = [];

  if (latestResult) {
    jobs = await paginateList(
      octokit.rest.actions.listJobsForWorkflowRun,
      { owner, repo, run_id: latestResult.id, filter: 'latest', per_page: 100 },
      'jobs',
      MAX_JOBS_PAGES
    );
    artifacts = await paginateList(
      octokit.rest.actions.listWorkflowRunArtifacts,
      { owner, repo, run_id: latestResult.id, per_page: 100 },
      'artifacts',
      MAX_ARTIFACT_PAGES
    );

    const reportArtifacts = artifacts
      .filter((artifact) => isReportArtifact(artifact) && !artifact.expired)
      .slice(0, MAX_REPORTS_PER_WORKFLOW);
    for (const artifact of reportArtifacts) {
      try {
        const raw = await downloadReport(octokit, owner, repo, artifact);
        const summary = summarizeReport(raw, artifact);
        if (summary) reports.push(summary);
      } catch (error) {
        signal?.throwIfAborted();
        const reason = Number.isInteger(error.status) ? `GitHub HTTP ${error.status}` : error.message;
        throw new Error(`Could not read report ${artifact.name}: ${reason}`, { cause: error });
      }
    }
  }

  return {
    snapshot: buildWorkflowSnapshot(
      workflow,
      { runs, jobs, reports, artifacts },
      repoSlug
    ),
    reportCount: reports.length
  };
}

async function fetchRepo({ octokit, repoEntry, previousRepo, signal }) {
  const previousById = new Map(
    (previousRepo?.workflows || []).map((workflow) => [workflow.id, workflow])
  );
  const workflows = [];
  const errors = [];

  for (const workflow of repoEntry.workflows) {
    signal?.throwIfAborted();
    try {
      const result = await fetchWorkflowSnapshot({ octokit, repoSlug: repoEntry.repo, workflow, signal });
      workflows.push(result.snapshot);
    } catch (error) {
      signal?.throwIfAborted();
      errors.push(`${workflow.path}: ${error.message}`);
      const previous = previousById.get(workflow.id);
      if (previous) {
        workflows.push({ ...previous, stale: true });
      } else {
        workflows.push(buildWorkflowSnapshot(workflow, {}, repoEntry.repo));
      }
    }
  }

  return {
    repo: repoEntry.repo,
    workflows,
    error: errors.length > 0 ? errors.join('; ') : null
  };
}

async function fetchAndStore({ storage, token, org = DEFAULT_ORG, logger, octokit, now = Date.now(), signal }) {
  const log = logger || console;
  const startedAt = Date.now();
  const timestamp = new Date(now).toISOString();
  const client = octokit || createOctokit(token, signal);

  const existing = await readReports(storage.readFromStorage);
  const { discovery, cache, discoveryError } = await loadDiscovery({ octokit: client, storage, org, now, signal });
  signal?.throwIfAborted();

  if (!discovery.repos || discovery.repos.length === 0) {
    return {
      status: 'no_workflows',
      message: 'No repositories with API-contract workflows were discovered',
      timestamp
    };
  }

  log.log(
    '[system-health/api-contracts] Fetching %d onboarded repos (discovery: %s)',
    discovery.repos.length,
    cache
  );

  const entries = await mapLimit(discovery.repos, REPO_CONCURRENCY, async (repoEntry) => {
    signal?.throwIfAborted();
    const previousRepo = existing.repos?.[repoKeyFromSlug(repoEntry.repo)];
    return fetchRepo({ octokit: client, repoEntry, previousRepo, signal });
  });
  signal?.throwIfAborted();

  const payloads = buildRepoPayloads(entries);

  const repos = {};
  for (const payload of payloads) {
    repos[repoKeyFromSlug(payload.repo)] = payload;
  }

  const data = {
    lastSyncedAt: timestamp,
    generatedAt: timestamp,
    org,
    repoCount: payloads.length,
    discovery: {
      fetchedAt: discovery.fetchedAt || null,
      cache,
      scannedRepoCount: discovery.scannedRepoCount || null
    },
    repos
  };
  await writeReports(storage.writeToStorage, data);

  const totals = computeTotals(payloads);
  const duration = Date.now() - startedAt;
  const errors = [
    ...(discoveryError ? [discoveryError] : []),
    ...payloads.filter((payload) => payload.error).map((payload) => `${payload.repo}: ${payload.error}`)
  ];

  log.log(
    '[system-health/api-contracts] Fetch complete: %d repos, %d workflows, %d breaking findings in %dms',
    totals.repoCount,
    totals.workflowCount,
    totals.breakingFindings,
    duration
  );

  return {
    status: errors.length ? 'partial' : 'success',
    ...(errors.length && { message: discoveryError
      ? 'Workflow discovery failed; the previous repository list was retained.'
      : 'Some workflow results could not be refreshed.' }),
    timestamp,
    duration,
    cache,
    org,
    repoCount: totals.repoCount,
    workflowCount: totals.workflowCount,
    checkCount: totals.checkCount,
    contractReports: totals.contractReports,
    breakingFindings: totals.breakingFindings,
    failingRepos: totals.failingRepos,
    errors: errors.slice(0, 20)
  };
}

module.exports = {
  DEFAULT_ORG,
  DISCOVERY_TTL_MS,
  createOctokit,
  paginateList,
  listOrgRepos,
  getWorkflowFileContent,
  discoverContractWorkflows,
  loadDiscovery,
  isReportArtifact,
  extractReportJson,
  fetchWorkflowSnapshot,
  fetchRepo,
  fetchAndStore
};
