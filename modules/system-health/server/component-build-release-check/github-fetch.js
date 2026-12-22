const { workflowCandidate, inspectWorkflow, LIMITATIONS, validSha, positiveId, cleanText } = require('./sources');

const ORG = 'opendatahub-io';
const HISTORY_LIMIT = 12;
const DISCOVERY_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_ARTIFACTS = 20;
const RESULT_CACHE_MS = 6 * 60 * 60 * 1000;
const SETTLE_MS = 10 * 60 * 1000;
const CONCURRENCY = 6;
class GitHubEvidenceError extends Error {}

async function mapBounded(items, fn, signal) {
  let cursor = 0;
  let failure;
  const results = new Array(items.length);
  await Promise.all(Array.from({ length: Math.min(items.length, CONCURRENCY) }, async () => {
    while (!failure && cursor < items.length) {
      const index = cursor++;
      try {
        signal.throwIfAborted();
        results[index] = await fn(items[index]);
      } catch (error) {
        failure ??= error;
      }
    }
  }));
  if (failure) throw failure;
  return results;
}

async function listPages(call, params, select, maxPages) {
  const items = [];
  for (let page = 1; page <= maxPages; page++) {
    const { data } = await call({ ...params, page, per_page: 100 });
    const batch = select(data);
    if (!Array.isArray(batch) || batch.length > 100) throw new Error('Unexpected GitHub inventory response');
    items.push(...batch);
    if (batch.length < 100 || data.total_count === items.length) return items;
  }
  throw new Error('GitHub inventory exceeded the scan limit');
}

function repoParams(fullName) {
  const [owner, repo] = fullName.split('/');
  return { owner, repo };
}

async function getBody(octokit, fullName, path, ref) {
  try {
    const { data } = await octokit.rest.repos.getContent({ ...repoParams(fullName), path, ref });
    if (data?.type !== 'file' || data.encoding !== 'base64' || !validSha(data.sha) ||
        typeof data.content !== 'string' || data.content.length > 380_000 || data.size > 256 * 1024) {
      throw new Error('Workflow body exceeded the inspection limit or had an unexpected format');
    }
    return { body: Buffer.from(data.content, 'base64').toString('utf8'), blob: data.sha };
  } catch (error) {
    if (error.status === 404) return null;
    throw error;
  }
}

async function listRuns(octokit, repo, workflow, limit) {
  const { data } = await octokit.rest.actions.listWorkflowRuns({
    ...repoParams(repo.repo), workflow_id: workflow.id, event: 'pull_request', per_page: limit
  });
  if (!Array.isArray(data?.workflow_runs)) throw new Error('Unexpected workflow runs response');
  const ids = new Set();
  for (const run of data.workflow_runs) {
    if (!positiveId(run.id) || ids.has(run.id) || !positiveId(run.run_attempt) || !validSha(run.head_sha) ||
        !Number.isFinite(Date.parse(run.created_at)) || run.event !== 'pull_request' ||
        run.workflow_id !== workflow.id || run.repository?.id !== repo.repoId ||
        String(run.path).split('@')[0] !== workflow.path) {
      throw new Error('Unexpected workflow run provenance');
    }
    ids.add(run.id);
  }
  return data.workflow_runs.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)).slice(0, limit);
}

function safeError(stage, scope, error) {
  return new GitHubEvidenceError(`${stage}${scope ? ` for ${scope}` : ''} failed${Number.isInteger(error.status) ? ` (GitHub HTTP ${error.status})` : ''}. Last complete data was not replaced.`, { cause: error });
}

async function discover(octokit, signal) {
  let orgRepos;
  try {
    orgRepos = await listPages(octokit.rest.repos.listForOrg, { org: ORG, type: 'public' }, (data) => data, 5);
  } catch (error) {
    throw safeError('Repository discovery', ORG, error);
  }
  const eligible = orgRepos.filter((repo) => !repo.archived && !repo.disabled && repo.private === false);
  if (!eligible.length) throw new GitHubEvidenceError(`Discovery returned no public repositories in ${ORG}; refusing to replace the inventory.`);
  const results = await mapBounded(eligible, async (entry) => {
    const repo = { repo: entry.full_name, repoId: entry.id };
    try {
      if (!positiveId(repo.repoId) || !/^opendatahub-io\/[a-zA-Z0-9._-]{1,100}$/.test(repo.repo)) {
        throw new Error('Unexpected repository identity');
      }
      const params = repoParams(repo.repo);
      const candidates = (await listPages(octokit.rest.actions.listRepoWorkflows, params, (data) => data?.workflows, 3))
        .filter(workflowCandidate);
      if (!candidates.length) return { repo, candidates: 0, workflows: [] };
      const { data: branch } = await octokit.rest.repos.getBranch({ ...params, branch: entry.default_branch });
      const branchRef = branch?.commit?.sha;
      if (!validSha(branchRef)) throw new Error('Missing default branch revision');
      const workflows = [];
      for (const candidate of candidates) {
        signal.throwIfAborted();
        if (!positiveId(candidate.id)) throw new Error('Invalid workflow identity');
        const { id, path } = candidate;
        let ref = branchRef;
        let definition = await getBody(octokit, repo.repo, path, ref);
        let reviewedRunId = null;
        if (!definition) {
          // Actions registers PR-only/deleted workflow paths. Qualify those only
          // when a recent *actual* PR run has an inspectable workflow body.
          for (const run of await listRuns(octokit, repo, candidate, 3)) {
            signal.throwIfAborted();
            definition = await getBody(octokit, repo.repo, path, run.head_sha);
            if (definition) {
              ref = run.head_sha;
              reviewedRunId = run.id;
              break;
            }
          }
        }
        if (!definition) continue;
        const lanes = [...new Set(inspectWorkflow(repo.repo, path, definition.body).map(({ lane }) => lane))];
        if (!lanes.length) continue;
        workflows.push({ id, path, name: cleanText(candidate.name) || path.split('/').pop(),
          definitionRef: ref, definitionBlob: definition.blob, reviewedRunId, active: candidate.state === 'active', lanes });
      }
      return { repo, candidates: candidates.length, workflows };
    } catch (error) {
      throw safeError('Workflow discovery', cleanText(repo.repo), error);
    }
  }, signal);
  return {
    discovery: { org: ORG, scannedRepoCount: eligible.length, candidateCount: results.reduce((n, r) => n + r.candidates, 0), scannedAt: new Date().toISOString() },
    repos: results.filter(({ workflows }) => workflows.length).map(({ repo, workflows }) => ({ ...repo, workflows }))
  };
}

function matchJobName(template, actual) {
  if (template === actual) return true;
  const parts = template.split(/\$\{\{[^}]{1,120}\}\}/);
  // GitHub expands matrix variants in job names. Only support a single hole
  // with a fixed prefix/suffix; never treat arbitrary regex as configuration.
  if (parts.length !== 2 || !parts[0] || !actual.startsWith(parts[0]) || !actual.endsWith(parts[1])) return false;
  const dynamicLength = actual.length - parts[0].length - parts[1].length;
  return dynamicLength > 0 && dynamicLength <= 100;
}

function settleStatus(job, step) {
  if (job?.status !== 'completed') return 'pending';
  if (job.conclusion === 'skipped') return 'skipped';
  if (!step || step.status !== 'completed') return 'unavailable';
  if (step.conclusion === 'failure' && job.conclusion === 'failure') return 'failed';
  if (step.conclusion === 'success' && job.conclusion === 'success') return 'passed';
  return 'unavailable';
}

const LANES = ['build', 'runtime', 'full-l2'];
const OUTCOMES = ['failed', 'pending', 'unavailable', 'passed', 'skipped'];
function combineStatuses(statuses) {
  return OUTCOMES.find((status) => statuses.includes(status)) || 'unavailable';
}

function selectEvidence(selectors, jobs, run) {
  const evidence = [];
  const unmatched = [];
  const unsettled = run.status !== 'completed' ? 'pending' : 'unavailable';
  for (const { lane, jobName, stepName } of selectors) {
    const matches = jobs.filter((job) => job.run_attempt === run.run_attempt && positiveId(job.id) &&
      typeof job.name === 'string' && matchJobName(jobName, job.name));
    if (!matches.length || new Set(matches.map(({ name }) => name)).size !== matches.length ||
        selectors.filter((s) => s.jobName === jobName && s.stepName === stepName).length !== 1) {
      unmatched.push({ lane, status: unsettled, jobName, name: stepName });
      continue;
    }
    for (const job of matches) {
      const steps = (Array.isArray(job.steps) ? job.steps : []).filter(({ name }) => name === stepName);
      const step = steps.length === 1 ? steps[0] : null;
      evidence.push({ jobId: job.id, jobName: cleanText(job.name), jobStatus: cleanText(job.conclusion || job.status),
        lane, name: stepName, number: positiveId(step?.number) ? step.number : null, status: settleStatus(job, step) });
    }
  }
  return { evidence, unmatched };
}

async function loadRun(octokit, repo, workflow, run, signal, bodyAt, now) {
  const params = { ...repoParams(repo.repo), run_id: run.id };
  const source = await bodyAt(run.head_sha);
  const selectors = source ? inspectWorkflow(repo.repo, workflow.path, source.body) : [];
  signal.throwIfAborted();
  const { data: attempt } = await octokit.rest.actions.listJobsForWorkflowRunAttempt({
    ...params, attempt_number: run.run_attempt, per_page: 100
  });
  if (!Array.isArray(attempt?.jobs) || attempt.total_count !== attempt.jobs.length || attempt.jobs.length > 100 ||
      attempt.jobs.some((job) => job.run_id !== run.id)) throw new Error('Incomplete or unrelated workflow jobs response');
  const { evidence, unmatched } = selectEvidence(selectors, attempt.jobs, run);
  signal.throwIfAborted();
  const { data: result } = await octokit.rest.actions.listWorkflowRunArtifacts({ ...params, per_page: MAX_ARTIFACTS });
  if (!Array.isArray(result?.artifacts) || !Number.isSafeInteger(result.total_count) ||
      result.total_count < result.artifacts.length) throw new Error('Unexpected artifacts response');
  return {
    id: run.id, attempt: run.run_attempt, commit: run.head_sha, createdAt: new Date(run.created_at).toISOString(),
    definitionBlob: source?.blob ?? null,
    fetchedAt: new Date().toISOString(), updatedAt: cleanText(run.updated_at),
    settled: run.status === 'completed' && Number.isFinite(Date.parse(run.updated_at)) && now - Date.parse(run.updated_at) >= SETTLE_MS,
    workflowStatus: cleanText(run.conclusion || run.status),
    checks: evidence, unmatched,
    laneResults: Object.fromEntries(LANES.map((lane) => {
      const relevant = [...evidence, ...unmatched].filter((item) => item.lane === lane);
      return [lane, relevant.length ? combineStatuses(relevant.map(({ status }) => status)) : 'unavailable'];
    })),
    artifacts: result.artifacts.slice(0, MAX_ARTIFACTS).filter(({ id }) => positiveId(id)).map((artifact) => ({
      id: artifact.id, name: cleanText(artifact.name), expired: artifact.expired === true,
      expiresAt: Number.isFinite(Date.parse(artifact.expires_at)) ? new Date(artifact.expires_at).toISOString() : null,
      digest: typeof artifact.digest === 'string' && /^sha256:[a-f0-9]{64}$/.test(artifact.digest) ? artifact.digest : null
    })),
    artifactCount: result.total_count
  };
}

function freshInventory(previous, now) {
  const age = now - Date.parse(previous?.discovery?.scannedAt);
  if (previous?.schemaVersion !== 2 || previous.discovery?.org !== ORG || !Array.isArray(previous.repos) ||
      !(age >= 0 && age < DISCOVERY_TTL_MS)) return null;
  return { discovery: previous.discovery, repos: previous.repos.map(({ repo, repoId, workflows }) => ({
    repo, repoId, workflows: workflows.map(({ runs: _runs, ...workflow }) => workflow)
  })) };
}

async function isStillPublic(octokit, repo, signal) {
  try {
    const { data } = await octokit.rest.repos.get(repoParams(repo.repo));
    signal.throwIfAborted();
    if (typeof data?.visibility !== 'string' || typeof data.private !== 'boolean' || !positiveId(data.id)) {
      throw new Error('Unexpected repository visibility response');
    }
    return data.visibility === 'public' && data.private === false && data.id === repo.repoId &&
      data.full_name === repo.repo && !data.archived && !data.disabled;
  } catch (error) {
    signal.throwIfAborted();
    if (error.status === 404) return false;
    throw safeError('Repository visibility check', repo.repo, error);
  }
}

async function fetchSnapshot(octokit, signal, previous, now = Date.now()) {
  const cached = freshInventory(previous, now);
  const inventory = cached || await discover(octokit, signal);
  const repos = await mapBounded(inventory.repos, async (repo) => {
    // Discovery caches workflow definitions, not authorization. An App token
    // may retain access when a repo goes private after a public scan.
    if (cached && !await isStillPublic(octokit, repo, signal)) return null;
    const workflows = [];
    for (const workflow of repo.workflows) {
      try {
        signal.throwIfAborted();
        const listing = await listRuns(octokit, repo, workflow, HISTORY_LIMIT);
        const oldWorkflow = previous?.schemaVersion === 2
          ? previous.repos.find((old) => old.repoId === repo.repoId)?.workflows.find((old) => old.id === workflow.id && old.path === workflow.path)
          : null;
        const bodyCache = new Map();
        const bodyAt = (sha) => {
          if (!bodyCache.has(sha)) bodyCache.set(sha, getBody(octokit, repo.repo, workflow.path, sha));
          return bodyCache.get(sha);
        };
        const runs = [];
        for (const run of listing) {
          signal.throwIfAborted();
          const cached = oldWorkflow?.runs.find((old) => old.id === run.id && old.attempt === run.run_attempt && old.commit === run.head_sha);
          const age = now - Date.parse(cached?.fetchedAt);
          if (cached?.settled && run.status === 'completed' && cached.updatedAt === run.updated_at && age >= 0 && age < RESULT_CACHE_MS) {
            runs.push(cached);
          } else {
            runs.push(await loadRun(octokit, repo, workflow, run, signal, bodyAt, now));
          }
        }
        workflows.push({ ...workflow, runs });
      } catch (error) {
        throw safeError('Run evidence refresh', repo.repo, error);
      }
    }
    return { ...repo, coverageNote: Object.hasOwn(LIMITATIONS, repo.repo) ? LIMITATIONS[repo.repo] : null, workflows };
  }, signal);
  signal.throwIfAborted();
  return { schemaVersion: 2, lastSyncedAt: new Date().toISOString(), discovery: inventory.discovery, repos: repos.filter(Boolean) };
}

module.exports = { HISTORY_LIMIT, LANES, GitHubEvidenceError, combineStatuses, fetchSnapshot };
