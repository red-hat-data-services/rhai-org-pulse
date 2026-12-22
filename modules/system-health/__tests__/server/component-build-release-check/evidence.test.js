const { fetchSnapshot, HISTORY_LIMIT } = require('../../../server/component-build-release-check/github-fetch');
const { readDetail, readSummary, REPORTS_KEY, validRepoKey } = require('../../../server/component-build-release-check/storage');

const SHA = 'a'.repeat(40);
const PR_SHA = 'b'.repeat(40);
const BLOB = 'c'.repeat(40);
const PATH = '.github/workflows/pr-build-validation.yml';
const yaml = `name: Konflux Build Simulation
on: [pull_request]
jobs:
  image:
    name: Build image
    steps:
      - name: Build Konflux image
        run: ./scripts/validate-build.sh image
  operator-integration:
    name: Operator Integration (KinD)
    steps:
      - name: Validate operator integration
        run: ./scripts/validate-build.sh operator
  summary:
    name: Build Validation Summary
    steps:
      - name: Build summary
        run: ./scripts/validate-build.sh fake-summary
`;
const misleading = 'on: [pull_request]\njobs:\n  summary:\n    steps:\n      - name: Konflux simulator\n        run: echo passed\n';
const repo = (name, id, extra = {}) => ({ full_name: `opendatahub-io/${name}`, id, default_branch: 'main', private: false, ...extra });
const workflow = (id, path = PATH) => ({ id, path, name: 'PR Build Validation', state: 'active' });
const run = (id, fields = {}) => ({
  id, run_attempt: 1, event: 'pull_request', path: PATH, workflow_id: 101, repository: { id: 1 },
  created_at: new Date(Date.UTC(2026, 10, id)).toISOString(), head_sha: PR_SHA, status: 'completed', conclusion: 'success',
  ...fields
});
const step = (name, conclusion = 'success') => ({ name, number: 7, status: 'completed', conclusion });
const job = (runId, name, steps, fields = {}) => ({
  id: name.startsWith('Operator') ? 203 : 202, run_attempt: 1, run_id: runId, name, status: 'completed', conclusion: 'success', steps,
  ...fields
});
const build = (id) => job(id, 'Build image', [step('Build Konflux image')]);
const runtime = (id, conclusion = 'success', attempt = 1) => job(id, 'Operator Integration (KinD)', [step('Validate operator integration', conclusion)],
  { conclusion, run_attempt: attempt });
const body = (content) => ({ data: { type: 'file', encoding: 'base64', sha: BLOB, content: Buffer.from(content).toString('base64') } });
const notFound = () => Object.assign(new Error('missing'), { status: 404 });

function mockGitHub(runs = [], jobsById = {}) {
  return { rest: {
    repos: {
      listForOrg: vi.fn(async () => ({ data: [repo('model-registry', 1), repo('unrelated', 2), repo('archived', 3, { archived: true }), repo('pr-only', 4)] })),
      get: vi.fn(async ({ repo: name }) => ({ data: repo(name, name === 'model-registry' ? 1 : 4, { visibility: 'public' }) })),
      getBranch: vi.fn(async () => ({ data: { commit: { sha: SHA } } })),
      getContent: vi.fn(async ({ repo, ref }) => {
        if (repo === 'pr-only' && ref === SHA) throw notFound();
        return body(repo === 'unrelated' ? misleading : yaml);
      })
    },
    actions: {
      listRepoWorkflows: vi.fn(async ({ repo }) => ({ data: { workflows: [workflow({ 'model-registry': 101, unrelated: 102, 'pr-only': 104 }[repo])] } })),
      listWorkflowRuns: vi.fn(async ({ repo }) => ({ data: { workflow_runs: repo === 'model-registry' ? runs : [run(40, { workflow_id: 104, repository: { id: 4 } })] } })),
      listJobsForWorkflowRunAttempt: vi.fn(async ({ run_id }) => {
        const jobs = jobsById[run_id] || [];
        return { data: { jobs, total_count: jobs.length } };
      }),
      listWorkflowRunArtifacts: vi.fn(async () => ({ data: { artifacts: [], total_count: 0 } }))
    }
  } };
}
const fetchFrom = (github, previous, now) => fetchSnapshot(github, new AbortController().signal, previous, now);
const storageFor = (snapshot) => ({ readFromStorage: async (key) => key === REPORTS_KEY ? snapshot : null });

describe('component build release check discovery and evidence', () => {
  it('scans public non-archived repos, verifies bodies, and marks a real PR-only definition separately', async () => {
    const github = mockGitHub();
    const snapshot = await fetchFrom(github);
    expect(snapshot.discovery).toMatchObject({ org: 'opendatahub-io', scannedRepoCount: 3, candidateCount: 3 });
    expect(snapshot.repos.map((entry) => entry.repo)).toEqual(['opendatahub-io/model-registry', 'opendatahub-io/pr-only']);
    expect(snapshot.repos[1].workflows[0]).toMatchObject({ reviewedRunId: 40, definitionRef: PR_SHA, lanes: ['build'] });
    expect(github.rest.actions.listRepoWorkflows).not.toHaveBeenCalledWith(expect.objectContaining({ repo: 'archived' }));
    expect(github.rest.actions.listWorkflowRuns).not.toHaveBeenCalledWith(expect.objectContaining({ repo: 'unrelated' }));
  });

  it('classifies concrete steps and keeps build, runtime and full L2 distinct; green aggregate and missing artifacts never imply runtime success', async () => {
    const github = mockGitHub([run(1), run(2), run(3), run(4)], {
      1: [job(1, 'Build Validation Summary', [step('Build summary')])],
      2: [build(2), job(2, 'Operator Integration (KinD)', [], { conclusion: 'skipped' })],
      3: [build(3), runtime(3)],
      4: [build(4), runtime(4, 'failure')]
    });
    github.rest.actions.listWorkflowRunArtifacts.mockImplementation(async ({ run_id }) => ({ data: run_id === 4
      ? { artifacts: [{ id: 900, name: 'example-log', expired: false, archive_download_url: 'https://NOT-USED' }], total_count: 1 }
      : { artifacts: [], total_count: 0 } }));
    const snapshot = await fetchFrom(github);
    const summary = await readSummary(storageFor(snapshot));
    const registry = summary.repos[0];
    expect(registry.lanes.runtime).toMatchObject({ status: 'failed', passed: 1, failed: 1 });
    expect(registry.lanes.runtime.trend.map(({ status }) => status)).toEqual(['failed', 'passed', 'skipped', 'unavailable']);
    expect(summary).toMatchObject({ totals: { repos: 2, workflows: 2, build: 2, runtime: 1, fullL2: 0, failing: 1 } });
    expect(registry).not.toHaveProperty('workflows');
    const detail = await readDetail(storageFor(snapshot), 'opendatahub-io--model-registry');
    const latest = detail.workflows[0].runs[0];
    expect(latest).toMatchObject({ laneResults: { build: 'passed', runtime: 'failed', 'full-l2': 'unavailable' }, artifactCount: 1 });
    expect(latest.jobs[1].steps[0].url).toBe('https://github.com/opendatahub-io/model-registry/actions/runs/4/job/203#step:7:1');
    expect(latest.artifacts[0].url).toBe('https://github.com/opendatahub-io/model-registry/actions/runs/4/artifacts/900');
    expect(JSON.stringify(snapshot)).not.toContain('NOT-USED');
  });

  it('does not use a job from a previous attempt or promote a run with an unavailable source body', async () => {
    const github = mockGitHub([run(1, { run_attempt: 2 }), run(2, { head_sha: 'd'.repeat(40) })], { 1: [runtime(1)], 2: [runtime(2)] });
    github.rest.repos.getContent.mockImplementation(async ({ repo, ref }) => {
      if (ref === 'd'.repeat(40)) throw notFound();
      return body(repo === 'unrelated' ? misleading : yaml);
    });
    const snapshot = await fetchFrom(github);
    const runs = snapshot.repos[0].workflows[0].runs;
    expect(github.rest.actions.listJobsForWorkflowRunAttempt).toHaveBeenCalledWith(expect.objectContaining({ run_id: 1, attempt_number: 2 }));
    expect(runs.every((run) => run.checks.length === 0 && run.laneResults.runtime === 'unavailable')).toBe(true);
    expect(runs[0].definitionBlob).toBeNull();
  });

  it('bounds history and reuses verified discovery until its TTL', async () => {
    const github = mockGitHub(Array.from({ length: HISTORY_LIMIT + 2 }, (_, index) => run(index + 1)));
    const snapshot = await fetchFrom(github);
    const time = Date.parse(snapshot.discovery.scannedAt) + 100;
    await fetchFrom(github, snapshot, time);
    expect(github.rest.repos.listForOrg).toHaveBeenCalledTimes(1);
    expect(github.rest.repos.get).toHaveBeenCalledTimes(2);
    expect(snapshot.repos[0].workflows[0].runs).toHaveLength(HISTORY_LIMIT);
    expect(snapshot.repos[0].workflows[0].runs[0].id).toBe(HISTORY_LIMIT + 2);
    expect(github.rest.actions.listWorkflowRuns).toHaveBeenCalledWith(expect.objectContaining({ per_page: HISTORY_LIMIT, event: 'pull_request' }));
  });

  it('revalidates visibility before any Actions calls or reuse of cached repository evidence', async () => {
    const github = mockGitHub([run(1)], { 1: [build(1)] });
    const initial = await fetchFrom(github);
    const { repos, actions } = github.rest;
    const time = Date.parse(initial.discovery.scannedAt) + 100;
    const get = repos.get.getMockImplementation();
    repos.get.mockImplementation(async (params) => params.repo === 'model-registry'
      ? { data: repo(params.repo, 1, { visibility: 'private', private: true }) }
      : get(params));
    actions.listWorkflowRuns.mockClear();
    actions.listJobsForWorkflowRunAttempt.mockClear();
    actions.listWorkflowRunArtifacts.mockClear();

    const next = await fetchFrom(github, initial, time);
    expect(next.repos.map(({ repo }) => repo)).toEqual(['opendatahub-io/pr-only']);
    for (const operation of [actions.listWorkflowRuns, actions.listJobsForWorkflowRunAttempt, actions.listWorkflowRunArtifacts]) {
      expect(operation).not.toHaveBeenCalledWith(expect.objectContaining({ repo: 'model-registry' }));
    }
    repos.get.mockRejectedValue(notFound());
    expect((await fetchFrom(github, initial, time)).repos).toEqual([]);
    repos.get.mockRejectedValue(Object.assign(new Error('API unavailable'), { status: 503 }));
    await expect(fetchFrom(github, initial, time)).rejects.toThrow(/Repository visibility check.*503/);
  });

  it('fails a partial org scan, unrelated run or incomplete jobs response rather than publishing partial inventory', async () => {
    const discovery = mockGitHub();
    discovery.rest.actions.listRepoWorkflows.mockRejectedValueOnce(Object.assign(new Error('transient'), { status: 503 }));
    await expect(fetchFrom(discovery)).rejects.toThrow(/Workflow discovery.*503/);
    const wrongRun = mockGitHub([run(1, { repository: { id: 2 } })]);
    await expect(fetchFrom(wrongRun)).rejects.toThrow(/Run evidence refresh/);
    const github = mockGitHub([run(1)]);
    github.rest.actions.listJobsForWorkflowRunAttempt.mockResolvedValue({ data: { jobs: [build(1)], total_count: 101 } });
    await expect(fetchFrom(github)).rejects.toThrow(/Run evidence refresh/);
  });

  it.each(['owner--', '--repo', 'owner--../x', 'owner--repo\n', '__proto__', '-'.repeat(100_000)])('rejects malformed repo keys', (key) => {
    expect(validRepoKey(key)).toBe(false);
  });
});
