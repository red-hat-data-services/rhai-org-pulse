const { Octokit } = require('@octokit/rest');
const { load } = require('js-yaml');
const { namePart, nameParts, expectedNames, matchesJob } = require('./matrix');

const ORG = 'opendatahub-io';
const HISTORY_DAYS = 30;
const HISTORY_LIMIT = 10;
const LANES = ['push', 'pull_request'];
const DISCOVERY_TTL = 24 * 60 * 60 * 1000;
const SCHEMA = 3;
const REPO_NAME = /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,99}$/;
const WORKFLOW_PATH = /^\.github\/workflows\/[\w.-]+\.ya?ml$/;
const GO_LINTER = 'golang.stackrox.io/kube-linter/cmd/kube-linter@';
const SARIF_UPLOAD = 'github/codeql-action/upload-sarif@';
const LINTER_ACTION = 'stackrox/kube-linter-action@';
const CALL_ORGS = [ORG, 'red-hat-data-services'];
const NEUTRAL = new Set(['cancelled', 'skipped', 'neutral', 'stale']);

function createClient(token, signal) {
  return new Octokit({ auth: token, request: { signal }, userAgent: 'org-pulse-kube-linter' });
}

async function list(call, params, key, maxPages) {
  const found = [];
  for (let page = 1; page <= maxPages; page++) {
    const { data } = await call({ ...params, page, per_page: 100 });
    const items = key ? data?.[key] : data;
    if (!Array.isArray(items)) throw new Error('Unexpected GitHub list response');
    found.push(...items);
    if (key && Number.isInteger(data.total_count)) {
      if (found.length >= data.total_count) return found;
      if (items.length < 100) throw new Error('GitHub returned an incomplete list');
    } else if (items.length < 100) return found;
  }
  throw new Error('GitHub list exceeded the refresh page limit');
}

// Stop starting new work after a failure, but settle every outstanding call.
async function mapLimit(items, fn) {
  let index = 0;
  let failure;
  const results = [];
  await Promise.all(Array.from({ length: Math.min(8, items.length) }, async () => {
    while (!failure && index < items.length) {
      const position = index++;
      try {
        results[position] = await fn(items[position]);
      } catch (error) {
        failure ||= error;
      }
    }
  }));
  if (failure) throw failure;
  return results;
}

function runsKubeLinter(script) {
  return script.split('\n').some(line => {
    const tokens = line.trim().split(/\s+/);
    if (tokens[0]?.startsWith('#')) return false;
    for (let i = 0; i < tokens.length; i++) {
      if (i !== 0 && tokens[i - 1] !== '|') continue;
      if (['kube-linter', './kube-linter', 'bin/kube-linter', './bin/kube-linter'].includes(tokens[i]) && tokens[i + 1] === 'lint') return true;
      if (tokens[i] === 'go' && tokens[i + 1] === 'run' && tokens[i + 2]?.startsWith(GO_LINTER) && tokens[i + 3] === 'lint') return true;
    }
    if (tokens[0] !== 'make') return false;
    let index = 1;
    while (tokens[index]?.startsWith('-')) index += ['-f', '--file'].includes(tokens[index]) ? 2 : 1;
    const target = tokens[index]?.replace(/^["']|["']$/g, '');
    return target === 'lint-manifests' || target?.startsWith('lint-manifests/');
  });
}

function inspectWorkflow(source) {
  const { on, jobs } = load(source) || {};
  const triggers = Array.isArray(on) ? on : typeof on === 'string' ? [on] : Object.keys(on || {});
  const result = { events: LANES.filter(event => triggers.includes(event)), jobs: [], calls: [] };
  for (const [id, job] of Object.entries(jobs || {})) {
    const explicit = typeof job?.name === 'string';
    const name = explicit ? job.name : id;
    const metadata = job?.strategy?.matrix === undefined ? {} : { nameParts: [namePart(name, job, explicit)] };
    if (typeof job?.uses === 'string') result.calls.push({ name, uses: job.uses, ...metadata });
    if (!Array.isArray(job?.steps)) continue;
    const lintSteps = [];
    const sarifSteps = [];
    for (const step of job.steps) {
      const uses = typeof step?.uses === 'string' ? step.uses : '';
      const run = typeof step?.run === 'string' ? step.run : '';
      const label = typeof step?.name === 'string' ? step.name : `Run ${uses || run.trim().split('\n')[0]}`;
      if ((run && runsKubeLinter(run)) || uses.toLowerCase().startsWith(LINTER_ACTION)) lintSteps.push(label);
      if (uses.toLowerCase().startsWith(SARIF_UPLOAD)) sarifSteps.push(label);
    }
    if (lintSteps.length) result.jobs.push({ name, lintSteps, sarifSteps, ...metadata });
  }
  return result;
}

function workflowTarget(call, scope) {
  if (call.startsWith('./')) {
    const path = call.slice(2);
    return WORKFLOW_PATH.test(path) ? { ...scope, path } : null;
  }
  const at = call.indexOf('@');
  if (at < 1) return null;
  const [owner, repo, ...segments] = call.slice(0, at).split('/');
  const path = segments.join('/');
  const ref = call.slice(at + 1);
  if (!CALL_ORGS.includes(owner) || !REPO_NAME.test(repo) || !WORKFLOW_PATH.test(path) || !ref || ref.length > 200) return null;
  return { owner, repo, path, ref };
}

async function readWorkflow(repos, target) {
  const { data } = await repos.getContent(target);
  if (data?.encoding !== 'base64' || typeof data.content !== 'string' || data.content.length > 1500000) {
    throw new Error(`Could not inspect workflow ${target.owner}/${target.repo}/${target.path}`);
  }
  // An invalid historical/default-branch YAML file cannot run. Do not let an
  // unrelated invalid workflow poison discovery of the rest of its repo.
  try {
    return inspectWorkflow(Buffer.from(data.content, 'base64').toString('utf8'));
  } catch (error) {
    if (error.name !== 'YAMLException') throw error;
    return null;
  }
}

async function resolveJobs(definition, scope, read, depth = 0) {
  const jobs = [...definition.jobs];
  if (depth >= 2) return jobs;
  for (const call of definition.calls) {
    const target = workflowTarget(call.uses, scope);
    if (!target) continue;
    const callee = await read(target);
    if (!callee) continue;
    for (const job of await resolveJobs(callee, target, read, depth + 1)) {
      jobs.push({ ...job, name: `${call.name} / ${job.name}`, nameParts: [...nameParts(call), ...nameParts(job)] });
    }
  }
  return jobs;
}

async function discover(client, signal, previousRepos = []) {
  const { actions, repos } = client.rest;
  const candidates = await list(repos.listForOrg, { org: ORG, type: 'public' }, null, 5);
  const active = candidates.filter(repo => !repo.archived && !repo.disabled && typeof repo.name === 'string' && REPO_NAME.test(repo.name));
  const publicRepos = new Map(active.map(repo => [`${ORG}/${repo.name}`, Promise.resolve(true)]));
  const reusableCache = new Map();
  async function publicTarget({ owner, repo }) {
    const slug = `${owner}/${repo}`;
    if (!publicRepos.has(slug)) {
      publicRepos.set(slug, repos.get({ owner, repo }).then(({ data }) => data.visibility === 'public').catch(error => {
        if (error.status === 404) return false;
        throw error;
      }));
    }
    return publicRepos.get(slug);
  }
  const found = await mapLimit(active, async repo => {
    signal.throwIfAborted();
    const scope = { owner: ORG, repo: repo.name, ref: repo.default_branch };
    const prior = previousRepos.find(item => item.name === repo.name);
    let files;
    try {
      ({ data: files } = await repos.getContent({ ...scope, path: '.github/workflows' }));
    } catch (error) {
      if (error.status !== 404) throw error;
      if (prior) {
        let parent;
        try {
          ({ data: parent } = await repos.getContent({ ...scope, path: '.github' }));
        } catch (problem) {
          if (problem.status !== 404) throw problem;
          const root = await repos.getContent({ ...scope, path: '' });
          if (!Array.isArray(root.data) || root.data.some(file => file.name === '.github')) throw error;
          return null;
        }
        if (!Array.isArray(parent) || parent.some(file => file.name === 'workflows')) throw error;
      }
      return null;
    }
    if (!Array.isArray(files) || files.length >= 1000) throw new Error('Incomplete workflow directory');
    const source = new Map();
    for (const file of files) {
      if (file.type !== 'file' || typeof file.path !== 'string' || !WORKFLOW_PATH.test(file.path)) continue;
      signal.throwIfAborted();
      const definition = await readWorkflow(repos, { ...scope, path: file.path });
      if (!definition && prior?.workflows.some(workflow => workflow.path === file.path)) {
        throw new Error('Could not parse a previously tracked workflow');
      }
      source.set(file.path, definition);
    }
    async function read(target) {
      if (target.owner === scope.owner && target.repo === scope.repo && target.ref === scope.ref) return source.get(target.path);
      if (!await publicTarget(target)) return null;
      const key = JSON.stringify(target);
      if (!reusableCache.has(key)) {
        reusableCache.set(key, readWorkflow(repos, target).catch(error => {
          if (error.status === 404 && !prior) return null;
          throw error;
        }));
      }
      return reusableCache.get(key);
    }
    const definitions = [];
    for (const [path, definition] of source) {
      if (!definition?.events.length || (!definition.jobs.length && !definition.calls.length)) continue;
      const jobs = await resolveJobs(definition, scope, read);
      if (jobs.length) definitions.push({ path, events: definition.events, jobs });
    }
    if (!definitions.length) return null;
    const workflows = await list(actions.listRepoWorkflows, { owner: ORG, repo: repo.name }, 'workflows', 5);
    const registered = definitions.flatMap(definition => {
      const workflow = workflows.find(item => item.path === definition.path);
      if (!workflow) {
        if (prior?.workflows.some(item => item.path === definition.path)) throw new Error('Tracked workflow is missing from the Actions registry');
        return [];
      }
      if (workflow.state !== 'active' || !Number.isSafeInteger(workflow.id)) return [];
      return [{ ...definition, id: workflow.id, name: workflow.name }];
    });
    return registered.length ? { name: repo.name, branch: repo.default_branch, workflows: registered } : null;
  });
  return found.filter(Boolean).sort((a, b) => a.name.localeCompare(b.name));
}

function summarizeRun(run, jobs, workflow) {
  const checks = [];
  const uploads = [];
  const observedNames = new Map(workflow.jobs.map(definition => [definition, new Set()]));
  let unknownMatrixCoverage = false;
  for (const job of jobs) {
    const candidates = workflow.jobs.filter(item => matchesJob(item, job.name));
    // A shared name cannot reliably identify more than one job definition.
    if (candidates.length !== 1) continue;
    const [definition] = candidates;
    if (observedNames.get(definition).has(job.name)) unknownMatrixCoverage = true;
    observedNames.get(definition).add(job.name);
    for (const step of new Set(definition.lintSteps)) {
      const observed = (job.steps || []).filter(item => item.name === step);
      const expectedCount = definition.lintSteps.filter(item => item === step).length;
      for (let i = 0; i < Math.max(observed.length, expectedCount); i++) {
        const conclusion = observed[i]?.conclusion || (NEUTRAL.has(job.conclusion) ? job.conclusion : null);
        checks.push({ job: job.name, jobId: job.id, jobConclusion: job.conclusion || null, step, conclusion });
      }
    }
    for (const step of job.steps || []) {
      if (definition.sarifSteps.includes(step.name)) uploads.push(step.conclusion);
    }
  }
  if (run.status === 'completed' && !(!jobs.length && NEUTRAL.has(run.conclusion))) {
    for (const [definition, names] of observedNames) {
      const expected = expectedNames(definition);
      if (!expected) {
        unknownMatrixCoverage = true;
        continue;
      }
      for (const name of expected) {
        if (names.has(name)) continue;
        for (const step of new Set(definition.lintSteps)) {
          checks.push({ job: name, jobId: null, jobConclusion: null, step, conclusion: null });
        }
      }
    }
  }
  const evidence = uploads.includes('success') ? 'upload-reported'
    : uploads.includes('failure') ? 'upload-failed'
      : workflow.jobs.some(job => job.sarifSteps.length) ? 'upload-unreported' : 'no-upload-step';
  const conclusions = checks.map(check => check.conclusion);
  let status = 'unavailable';
  if (run.status !== 'completed') status = 'pending';
  else if (conclusions.some(value => value === 'failure' || value === 'timed_out')) status = 'failed';
  else if (!unknownMatrixCoverage && conclusions.length && conclusions.every(value => value === 'success')) status = 'succeeded';
  else if ((conclusions.length && conclusions.every(value => NEUTRAL.has(value))) ||
    (!conclusions.length && NEUTRAL.has(run.conclusion))) status = 'neutral';
  return {
    id: run.id,
    attempt: run.run_attempt,
    number: run.run_number,
    at: run.created_at,
    updatedAt: run.updated_at || run.created_at,
    branch: run.head_branch,
    sha: run.head_sha,
    conclusion: run.conclusion || null,
    status,
    evidence,
    ...(unknownMatrixCoverage ? { unknownMatrixCoverage: true } : {}),
    checks
  };
}

async function getHistory(client, repo, workflow, lane, cached, now, signal) {
  const { actions } = client.rest;
  const scope = { owner: ORG, repo: repo.name };
  const cutoff = new Date(now - HISTORY_DAYS * 24 * 60 * 60 * 1000).toISOString();
  signal.throwIfAborted();
  const { data } = await actions.listWorkflowRuns({
    ...scope, workflow_id: workflow.id, event: lane,
    ...(lane === 'push' ? { branch: repo.branch } : {}),
    created: `>=${cutoff}`, per_page: HISTORY_LIMIT
  });
  if (!Array.isArray(data?.workflow_runs)) throw new Error('Unexpected GitHub workflow runs response');
  const seen = new Set();
  const history = [];
  for (const run of data.workflow_runs) {
    if (!Number.isSafeInteger(run.id) || !Number.isSafeInteger(run.run_attempt) ||
      run.event !== lane || (lane === 'push' && run.head_branch !== repo.branch) ||
      !(Date.parse(run.created_at) >= Date.parse(cutoff)) || seen.has(run.id)) continue;
    seen.add(run.id);
    signal.throwIfAborted();
    const existing = run.status === 'completed' && run.conclusion && cached?.find(item =>
      item.id === run.id && item.attempt === run.run_attempt && item.conclusion === run.conclusion);
    if (existing) history.push(existing);
    else {
      const jobs = run.status === 'completed' ? await list(actions.listJobsForWorkflowRunAttempt, {
        ...scope, run_id: run.id, attempt_number: run.run_attempt
      }, 'jobs', 3) : [];
      history.push(summarizeRun(run, jobs, workflow));
    }
    if (history.length === HISTORY_LIMIT) break;
  }
  return history.sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || b.id - a.id);
}

async function listAnalyses(client, repo, lane, signal) {
  signal.throwIfAborted();
  try {
    const { data } = await client.rest.codeScanning.listRecentAnalyses({
      owner: ORG, repo: repo.name, tool_name: 'kube-linter', per_page: 100,
      ...(lane === 'push' ? { ref: `refs/heads/${repo.branch}` } : {})
    });
    if (!Array.isArray(data)) return { status: 'query-unavailable' };
    return { data };
  } catch (error) {
    signal.throwIfAborted();
    if (error.status === 404 || (error.status === 403 && !error.response?.headers?.['retry-after'] &&
      error.response?.headers?.['x-ratelimit-remaining'] !== '0')) return { status: 'access-unavailable' };
    return { status: 'query-unavailable' };
  }
}

function projectAnalysis(analyses, repo, workflow, lane) {
  if (!workflow.jobs.some(job => job.sarifSteps.length)) return { status: 'no-upload-step' };
  if (!analyses?.data) return { status: analyses?.status || 'query-unavailable' };
  const record = analyses.data.find(item => Number.isSafeInteger(item.id) && !item.error &&
    item.tool?.name?.toLowerCase() === 'kube-linter' && item.analysis_key?.split(':')[0] === workflow.path &&
    (lane === 'push' ? item.ref === `refs/heads/${repo.branch}` : item.ref?.startsWith('refs/pull/')));
  return record ? { status: 'confirmed', id: record.id, at: record.created_at, ref: record.ref } : { status: 'not-confirmed' };
}

async function collect({ client, previous, signal, now = Date.now() }) {
  const inventory = previous?.inventory;
  const cached = previous?.schemaVersion === SCHEMA && inventory && now - Date.parse(inventory.checkedAt) < DISCOVERY_TTL;
  const definitions = cached ? inventory.repos : await discover(client, signal, inventory?.repos);
  const repositories = await mapLimit(definitions, async repo => {
    const old = previous?.repositories?.find(item => item.name === repo.name && item.branch === repo.branch);
    const analyses = {};
    const workflows = [];
    for (const workflow of repo.workflows) {
      const existing = cached ? old?.workflows.find(item => item.id === workflow.id) : null;
      const lanes = {};
      for (const lane of workflow.events) {
        const history = await getHistory(client, repo, workflow, lane, existing?.lanes?.[lane]?.history, now, signal);
        if (workflow.jobs.some(job => job.sarifSteps.length)) analyses[lane] ??= await listAnalyses(client, repo, lane, signal);
        lanes[lane] = { history, codeScanning: projectAnalysis(analyses[lane], repo, workflow, lane) };
      }
      workflows.push({ id: workflow.id, name: workflow.name, path: workflow.path, lanes });
    }
    return { name: repo.name, branch: repo.branch, workflows };
  });
  return {
    schemaVersion: SCHEMA,
    lastSyncedAt: new Date(now).toISOString(),
    inventory: cached ? inventory : { checkedAt: new Date(now).toISOString(), repos: definitions },
    repositories
  };
}

module.exports = { ORG, HISTORY_DAYS, HISTORY_LIMIT, LANES, createClient, collect, inspectWorkflow, resolveJobs, summarizeRun, projectAnalysis };
