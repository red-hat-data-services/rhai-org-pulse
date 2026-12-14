import { computed } from 'vue'
import {
  isPrProblem,
  prProblemReason,
  prStatus,
  promotionVerdict,
  summarizePullRequests,
  failureLinksByRepo,
  lower
} from './usePromotionGates'

/** Lines shown per blocking repo before the rest collapse into a count. */
export const MAX_COMPONENT_LINES = 4

/**
 * Derived state for one promotion-gates job document: everything the detail
 * panel renders, computed from the job ref. Shared by the "Latest job" tab
 * and the per-attempt view reached from the trends tab, so the two can
 * never drift apart. `job` may be a ref, a computed or a plain getter-like
 * ref — anything callable through `.value`.
 */
export function useJobDetail(job) {
  const stateJson = computed(() => (job.value && job.value.state_json) || null)
  const pullRequests = computed(() => (stateJson.value && stateJson.value['pull-requests']) || [])
  const creatorOutcomes = computed(() => (stateJson.value && stateJson.value['creator-outcomes']) || [])
  const gates = computed(() => (stateJson.value && stateJson.value['promotion-gates']) || [])
  const repoLinks = computed(() => failureLinksByRepo(job.value))
  const issues = computed(() => creatorOutcomes.value.filter((o) => lower(o.outcome) !== 'success'))

  const summary = computed(() => summarizePullRequests(pullRequests.value))
  const verdictKey = computed(() => promotionVerdict(job.value))

  // --- Stage strip ---

  const earlyGate = computed(() => (job.value && job.value.early_gate) || {})
  const earlyBuild = computed(() => earlyGate.value.build || {})
  const earlyTest = computed(() => earlyGate.value.test || {})
  const earlyGateFailed = computed(() => lower(earlyBuild.value.status) === 'failed')

  function gateState(status) {
    const s = lower(status)
    if (s === 'failed' || s === 'failure') return 'failed'
    if (s === 'succeeded' || s === 'success' || s === 'passed') return 'ok'
    return 'idle'
  }

  function gateValue(status) {
    const state = gateState(status)
    if (state === 'failed') return 'Failed'
    if (state === 'ok') return 'Passed'
    return 'Not run'
  }

  const stages = computed(() => {
    const prs = pullRequests.value
    const total = prs.length
    const withPr = prs.filter((pr) => pr['pr-url']).length
    const counts = summary.value
    const leaderState = lower(job.value && job.value.state)

    const buildState = counts.failing > 0 ? 'failed' : counts.pending > 0 ? 'pending' : 'ok'

    // The early build is a required gate, so its failure blocks the batch
    // even when every child PR passed.
    const mergeState = leaderState === 'merged'
      ? 'ok'
      : leaderState === 'closed'
        ? 'failed'
        : earlyGateFailed.value
          ? 'failed'
          : counts.total > 0 && counts.ok === counts.total
            ? 'pending'
            : 'failed'
    const mergeValue = leaderState === 'merged'
      ? 'Merged'
      : leaderState === 'closed'
        ? 'Leader PR closed'
        : earlyGateFailed.value
          ? 'Blocked'
          : counts.total > 0 && counts.ok === counts.total
            ? 'Waiting'
            : 'Blocked'

    return [
      {
        key: 'child-prs',
        label: 'Child PRs',
        value: withPr === total ? `${total} opened` : `${withPr} of ${total} opened`,
        state: withPr === total && total > 0 ? 'ok' : withPr === 0 ? 'failed' : 'pending',
        url: null,
        gateId: null
      },
      {
        key: 'builds',
        label: 'Builds',
        value: counts.total ? `${counts.ok} of ${counts.total} ok` : 'No builds',
        state: buildState,
        url: null,
        gateId: 'component-builds'
      },
      {
        key: 'early-build',
        label: 'Early gate build',
        value: gateValue(earlyBuild.value.status),
        state: gateState(earlyBuild.value.status),
        url: earlyBuild.value.pipeline_url || null,
        gateId: 'early-gate-build'
      },
      {
        key: 'early-test',
        label: 'Early gate test',
        value: gateValue(earlyTest.value.status),
        state: gateState(earlyTest.value.status),
        url: earlyTest.value.pipeline_url || null,
        gateId: 'early-gate-test'
      },
      {
        key: 'merge',
        label: 'Merge',
        value: mergeValue,
        state: mergeState,
        url: job.value && job.value.source_url ? job.value.source_url : null,
        gateId: null
      }
    ]
  })

  const firstProblemIndex = computed(() => stages.value.findIndex((stage) => stage.state === 'failed' || stage.state === 'pending'))

  // Gate required-ness is defined here rather than read from GAP's
  // state.json: their promotion-gates block still marks the early gates
  // optional, and it can lag or be missing entirely. The early gate test
  // becomes required in its own change (targeted ~Dec 14).
  const REQUIRED_GATES = new Set(['early-gate-build'])
  const EARLY_GATE_IDS = new Set(['early-gate-build', 'early-gate-test'])

  function gateHint(id) {
    if (!id) return null
    if (REQUIRED_GATES.has(id)) return 'required'
    const gate = gates.value.find((item) => item.id === id)
    // The early gates are known even when the state.json block omits them
    if (!gate) return EARLY_GATE_IDS.has(id) ? 'optional' : null
    return gate.required ? 'required' : 'optional'
  }

  const earlyGateDetail = computed(() => {
    const build = earlyBuild.value
    const test = earlyTest.value
    return {
      branch: build.ephemeral_branch || null,
      updated: build.updated_at || test.updated_at || null,
      links: [
        { key: 'build-run', label: 'Build PipelineRun', url: build.pipeline_url },
        { key: 'build-comment', label: 'Build comment', url: build.comment_url },
        { key: 'test-run', label: 'Test PipelineRun', url: test.pipeline_url },
        { key: 'test-comment', label: 'Test comment', url: test.comment_url }
      ].filter((link) => link.url)
    }
  })

  // --- Early gate test failures ---

  /** Failed business components from the promotion-gate test summary YAML,
   * stored by the dashboard collector when the early gate test failed. */
  const testFailures = computed(() => {
    const test = earlyTest.value
    const testSummary = test && test.summary
    if (!testSummary || test.status !== 'failed') return null
    const components = testSummary.failed_components || []
    // A ticket already shown on a component row is not repeated here
    const perComponent = new Set(
      components.map((component) => component.jira_url).filter(Boolean)
    )
    return {
      reason: testSummary.failure_reason || null,
      components,
      jiraIssues: (testSummary.jira_issues || []).filter(
        (issue) => issue && issue.url && !perComponent.has(issue.url)
      ),
      logLinks: testSummary.log_links || []
    }
  })

  // --- Components ---

  const problemPullRequests = computed(() => pullRequests.value.filter(isPrProblem))

  // Hard failures first, then anything still pending; alphabetical within a group.
  const BLOCKING_RANK = { 'build-failure': 0, 'merge-failure': 1 }

  function blockingRank(pr) {
    const status = prStatus(pr)
    return status in BLOCKING_RANK ? BLOCKING_RANK[status] : 2
  }

  const blockingPullRequests = computed(() =>
    [...problemPullRequests.value].sort(
      (a, b) => blockingRank(a) - blockingRank(b) || String(a.repo).localeCompare(String(b.repo))
    )
  )

  const passingPullRequests = computed(() =>
    pullRequests.value
      .filter((pr) => !isPrProblem(pr))
      .sort((a, b) => String(a.repo).localeCompare(String(b.repo)))
  )

  /**
   * Failing PipelineRuns for a component row, capped so the row stays compact.
   * A single failure is labelled generically because the reason already names
   * the component; several failures keep their names so they can be told apart.
   */
  function failingBuilds(pr) {
    const runs = (pr['build-observations'] && pr['build-observations'].runs) || []
    return runs
      // any non-success run blocks the batch, including "missing" ones that
      // carry no PipelineRun URL yet
      .filter((run) => !['success', 'succeeded'].includes(lower(run.status)))
      .map((run) => ({
        url: run.url || '',
        component: run.component || run.name || 'Build',
        reason: run.reason || run.status || 'failed'
      }))
  }

  /**
   * Gate reason for rows with no build list (merge feasibility, lookup
   * problems); when builds failed, the per-component lines carry the detail.
   */
  function problemSummary(pr) {
    return failingBuilds(pr).length ? '' : displayReason(pr)
  }

  /** The bot sometimes writes a bare scope ("feasibility", "odh-kserve") where
   * a run carries the versioned component name ("odh-kserve-agent-v3-7-ea-1"). */
  function labelMatches(label, component) {
    if (!label || !component) return false
    return label === component || component.startsWith(`${label}-`)
  }

  /** Gate reasons sometimes carry an unrendered `${{ matrix.x }}`; hide it in the row. */
  function displayReason(pr) {
    return prProblemReason(pr).replace(/\s*\(\$\{\{[^}]*\}\}\)\s*/g, ' ').replace(/\s+/g, ' ').trim()
  }

  /**
   * One line per component that matters, pairing its Jira with its build state:
   * failed builds first, then builds flagged by a Jira that now pass, then
   * Jiras whose component has no build in this run.
   */
  function failureEntries(pr) {
    const builds = failingBuilds(pr)
    const links = (repoLinks.value[pr.repo] && repoLinks.value[pr.repo].jira) || []
    const runs = (pr['build-observations'] && pr['build-observations'].runs) || []
    const runFor = (label) =>
      runs.find((run) => labelMatches(label, run.component || run.name)) || null

    const entries = []
    const used = new Set()
    for (const build of builds) {
      const jira = links.find((link) => labelMatches(link.label, build.component)) || null
      if (jira) used.add(jira)
      entries.push({ key: `build:${entries.length}:${build.component}`, component: build.component, url: build.url, reason: build.reason, jira, state: 'failed' })
    }
    for (const jira of links) {
      if (used.has(jira)) continue
      const component = jira.label || ''
      const status = component ? lower((runFor(component) || {}).status) || null : null
      entries.push({
        key: `jira:${jira.key}:${component}`,
        component: component || 'no component in the Jira link',
        url: null,
        reason: status === 'success' ? 'build succeeded' : status || 'no build in this run',
        jira,
        state: status === 'success' ? 'recovered' : 'unlinked'
      })
    }
    return entries
  }

  return {
    job,
    stateJson,
    pullRequests,
    creatorOutcomes,
    gates,
    repoLinks,
    issues,
    summary,
    verdictKey,
    earlyGate,
    earlyBuild,
    earlyTest,
    earlyGateFailed,
    stages,
    firstProblemIndex,
    gateHint,
    earlyGateDetail,
    problemPullRequests,
    blockingPullRequests,
    passingPullRequests,
    failingBuilds,
    problemSummary,
    failureEntries,
    labelMatches,
    displayReason,
    testFailures
  }
}
