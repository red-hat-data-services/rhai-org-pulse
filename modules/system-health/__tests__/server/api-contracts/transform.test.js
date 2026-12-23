import { describe, it, expect } from 'vitest'

const {
  isContractWorkflow,
  isOnboardedWorkflowContent,
  runOutcome,
  repoStatus,
  statusFromReport,
  jobKind,
  summarizeReport,
  buildChecks,
  checkOutcome,
  buildWorkflowSnapshot,
  buildRepoPayloads,
  computeTotals,
  buildRecentFailures
} = require('../../../server/api-contracts/transform')

const SHA = '8912d5886ed1a38cd7039848d235b4d8fb953641'

function job(name, conclusion = 'success', status = 'completed') {
  return {
    name,
    status,
    conclusion,
    started_at: '2026-12-17T18:14:59Z',
    completed_at: '2026-12-17T18:16:06Z',
    html_url: 'https://github.com/opendatahub-io/model-registry/actions/runs/1/job/2'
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
    html_url: `https://github.com/opendatahub-io/model-registry/actions/runs/${id}`,
    actor: { login: 'octocat' },
    pull_requests: []
  }
}

describe('isContractWorkflow', () => {
  it('accepts provider and consumer contract workflow names', () => {
    expect(isContractWorkflow({ path: '.github/workflows/api-contract.yml', name: 'API contract' })).toBe(true)
    expect(isContractWorkflow({ path: '.github/workflows/model-registry-contract.yml', name: 'Contract / Model Registry' })).toBe(true)
    expect(isContractWorkflow({ path: '.github/workflows/api-contract.yaml', name: 'API contract checks' })).toBe(true)
  })

  it('rejects baseline-update and unrelated workflows', () => {
    expect(isContractWorkflow({ path: '.github/workflows/api-contract-baseline-update.yml', name: 'API contract baseline update' })).toBe(false)
    expect(isContractWorkflow({ path: '.github/workflows/lint.yml', name: 'Lint' })).toBe(false)
  })
})

describe('isOnboardedWorkflowContent', () => {
  it('detects the shared harness in provider and consumer workflows', () => {
    expect(isOnboardedWorkflowContent('uses: red-hat-data-services/api-contract-tests/.github/workflows/provider-crd-check.yml@latest')).toBe(true)
    expect(isOnboardedWorkflowContent('pnpm exec odh-ct-bff-consumer --bff-dir x')).toBe(true)
    expect(isOnboardedWorkflowContent('working-directory: packages/model-registry/contract-tests')).toBe(true)
  })

  it('rejects unrelated contract gates', () => {
    expect(isOnboardedWorkflowContent('name: ODH Deploy Contract\nsteps:\n  - run: ./odh/scripts/check.sh')).toBe(false)
    expect(isOnboardedWorkflowContent('')).toBe(false)
  })
})

describe('run outcomes and status rollups', () => {
  it('maps GitHub conclusions to dashboard outcomes', () => {
    expect(runOutcome(run(1, '2026-12-17T00:00:00Z', 'completed', 'success'))).toBe('pass')
    expect(runOutcome(run(1, '2026-12-17T00:00:00Z', 'completed', 'failure'))).toBe('fail')
    expect(runOutcome(run(1, '2026-12-17T00:00:00Z', 'completed', 'timed_out'))).toBe('fail')
    expect(runOutcome(run(1, '2026-12-17T00:00:00Z', 'completed', 'action_required'))).toBe('pending')
    expect(runOutcome(run(1, '2026-12-17T00:00:00Z', 'completed', 'cancelled'))).toBe('neutral')
    expect(runOutcome(run(1, '2026-12-17T00:00:00Z', 'in_progress', null))).toBe('pending')
    expect(runOutcome(null)).toBe('no-runs')
  })

  it('derives repo status with fail > pending > no-runs > pass precedence', () => {
    expect(repoStatus([])).toBe('no-runs')
    expect(repoStatus([{ state: 'active', status: 'pass' }])).toBe('pass')
    expect(repoStatus([{ state: 'active', status: 'pass' }, { state: 'active', status: 'pending' }])).toBe('pending')
    expect(repoStatus([{ state: 'active', status: 'pending' }, { state: 'active', status: 'fail' }])).toBe('fail')
    expect(repoStatus([{ state: 'active', status: 'pass' }, { state: 'disabled', status: 'pass' }])).toBe('fail')
    expect(repoStatus([{ state: 'active', status: 'no-runs' }])).toBe('no-runs')
  })

  it('maps report statuses', () => {
    expect(statusFromReport({ status: 'compatible' })).toBe('pass')
    expect(statusFromReport({ status: 'new' })).toBe('pass')
    expect(statusFromReport({ status: 'breaking' })).toBe('fail')
    expect(statusFromReport({ status: 'error' })).toBe('fail')
    expect(statusFromReport({ status: 'mystery' })).toBe('pending')
  })
})

describe('jobKind', () => {
  it('classifies reusable workflow jobs', () => {
    expect(jobKind('api-contract (model-registry-v1) / check')).toBe('openapi')
    expect(jobKind('api-contract-coverage / coverage')).toBe('coverage')
    expect(jobKind('crd-contract')).toBe('crd')
    expect(jobKind('manifest-contract (no-helm) / check')).toBe('manifest')
    expect(jobKind('BFF contract vs upstream main')).toBe('consumer')
    expect(jobKind('upstream-main')).toBe('other')
  })
})

describe('summarizeReport', () => {
  it('summarizes a compatible OpenAPI report and counts validation notes separately', () => {
    const summary = summarizeReport({
      status: 'compatible',
      mode: 'enforce',
      contract_id: 'model-registry-v1',
      policy: { match_path: '^/api/model_registry/v1(/|$)' },
      candidate: { validation_findings: [{ id: 'x' }, { id: 'y' }] },
      baselines: [{ ref: SHA, sha: SHA, status: 'compared', compatible: true, findings: [], validation_findings: [{ id: 'z' }] }],
      errors: []
    }, { id: 1, name: 'contract-report-model-registry-v1', size_in_bytes: 100 })

    expect(summary.kind).toBe('openapi')
    expect(summary.contractId).toBe('model-registry-v1')
    expect(summary.outcome).toBe('pass')
    expect(summary.findingsCount).toBe(0)
    expect(summary.validationFindings).toBe(3)
    expect(summary.matchPath).toBe('^/api/model_registry/v1(/|$)')
    expect(summary.baselines[0]).toMatchObject({ sha: SHA, compatible: true, findingsCount: 0 })
  })

  it('treats baseline findings as breaking and clips long text', () => {
    const summary = summarizeReport({
      status: 'breaking',
      contract_id: 'eval-hub-api-v1',
      baselines: [{
        sha: SHA,
        status: 'compared',
        compatible: false,
        findings: [{ id: 'enum-added', text: 'x'.repeat(900), level: 3, operation: 'POST', path: '/api/v1/x' }]
      }]
    }, { name: 'contract-report-eval-hub-api-v1' })

    expect(summary.outcome).toBe('fail')
    expect(summary.findingsCount).toBe(1)
    expect(summary.findings[0].text.length).toBe(600)
    expect(summary.findings[0]).toMatchObject({ id: 'enum-added', level: 3, operation: 'POST', path: '/api/v1/x', baseline: SHA })
  })

  it('counts manifest candidate errors once and separates warnings', () => {
    const candidateFinding = {
      id: 'immutability-changed',
      text: 'field became mutable',
      severity: 'error',
      baseline_associations: [{ ref: SHA, path: 'config/crd/x.yaml' }]
    }
    const summary = summarizeReport({
      status: 'breaking',
      manifest_set: '.rhoai/manifests.yaml',
      candidate: { scenarios: { base: { status: 'compared', object_count: 4 } } },
      candidate_findings: [candidateFinding, { id: 'coverage-note', text: 'not rendered', severity: 'warn' }],
      baselines: [{
        sha: SHA,
        status: 'compared',
        compatible: false,
        findings: [
          { id: 'removed', text: 'removed field', severity: 'error' },
          { id: 'warning', text: 'warning note', severity: 'warn' },
          { id: 'suppressed', text: 'suppressed finding', severity: 'error', suppressed: true }
        ],
        associated_candidate_findings: [candidateFinding]
      }]
    }, { name: 'manifest-contract-report-base' })

    expect(summary.kind).toBe('manifest')
    expect(summary.contractId).toBe('.rhoai/manifests.yaml')
    expect(summary.outcome).toBe('fail')
    expect(summary.findingsCount).toBe(2)
    expect(summary.warningCount).toBe(2)
    expect(summary.baselines[0]).toMatchObject({ findingsCount: 1, warningsCount: 1 })
  })

  it('collects baseline errors and returns null for empty input', () => {
    expect(summarizeReport(null, null)).toBeNull()
    const summary = summarizeReport({
      status: 'error',
      errors: ['top level error'],
      baselines: [{ errors: ['baseline unresolved'], findings: [] }]
    }, { name: 'crd-contract-report' })
    expect(summary.kind).toBe('crd')
    expect(summary.outcome).toBe('fail')
    expect(summary.errors).toEqual(['top level error', 'baseline unresolved'])
  })
})

describe('buildChecks', () => {
  it('associates reports to jobs by contract id, then by kind', () => {
    const openapiReport = { contractId: 'model-registry-v1', kind: 'openapi', outcome: 'pass' }
    const crdReport = { contractId: 'config/crd/*.yaml', kind: 'crd', outcome: 'fail' }
    const checks = buildChecks(
      [
        job('api-contract (model-registry-v1) / check'),
        job('crd-contract', 'failure')
      ],
      [openapiReport, crdReport]
    )

    expect(checks[0].report).toBe(openapiReport)
    expect(checks[1].report).toBe(crdReport)
  })

  it('creates synthetic checks for reports without a job', () => {
    const checks = buildChecks([], [{ contractId: 'catalog-v1', kind: 'openapi', outcome: 'pass', artifact: 'contract-report-catalog-v1' }])
    expect(checks).toHaveLength(1)
    expect(checks[0]).toMatchObject({ id: 'catalog-v1', kind: 'openapi', conclusion: 'success' })
  })

  it('does not turn an unrelated successful job into a failure', () => {
    const unmatched = { contractId: 'manifests', kind: 'manifest', outcome: 'fail' }
    const checks = buildChecks([job('CRD contract / check')], [unmatched])

    expect(checks[0].report).toBeNull()
    expect(checkOutcome(checks[0])).toBe('pass')
    expect(checks[1].report).toBe(unmatched)
    expect(checkOutcome(checks[1])).toBe('fail')
  })

  it('matches exact same-kind matrix identities regardless of report order', () => {
    const foo = { contractId: 'foo-v1', kind: 'openapi', outcome: 'fail' }
    const foobar = { contractId: 'foo-v1-internal', kind: 'openapi', outcome: 'pass' }
    const checks = buildChecks([
      job('api-contract (foo-v1-internal) / check'),
      job('api-contract (foo-v1) / check')
    ], [foo, foobar])

    expect(checks.map((check) => check.report)).toEqual([foobar, foo])
  })

  it('does not guess across ambiguous CRD jobs or override an explicit matrix ID', () => {
    const checks = buildChecks([
      job('crd-contract-a / check'),
      job('crd-contract-b / check'),
      job('api-contract (foo-v1) / check')
    ], [
      { contractId: 'config/crd/*.yaml', kind: 'crd', outcome: 'fail' },
      { contractId: 'foo-v2', kind: 'openapi', outcome: 'fail' }
    ])

    expect(checks).toHaveLength(3)
    expect(checks.map((check) => check.report)).toEqual([null, null, null])
    expect(checks.map(checkOutcome)).toEqual(['pass', 'pass', 'pass'])
  })

  it('uses the artifact scenario ID for manifest matrix jobs, not the common manifest set', () => {
    const report = { contractId: 'manifests.yaml', scenarioId: 'helm', kind: 'manifest', outcome: 'fail' }
    const checks = buildChecks([job('manifest-contract (kustomize) / check'), job('manifest-contract (helm) / check')], [report])

    expect(checks.map((check) => check.report)).toEqual([null, report])
  })

  it('uses the job conclusion as authoritative and the report to refine successes', () => {
    expect(checkOutcome({ status: 'completed', conclusion: 'failure', report: { outcome: 'pass' } })).toBe('fail')
    expect(checkOutcome({ status: 'completed', conclusion: 'success', report: { outcome: 'fail' } })).toBe('fail')
    expect(checkOutcome({ status: 'completed', conclusion: 'success', report: { outcome: 'pass' } })).toBe('pass')
    expect(checkOutcome({ status: 'in_progress', conclusion: null })).toBe('pending')
  })
})

describe('workflow snapshots and repo payloads', () => {
  const workflow = {
    id: 1,
    name: 'API contract',
    path: '.github/workflows/api-contract.yml',
    state: 'active',
    html_url: 'https://github.com/opendatahub-io/model-registry/actions/workflows/api-contract.yml'
  }

  it('uses the latest completed run for status, checks and reports', () => {
    const snapshot = buildWorkflowSnapshot(workflow, {
      runs: [
        run(20, '2026-12-17T19:00:00Z', 'in_progress', null),
        run(10, '2026-12-17T18:00:00Z', 'completed', 'success'),
        run(9, '2026-12-16T18:00:00Z', 'completed', 'failure')
      ],
      jobs: [job('api-contract (model-registry-v1) / check')],
      reports: [{ contractId: 'model-registry-v1', kind: 'openapi', outcome: 'pass', findingsCount: 0 }],
      artifacts: [{ id: 1, name: 'contract-report-model-registry-v1', size_in_bytes: 10, expired: false }]
    }, 'opendatahub-io/model-registry')

    expect(snapshot.status).toBe('pass')
    expect(snapshot.latestRun).toMatchObject({ id: 20, outcome: 'pending' })
    expect(snapshot.latestResult).toMatchObject({ id: 10, outcome: 'pass' })
    expect(snapshot.checks).toHaveLength(1)
    expect(snapshot.reports).toHaveLength(1)
    expect(snapshot.history.map((item) => item.id)).toEqual([20, 10, 9])
  })

  it('aggregates repo totals and recent failures', () => {
    const passing = buildWorkflowSnapshot(workflow, {
      runs: [run(10, '2026-12-17T18:00:00Z', 'completed', 'success')],
      jobs: [job('api-contract (model-registry-v1) / check'), job('Baseline matches ODH pin', 'skipped')],
      reports: [{ contractId: 'model-registry-v1', kind: 'openapi', outcome: 'pass', findingsCount: 0, validationFindings: 4 }]
    }, 'opendatahub-io/model-registry')

    const failingWorkflow = { ...workflow, id: 2, name: 'CRD contract', path: '.github/workflows/crd-contract.yml' }
    const failing = buildWorkflowSnapshot(failingWorkflow, {
      runs: [run(11, '2026-12-17T20:00:00Z', 'completed', 'failure')],
      jobs: [job('crd-contract', 'failure')],
      reports: [{ contractId: 'config/crd/*.yaml', kind: 'crd', outcome: 'fail', findingsCount: 2, validationFindings: 1 }]
    }, 'opendatahub-io/feast')

    const repos = buildRepoPayloads([
      { repo: 'opendatahub-io/model-registry', workflows: [passing], error: null },
      { repo: 'opendatahub-io/feast', workflows: [failing], error: null }
    ])

    expect(repos.map((repo) => repo.name)).toEqual(['feast', 'model-registry'])
    expect(repos[0]).toMatchObject({ status: 'fail', breakingFindings: 2, failedChecks: 1, kinds: ['crd'] })
    expect(repos[1]).toMatchObject({ status: 'pass', validationFindings: 4, kinds: ['openapi'] })

    const totals = computeTotals(repos)
    expect(totals).toMatchObject({
      repoCount: 2,
      workflowCount: 2,
      checkCount: 2,
      contractReports: 2,
      breakingFindings: 2,
      passingRepos: 1,
      failingRepos: 1
    })

    const failures = buildRecentFailures(repos)
    expect(failures).toHaveLength(1)
    expect(failures[0]).toMatchObject({ repo: 'opendatahub-io/feast', workflowName: 'CRD contract' })
  })
})
