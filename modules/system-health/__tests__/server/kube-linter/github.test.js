import { describe, expect, it, vi } from 'vitest'

const { collect, inspectWorkflow, resolveJobs, summarizeRun, projectAnalysis } = require('../../../server/kube-linter/github')
const now = Date.parse('2026-01-05T12:00:00Z')
const at = '2026-01-05T09:00:00Z'
const signal = new AbortController().signal
const path = '.github/workflows/lint.yml'
const reusable = '.github/workflows/profile-check.yml'
const source = `
on: [pull_request, push]
jobs:
  profiles:
    steps:
      - name: Discover lint profiles
        run: make -s print-lint-profiles
  fixtures:
    steps:
      - name: Check fixture controls
        run: make lint-kube-linter-fixtures
  lint:
    name: kube-linter (\${{ matrix.profile }})
    strategy:
      matrix:
        profile: [sample-profile]
    steps:
      - name: Lint manifests
        run: |
          bin/kustomize build config/default | kube-linter lint -
      - name: Publish SARIF
        uses: github/codeql-action/upload-sarif@v4
`
const definition = inspectWorkflow(source)

function run(overrides = {}) {
  return { id: 10, run_attempt: 1, event: 'push', head_branch: 'dev', status: 'completed', conclusion: 'success', created_at: at, ...overrides }
}

function job(lint, upload, name = 'kube-linter (sample-profile)') {
  return { id: 5, name, steps: [{ name: 'Lint manifests', conclusion: lint }, { name: 'Publish SARIF', conclusion: upload }] }
}

function file(text) {
  return { encoding: 'base64', content: Buffer.from(text).toString('base64') }
}

function makeClient() {
  return { rest: {
    repos: {
      listForOrg: vi.fn().mockResolvedValue({ data: [
        { name: 'sample-repo', default_branch: 'dev' }, { name: 'archived-repo', archived: true }
      ] }),
      getContent: vi.fn(async options => ({ data: options.path === '.github/workflows' ? [{ type: 'file', path }] : file(source) }))
    },
    actions: {
      listRepoWorkflows: vi.fn().mockResolvedValue({ data: { workflows: [{ path, id: 1, name: 'Manifest validation', state: 'active' }] } }),
      listWorkflowRuns: vi.fn(async ({ event }) => ({ data: { workflow_runs: [run(event === 'push' ? {} : { id: 11, event, head_branch: 'fork' })] } })),
      listJobsForWorkflowRunAttempt: vi.fn().mockResolvedValue({ data: { jobs: [job('success', 'success')] } })
    },
    codeScanning: { listRecentAnalyses: vi.fn().mockResolvedValue({ data: [] }) }
  } }
}

describe('kube-linter GitHub collector', () => {
  it('recognizes a mixed workflow’s piped kube-linter invocation, not setup or fixture controls', () => {
    expect(definition).toEqual({ events: ['push', 'pull_request'], calls: [], jobs: [{
      name: 'kube-linter (${{ matrix.profile }})', lintSteps: ['Lint manifests'], sarifSteps: ['Publish SARIF'],
      nameParts: [{ template: 'kube-linter (${{ matrix.profile }})', names: ['kube-linter (sample-profile)'] }]
    }] })
    expect(inspectWorkflow(`on: pull_request\njobs:\n  lint:\n    steps:\n      - run: make -f Makefile.rhai "lint-manifests/$PROFILE"\n`))
      .toEqual({ events: ['pull_request'], calls: [], jobs: [{ name: 'lint', lintSteps: ['Run make -f Makefile.rhai "lint-manifests/$PROFILE"'], sarifSteps: [] }] })
  })

  it('discovers local reusable invocations, but only attributes actual called lint steps and not caller/job outcomes', async () => {
    const client = makeClient()
    client.rest.repos.getContent.mockImplementation(async ({ path: requested }) => ({ data: requested === '.github/workflows'
      ? [{ type: 'file', path }, { type: 'file', path: reusable }]
      : file(requested === reusable ? source.replace('[pull_request, push]', 'workflow_call') :
        `on: push\njobs:\n  validation:\n    uses: ./${reusable}\n`) }))
    client.rest.actions.listJobsForWorkflowRunAttempt.mockResolvedValue({ data: { jobs: [
      job('failure', 'success', 'validation / kube-linter (sample-profile)'), job('success', 'success', 'unrelated / kube-linter (sample-profile)')
    ] } })
    const snapshot = await collect({ client, signal, now })
    expect(snapshot.repositories[0].workflows).toHaveLength(1)
    expect(snapshot.repositories[0].workflows[0].lanes.push.history).toMatchObject([{
      status: 'failed', checks: [{ job: 'validation / kube-linter (sample-profile)', conclusion: 'failure' }]
    }])
  })

  it('resolves public org-qualified workflow references at the declared ref and does not follow arbitrary paths', async () => {
    const caller = inspectWorkflow(`on: push\njobs:\n  check:\n    uses: opendatahub-io/shared/${reusable}@v1\n  ignored:\n    uses: other-owner/shared/${reusable}@v1\n`)
    const read = vi.fn().mockResolvedValue(definition)
    const jobs = await resolveJobs(caller, { owner: 'opendatahub-io', repo: 'sample', ref: 'main' }, read)
    expect(read).toHaveBeenCalledExactlyOnceWith({ owner: 'opendatahub-io', repo: 'shared', path: reusable, ref: 'v1' })
    expect(jobs[0].name).toBe('check / kube-linter (${{ matrix.profile }})')
  })

  it('distinguishes lint step status, workflow conclusion, and SARIF upload', () => {
    expect(summarizeRun(run({ conclusion: 'failure' }), [job('success', 'failure')], definition))
      .toMatchObject({ status: 'succeeded', conclusion: 'failure', evidence: 'upload-failed' })
    expect(summarizeRun(run(), [job('success', 'success', 'fixtures')], definition))
      .toMatchObject({ status: 'unavailable', evidence: 'upload-unreported', checks: [{ jobId: null, conclusion: null }] })
    expect(summarizeRun(run(), [job('success', 'skipped'), job('failure', 'success')], definition))
      .toMatchObject({ status: 'failed', evidence: 'upload-reported' })
    expect(summarizeRun(run(), [job('skipped', 'skipped')], definition).status).toBe('neutral')
    expect(summarizeRun(run({ status: 'in_progress' }), [], definition).status).toBe('pending')
  })

  it('attributes multi-axis matrix jobs and requires every expected variant for a pass', () => {
    const multiAxis = inspectWorkflow(source
      .replace('(${{ matrix.profile }})', '(${{ matrix.os }}-${{ matrix.profile }})')
      .replace('profile: [sample-profile]', `os: [linux, mac]
        profile: [a, b]
        exclude: [{ os: mac, profile: b }]
        include: [{ os: linux, profile: covered } ]`))
    const labels = ['linux-a', 'linux-b', 'mac-a', 'linux-covered']
    const jobs = labels.map((label, index) => ({ ...job('success', 'success', `kube-linter (${label})`), id: index + 1 }))
    expect(summarizeRun(run(), jobs, multiAxis)).toMatchObject({ status: 'succeeded', checks: labels.map(label => ({ job: `kube-linter (${label})`, conclusion: 'success' })) })
    const incomplete = summarizeRun(run(), jobs.slice(0, -1), multiAxis)
    expect(incomplete).toMatchObject({ status: 'unavailable' })
    expect(incomplete.checks).toContainEqual({ job: 'kube-linter (linux-covered)', jobId: null, jobConclusion: null, step: 'Lint manifests', conclusion: null })
    expect(incomplete.checks).not.toContainEqual(expect.objectContaining({ job: 'kube-linter (mac-b)' }))
  })

  it('attributes multiple expressions in a dynamic reusable job name without claiming complete coverage', async () => {
    const dynamic = inspectWorkflow(source
      .replace('(${{ matrix.profile }})', '(${{ matrix.os }}-${{ matrix.profile }})')
      .replace('matrix:\n        profile: [sample-profile]', 'matrix: ${{ fromJSON(needs.profiles.outputs.matrix) }}'))
    const caller = inspectWorkflow(`on: push\njobs:\n  validation:\n    uses: ./${reusable}\n`)
    const jobs = await resolveJobs(caller, { owner: 'opendatahub-io', repo: 'sample', ref: 'main' }, async () => dynamic)
    const actual = 'validation / kube-linter (linux-sample)'
    const unrelated = job('failure', 'skipped', 'unrelated / kube-linter (linux-sample)')
    expect(summarizeRun(run(), [job('success', 'success', actual), unrelated], { jobs })).toMatchObject({
      status: 'unavailable', unknownMatrixCoverage: true, checks: [{ job: actual, conclusion: 'success' }]
    })
    expect(summarizeRun(run(), [job('failure', 'success', actual)], { jobs }).status).toBe('failed')
  })

  it('separates push and PR histories, filters branch and window, and reuses only the same completed attempts', async () => {
    const client = makeClient()
    const { repos, actions } = client.rest
    actions.listWorkflowRuns.mockImplementation(async ({ event }) => ({ data: { workflow_runs: event === 'push' ? [
      run({ id: 20, head_branch: 'main' }), run({ id: 21, event: 'pull_request' }),
      run({ id: 22, created_at: '2025-11-01T00:00:00Z' }), run({ run_attempt: 2 }), run(),
      ...Array.from({ length: 12 }, (_, index) => run({ id: 30 + index }))
    ] : [run({ id: 50, event, head_branch: 'fork' })] } }))
    const first = await collect({ client, signal, now })
    const { lanes } = first.repositories[0].workflows[0]
    expect(lanes.push.history).toHaveLength(10)
    expect(lanes.pull_request.history).toMatchObject([{ id: 50, branch: 'fork' }])
    expect(actions.listWorkflowRuns).toHaveBeenCalledWith(expect.objectContaining({ branch: 'dev', event: 'push', per_page: 10 }))
    expect(actions.listWorkflowRuns.mock.calls.find(([arg]) => arg.event === 'pull_request')[0]).not.toHaveProperty('branch')
    expect(actions.listJobsForWorkflowRunAttempt).toHaveBeenCalledWith(expect.objectContaining({ run_id: 10, attempt_number: 2 }))
    expect(actions.listJobsForWorkflowRunAttempt).not.toHaveBeenCalledWith(expect.objectContaining({ run_id: 10, attempt_number: 1 }))
    await collect({ client, signal, now: now + 1000, previous: first })
    expect(repos.listForOrg).toHaveBeenCalledTimes(1)
    expect(actions.listJobsForWorkflowRunAttempt).toHaveBeenCalledTimes(11)
  })

  it('confirms only matching analysis records and does not count findings or infer access from upload status', () => {
    const analyses = { data: [
      { id: 1, tool: { name: 'kube-linter' }, ref: 'refs/pull/9/merge', analysis_key: `${path}:lint` },
      { id: 2, tool: { name: 'kube-linter' }, ref: 'refs/heads/dev', analysis_key: '.github/workflows/other.yml:lint' },
      { id: 3, tool: { name: 'kube-linter' }, ref: 'refs/heads/dev', analysis_key: `${path}:lint`, results_count: 15 }
    ] }
    const workflow = { path, jobs: definition.jobs }
    expect(projectAnalysis(analyses, { branch: 'dev' }, workflow, 'push')).toMatchObject({ status: 'confirmed', id: 3 })
    expect(projectAnalysis(analyses, { branch: 'dev' }, workflow, 'pull_request')).toMatchObject({ status: 'confirmed', id: 1 })
    expect(projectAnalysis(analyses, { branch: 'main' }, workflow, 'push')).toEqual({ status: 'not-confirmed' })
    expect(projectAnalysis({ status: 'access-unavailable' }, {}, workflow, 'push')).toEqual({ status: 'access-unavailable' })
  })

  it('rejects incomplete discovery instead of replacing the tracked inventory', async () => {
    const client = makeClient()
    const first = await collect({ client, signal, now })
    client.rest.actions.listRepoWorkflows.mockResolvedValueOnce({ data: { total_count: 2, workflows: [] } })
    const refreshed = { client, signal, now: now + 25 * 60 * 60 * 1000, previous: first }
    await expect(collect(refreshed)).rejects.toThrow('incomplete list')
    const missing = Object.assign(new Error('not found'), { status: 404 })
    client.rest.repos.getContent.mockRejectedValueOnce(missing).mockResolvedValueOnce({ data: [{ name: 'workflows' }] })
    await expect(collect(refreshed)).rejects.toThrow('not found')
  })
})
