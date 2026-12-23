import { describe, it, expect, vi } from 'vitest'

const AdmZip = require('adm-zip')
const {
  createOctokit,
  discoverContractWorkflows,
  extractReportJson,
  fetchWorkflowSnapshot,
  fetchAndStore
} = require('../../../server/api-contracts/github-fetch')
const { REPORTS_KEY, DISCOVERY_KEY } = require('../../../server/api-contracts/storage')

const NOW = new Date('2026-12-18T16:00:00Z').getTime()
const SHA = '8912d5886ed1a38cd7039848d235b4d8fb953641'

function repo(name) {
  return {
    full_name: `opendatahub-io/${name}`,
    name,
    default_branch: 'main',
    archived: false,
    disabled: false
  }
}

function workflow(id, name, path, state = 'active') {
  return {
    id,
    name,
    path,
    state,
    html_url: `https://github.com/opendatahub-io/example/actions/workflows/${id}`
  }
}

function run(id, createdAt, status, conclusion) {
  return {
    id,
    run_number: id,
    status,
    conclusion,
    created_at: createdAt,
    updated_at: createdAt,
    event: 'pull_request',
    head_branch: 'main',
    head_sha: 'a'.repeat(40),
    display_title: 'Contract check',
    html_url: `https://github.com/opendatahub-io/example/actions/runs/${id}`,
    actor: { login: 'octocat' },
    pull_requests: []
  }
}

function job(name, conclusion) {
  return {
    name,
    status: 'completed',
    conclusion,
    started_at: '2026-12-17T18:14:59Z',
    completed_at: '2026-12-17T18:16:06Z',
    html_url: 'https://github.com/opendatahub-io/example/actions/runs/10/job/1'
  }
}

function reportZip(report) {
  const zip = new AdmZip()
  zip.addFile('report.json', Buffer.from(JSON.stringify(report)))
  return zip.toBuffer()
}

function makeStorage(data = {}) {
  const store = JSON.parse(JSON.stringify(data))
  return {
    store,
    async readFromStorage(key) {
      return store[key] ? JSON.parse(JSON.stringify(store[key])) : null
    },
    async writeToStorage(key, value) {
      store[key] = JSON.parse(JSON.stringify(value))
    }
  }
}

function makeOctokit(config = {}) {
  const repos = config.repos || []
  const workflowsByRepo = config.workflowsByRepo || {}
  const contents = config.contents || {}
  const runsByWorkflow = config.runsByWorkflow || {}
  const jobs = config.jobs || []
  const artifacts = config.artifacts || []
  const downloads = config.downloads || {}

  return {
    rest: {
      repos: {
        listForOrg: vi.fn(async ({ page }) => ({ data: page === 1 ? repos : [] })),
        getContent: vi.fn(async ({ repo: repoName, path }) => {
          const content = contents[`${repoName}:${path}`]
          if (content === null || content === undefined) {
            const error = new Error('Not Found')
            error.status = 404
            throw error
          }
          return { data: { type: 'file', encoding: 'base64', content: Buffer.from(content).toString('base64') } }
        })
      },
      actions: {
        listRepoWorkflows: vi.fn(async ({ repo: repoName }) => ({
          data: { workflows: workflowsByRepo[repoName] || [] }
        })),
        listWorkflowRuns: vi.fn(async ({ workflow_id }) => {
          if (config.failRuns) throw new Error('GitHub unavailable')
          return { data: { workflow_runs: runsByWorkflow[workflow_id] || [] } }
        }),
        listJobsForWorkflowRun: vi.fn(async () => ({ data: { jobs } })),
        listWorkflowRunArtifacts: vi.fn(async () => ({ data: { artifacts } })),
        downloadArtifact: vi.fn(async ({ artifact_id }) => ({ data: downloads[artifact_id] }))
      }
    }
  }
}

it('passes the scheduler abort signal to the Octokit transport', async () => {
  const controller = new AbortController()
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('[]', {
    headers: { 'Content-Type': 'application/json' }
  }))
  try {
    const octokit = createOctokit('test-token', controller.signal)
    await octokit.rest.repos.listForOrg({ org: 'opendatahub-io' })
    expect(fetch).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ signal: controller.signal }))
  } finally {
    fetch.mockRestore()
  }
})

describe('discoverContractWorkflows', () => {
  it('includes only workflows that reference the shared harness', async () => {
    const octokit = makeOctokit({
      repos: [repo('alpha'), repo('beta'), repo('gamma'), repo('delta')],
      workflowsByRepo: {
        alpha: [workflow(1, 'API contract', '.github/workflows/api-contract.yml')],
        beta: [workflow(2, 'ODH Deploy Contract', '.github/workflows/odh-deploy-contract.yml')],
        gamma: [workflow(3, 'API contract baseline update', '.github/workflows/api-contract-baseline-update.yml')],
        delta: [workflow(4, 'API contract', '.github/workflows/api-contract.yml')]
      },
      contents: {
        'alpha:.github/workflows/api-contract.yml': 'uses: red-hat-data-services/api-contract-tests/.github/workflows/provider-crd-check.yml@latest',
        'beta:.github/workflows/odh-deploy-contract.yml': 'name: ODH Deploy Contract\njobs:\n  deploy: {}',
        'gamma:.github/workflows/api-contract-baseline-update.yml': 'uses: red-hat-data-services/api-contract-tests/.github/workflows/provider-openapi-check.yml@latest',
        'delta:.github/workflows/api-contract.yml': null
      }
    })

    const discovery = await discoverContractWorkflows({ octokit, org: 'opendatahub-io' })

    expect(discovery.scannedRepoCount).toBe(4)
    expect(discovery.repos).toHaveLength(1)
    expect(discovery.repos[0]).toMatchObject({ repo: 'opendatahub-io/alpha', name: 'alpha' })
    expect(discovery.repos[0].workflows).toHaveLength(1)
    expect(discovery.repos[0].workflows[0].path).toBe('.github/workflows/api-contract.yml')
  })

  it('records repo-level discovery errors without failing the scan', async () => {
    const octokit = makeOctokit({ repos: [repo('alpha'), repo('beta')] })
    octokit.rest.actions.listRepoWorkflows.mockImplementation(async ({ repo: repoName }) => {
      if (repoName === 'alpha') throw new Error('workflow listing failed')
      return { data: { workflows: [] } }
    })

    const discovery = await discoverContractWorkflows({ octokit, org: 'opendatahub-io' })
    expect(discovery.repos).toHaveLength(0)
    expect(discovery.errors[0]).toContain('workflow listing failed')
  })
})

describe('extractReportJson', () => {
  it('reads report.json from an artifact zip', () => {
    const parsed = extractReportJson(reportZip({ status: 'compatible' }))
    expect(parsed).toEqual({ status: 'compatible' })
  })

  it('returns null when the zip has no report', () => {
    const zip = new AdmZip()
    zip.addFile('summary.txt', Buffer.from('no report'))
    expect(extractReportJson(zip.toBuffer())).toBeNull()
  })

  it('skips a normal report entry that exceeds the configured size budget', () => {
    const buffer = reportZip({ status: 'compatible' })
    expect(extractReportJson(buffer, 8)).toBeNull()
    expect(extractReportJson(buffer, 64)).toEqual({ status: 'compatible' })
  })
})

describe('fetchWorkflowSnapshot', () => {
  it('uses the latest completed run for checks and parses report artifacts', async () => {
    const artifactId = 42
    const octokit = makeOctokit({
      runsByWorkflow: {
        1: [
          run(20, '2026-12-17T19:00:00Z', 'in_progress', null),
          run(10, '2026-12-17T18:00:00Z', 'completed', 'success')
        ]
      },
      jobs: [job('api-contract-coverage / coverage', 'success'), job('api-contract (model-registry-v1) / check', 'success')],
      artifacts: [
        { id: artifactId, name: 'contract-report-model-registry-v1', size_in_bytes: 1200, expired: false },
        { id: 43, name: 'contract-report-catalog-v1', size_in_bytes: 1200, expired: true }
      ],
      downloads: {
        [artifactId]: reportZip({
          status: 'compatible',
          contract_id: 'model-registry-v1',
          baselines: [{ sha: SHA, status: 'compared', compatible: true, findings: [] }]
        })
      }
    })

    const { snapshot, reportCount } = await fetchWorkflowSnapshot({
      octokit,
      repoSlug: 'opendatahub-io/model-registry',
      workflow: workflow(1, 'API contract', '.github/workflows/api-contract.yml')
    })

    expect(snapshot.status).toBe('pass')
    expect(snapshot.latestRun).toMatchObject({ id: 20, outcome: 'pending' })
    expect(snapshot.latestResult).toMatchObject({ id: 10, outcome: 'pass' })
    expect(snapshot.checks).toHaveLength(2)
    expect(snapshot.checks.map((check) => check.kind)).toEqual(['coverage', 'openapi'])
    expect(reportCount).toBe(1)
    expect(snapshot.reports[0]).toMatchObject({ contractId: 'model-registry-v1', outcome: 'pass' })
    expect(octokit.rest.actions.downloadArtifact).toHaveBeenCalledTimes(1)
  })
})

describe('fetchAndStore', () => {
  const discovery = {
    fetchedAt: new Date(NOW - 1000).toISOString(),
    org: 'opendatahub-io',
    scannedRepoCount: 1,
    errors: [],
    repos: [{
      repo: 'opendatahub-io/model-registry',
      name: 'model-registry',
      defaultBranch: 'main',
      workflows: [workflow(1, 'API contract', '.github/workflows/api-contract.yml')]
    }]
  }

  it('reuses fresh discovery and writes the reports payload', async () => {
    const storage = makeStorage({ [DISCOVERY_KEY]: discovery })
    const octokit = makeOctokit({
      runsByWorkflow: { 1: [run(10, '2026-12-17T18:00:00Z', 'completed', 'success')] },
      jobs: [job('api-contract (model-registry-v1) / check', 'success')],
      artifacts: [{ id: 42, name: 'contract-report-model-registry-v1', size_in_bytes: 1200, expired: false }],
      downloads: {
        42: reportZip({ status: 'compatible', contract_id: 'model-registry-v1', baselines: [] })
      }
    })

    const result = await fetchAndStore({
      storage,
      octokit,
      org: 'opendatahub-io',
      logger: { log: vi.fn(), warn: vi.fn() },
      now: NOW
    })

    expect(result.status).toBe('success')
    expect(result).toMatchObject({ repoCount: 1, workflowCount: 1, contractReports: 1 })
    expect(octokit.rest.repos.listForOrg).not.toHaveBeenCalled()

    const stored = storage.store[REPORTS_KEY]
    expect(Object.keys(stored.repos)).toEqual(['opendatahub-io--model-registry'])
    expect(stored.repos['opendatahub-io--model-registry']).toMatchObject({
      status: 'pass',
      kinds: ['openapi'],
      reportCount: 1,
      breakingFindings: 0
    })
  })

  it('preserves cached repo data when a workflow fetch fails', async () => {
    const previous = {
      lastSyncedAt: '2026-12-17T16:00:00Z',
      org: 'opendatahub-io',
      repos: {
        'opendatahub-io--model-registry': {
          repo: 'opendatahub-io/model-registry',
          name: 'model-registry',
          status: 'pass',
          kinds: ['openapi'],
          workflowCount: 1,
          checkCount: 1,
          passedChecks: 1,
          failedChecks: 0,
          pendingChecks: 0,
          neutralChecks: 0,
          reportCount: 1,
          breakingFindings: 0,
          validationFindings: 0,
          latestRunAt: '2026-12-17T18:00:00Z',
          latestResultAt: '2026-12-17T18:00:00Z',
          workflows: [{ ...workflow(1, 'API contract', '.github/workflows/api-contract.yml'), status: 'pass' }]
        }
      }
    }
    const storage = makeStorage({ [DISCOVERY_KEY]: discovery, [REPORTS_KEY]: previous })
    const octokit = makeOctokit({ failRuns: true })

    const result = await fetchAndStore({
      storage,
      octokit,
      org: 'opendatahub-io',
      logger: { log: vi.fn(), warn: vi.fn() },
      now: NOW
    })

    expect(result.status).toBe('partial')
    expect(result.errors[0]).toContain('GitHub unavailable')
    const stored = storage.store[REPORTS_KEY]
    expect(stored.repos['opendatahub-io--model-registry'].stale).toBe(true)
    expect(stored.repos['opendatahub-io--model-registry'].status).toBe('pass')
  })

  it('reports a failed artifact read as partial, preserving that workflow and publishing a fresh sibling', async () => {
    const openApi = discovery.repos[0].workflows[0]
    const crd = workflow(2, 'CRD contract', '.github/workflows/crd-contract.yml')
    const fixtureDiscovery = { ...discovery, repos: [{ ...discovery.repos[0], workflows: [openApi, crd] }] }
    const storage = makeStorage({ [DISCOVERY_KEY]: fixtureDiscovery })
    const contractReport = { id: 42, name: 'crd-contract-report', size_in_bytes: 500, expired: false }
    const mock = makeOctokit({
      runsByWorkflow: { 1: [run(10, '2026-12-17T12:00:00Z', 'completed', 'success')],
        2: [run(20, '2026-12-17T13:00:00Z', 'completed', 'success')] },
      downloads: { 42: reportZip({ crd_glob: 'config/*.yaml', status: 'compatible' }) }
    })
    mock.rest.actions.listJobsForWorkflowRun.mockImplementation(async ({ run_id }) => ({
      data: { jobs: [run_id === 20 ? job('CRD contract', 'success') : job('API contract / check', run_id === 11 ? 'failure' : 'success')] }
    }))
    mock.rest.actions.listWorkflowRunArtifacts.mockImplementation(async ({ run_id }) => ({
      data: { artifacts: run_id === 20 ? [contractReport] : [] }
    }))
    const options = { storage, octokit: mock, now: NOW, logger: { log: vi.fn() } }
    await expect(fetchAndStore(options)).resolves.toMatchObject({ status: 'success', contractReports: 1 })

    const listRuns = mock.rest.actions.listWorkflowRuns.getMockImplementation()
    mock.rest.actions.listWorkflowRuns.mockImplementation(async (params) => params.workflow_id === 1
      ? { data: { workflow_runs: [run(11, '2026-12-18T12:00:00Z', 'completed', 'failure')] } }
      : listRuns(params))
    mock.rest.actions.downloadArtifact.mockRejectedValueOnce(Object.assign(new Error('Service unavailable'), { status: 503 }))

    const result = await fetchAndStore(options)
    expect(result).toMatchObject({ status: 'partial', contractReports: 1, failingRepos: 1 })
    expect(result.errors[0]).toContain('Could not read report crd-contract-report: GitHub HTTP 503')
    const updated = storage.store[REPORTS_KEY].repos['opendatahub-io--model-registry']
    expect(updated).toMatchObject({ status: 'fail', stale: true, reportCount: 1 })
    const freshWorkflow = updated.workflows.find(({ id }) => id === openApi.id)
    expect(freshWorkflow).toMatchObject({ status: 'fail', latestResult: { id: 11 } })
    expect(freshWorkflow.stale).not.toBe(true)
    expect(updated.workflows.find(({ id }) => id === crd.id)).toMatchObject({
      status: 'pass', stale: true, reports: [{ contractId: 'config/*.yaml' }]
    })
  })

  it('keeps the last complete inventory when some repos cannot be scanned, and retries discovery', async () => {
    const expired = { ...discovery, fetchedAt: '2026-12-16T16:00:00Z' }
    const storage = makeStorage({ [DISCOVERY_KEY]: expired })
    const path = '.github/workflows/api-contract.yml'
    const octokit = makeOctokit({
      repos: [repo('model-registry'), repo('feast')],
      workflowsByRepo: { feast: [workflow(2, 'API contract', path)] },
      contents: { [`feast:${path}`]: 'uses: red-hat-data-services/api-contract-tests' }
    })
    const listWorkflows = octokit.rest.actions.listRepoWorkflows.getMockImplementation()
    octokit.rest.actions.listRepoWorkflows.mockImplementation(async (params) => {
      if (params.repo === 'model-registry') throw new Error('temporary GitHub error')
      return listWorkflows(params)
    })
    const args = { storage, octokit, logger: { log: vi.fn() }, now: NOW }

    const partial = await fetchAndStore(args)

    expect(partial).toMatchObject({ status: 'partial', cache: 'stale', repoCount: 1 })
    expect(partial.errors[0]).toContain('model-registry: temporary GitHub error')
    expect(storage.store[DISCOVERY_KEY]).toEqual(expired)
    expect(Object.keys(storage.store[REPORTS_KEY].repos)).toEqual(['opendatahub-io--model-registry'])

    octokit.rest.actions.listRepoWorkflows.mockImplementation(listWorkflows)
    const recovered = await fetchAndStore(args)

    expect(recovered).toMatchObject({ status: 'success', cache: 'refreshed', repoCount: 1 })
    expect(Object.keys(storage.store[REPORTS_KEY].repos)).toEqual(['opendatahub-io--feast'])
    expect(octokit.rest.repos.listForOrg).toHaveBeenCalledTimes(2)
  })

  it.each([undefined, { ...discovery, errors: ['older partial scan'] }])(
    'does not publish an incomplete inventory without a complete cache', async (incomplete) => {
      const previous = { org: 'opendatahub-io', repos: { previous: { repo: 'opendatahub-io/previous' } } }
      const storage = makeStorage({ [DISCOVERY_KEY]: incomplete, [REPORTS_KEY]: previous })
      const path = '.github/workflows/api-contract.yml'
      const octokit = makeOctokit({
        repos: [repo('model-registry'), repo('feast')],
        workflowsByRepo: {
          'model-registry': [workflow(1, 'API contract', path)],
          feast: [workflow(2, 'API contract', path)]
        },
        contents: { [`feast:${path}`]: 'uses: red-hat-data-services/api-contract-tests' }
      })
      octokit.rest.repos.getContent.mockRejectedValueOnce(new Error('workflow content unavailable'))

      await expect(fetchAndStore({ storage, octokit, now: NOW })).rejects.toThrow('Incomplete workflow discovery')

      expect(storage.store[DISCOVERY_KEY]).toEqual(incomplete)
      expect(storage.store[REPORTS_KEY]).toEqual(previous)
    }
  )

  it('never publishes a report snapshot when a pending GitHub read returns after cancellation', async () => {
    const storage = makeStorage({ [DISCOVERY_KEY]: discovery })
    const octokit = makeOctokit()
    const abort = new AbortController()
    octokit.rest.actions.listWorkflowRuns.mockImplementationOnce(async () => {
      abort.abort(new Error('Refresh timed out'))
      return { data: { workflow_runs: [] } }
    })

    await expect(fetchAndStore({ storage, octokit, signal: abort.signal, now: NOW }))
      .rejects.toThrow('Refresh timed out')
    expect(storage.store[REPORTS_KEY]).toBeUndefined()
  })

  it('does not overwrite data when discovery finds no workflows', async () => {
    const emptyDiscovery = { ...discovery, repos: [] }
    const storage = makeStorage({ [DISCOVERY_KEY]: emptyDiscovery })
    const result = await fetchAndStore({
      storage,
      octokit: makeOctokit(),
      org: 'opendatahub-io',
      logger: { log: vi.fn(), warn: vi.fn() },
      now: NOW
    })

    expect(result.status).toBe('no_workflows')
    expect(storage.store[REPORTS_KEY]).toBeUndefined()
  })
})
