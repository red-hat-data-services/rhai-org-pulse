<template>
  <div>
    <!-- Header -->
    <div class="mb-4">
      <h2 class="text-2xl font-bold text-gray-900 dark:text-gray-100">Workflow Validation</h2>
      <p class="text-sm text-gray-500 dark:text-gray-400 mt-0.5">
        Results from one test run against a selected RHOAI release
      </p>
    </div>

    <div v-if="exactRun" class="mb-4 text-sm text-gray-600 dark:text-gray-300">
      <a :href="recentRunsHref" class="font-medium text-primary-700 underline dark:text-primary-300">Recent Runs</a>
      <div class="mt-2 flex flex-wrap items-center gap-2">
        <p class="break-all">{{ formatSuiteName(nav.params.value.testSuite) }} · {{ nav.params.value.invocationId }}</p>
        <CiStatusBadge v-if="!unreachable" :status="ciStatusFor(selectedSuiteExecution)" />
        <button v-if="hasLoaded && selectedSuiteExecution?.ciStatusAvailable" type="button"
          class="font-medium text-primary-700 underline dark:text-primary-300" @click="loadAll(true)">Refresh</button>
      </div>
    </div>
    <FilterBar
      v-else
      :show-verdict="false"
      :show-search="false"
      show-test-suite
      suite-execution-only
      @change="loadAll"
      @ready="loadAll"
      @suite-execution="selectedSuiteExecution = $event"
    />
    <WorkflowLoadingResults :label="exactRun ? 'Loading selected run…' : 'Loading run results…'" :loading="loading" placeholder>
      <div v-if="unreachable" role="alert" class="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-xl p-10 text-center">
        <ServerCrashIcon :size="28" class="mx-auto mb-3 text-amber-500" />
        <h3 class="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-2">{{ exactRun ? 'Unable to load the selected run' : 'OpenSearch is unreachable' }}</h3>
        <p class="text-sm text-gray-600 dark:text-gray-400 max-w-md mx-auto">{{ unreachable }}</p>
        <button v-if="exactRun" type="button" class="mt-3 font-medium text-primary-700 underline dark:text-primary-300" @click="loadAll">Retry</button>
        <p v-else class="text-xs text-gray-500 dark:text-gray-500 mt-3">Check the backend OpenSearch endpoint and read-only credentials.</p>
      </div>

      <template v-else-if="hasLoaded">
        <div class="mb-6 grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <section aria-labelledby="recorded-workflows-heading" class="rounded-xl border border-gray-100 bg-white p-5 shadow-sm dark:border-gray-700/60 dark:bg-gray-800 sm:p-6">
            <div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <h3 id="recorded-workflows-heading" class="text-base font-semibold text-gray-900 dark:text-gray-100">Recorded workflows</h3>
              <p v-if="recordedResultCount" class="text-sm text-gray-600 dark:text-gray-300">
                {{ recordedResultCount }} {{ recordedResultCount === 1 ? 'execution' : 'executions' }} recorded
              </p>
            </div>
            <div :class="recordedResultCount ? 'mt-5 grid items-center gap-x-7 gap-y-5 sm:grid-cols-[9rem_minmax(0,1fr)]' : 'mt-3'">
              <figure v-if="recordedResultCount" class="text-center">
                <OutcomeDonut :outcomes="recordedOutcomes" unit="recorded results" :label="recordedChartLabel"
                  :pass-rate="recordedPassRate" large />
                <figcaption class="mt-3 text-xs text-gray-600 dark:text-gray-300">
                  <span class="block font-medium text-gray-900 dark:text-gray-100">Recorded pass rate</span>
                  <span>{{ recordedPassRateContext }}</span>
                </figcaption>
              </figure>
              <p v-else class="text-sm text-gray-600 dark:text-gray-300">
                {{ recordedResultCount == null ? 'Recorded results are unavailable for this run.' : 'No results were recorded for this run.' }}
              </p>
              <dl v-if="recordedResultCount" aria-label="Workflow counts" class="divide-y divide-gray-100 text-sm dark:divide-gray-700/60">
                <div v-for="{ label, count, color } in recordedOutcomes" :key="label" class="flex items-baseline justify-between gap-3 py-2.5">
                  <dt class="flex items-center gap-2.5 text-gray-700 dark:text-gray-200">
                    <span class="size-2.5 shrink-0 rounded-sm" :style="{ backgroundColor: color }" aria-hidden="true" />
                    {{ label }}
                  </dt>
                  <dd class="font-semibold tabular-nums text-gray-900 dark:text-gray-100">{{ count }}</dd>
                </div>
              </dl>
            </div>
          </section>

          <section aria-labelledby="workflow-run-details-heading" class="rounded-xl border border-gray-100 bg-white p-5 shadow-sm dark:border-gray-700/60 dark:bg-gray-800 sm:p-6">
            <h3 id="workflow-run-details-heading" class="text-base font-semibold text-gray-900 dark:text-gray-100">Run details</h3>
            <dl class="mt-3 divide-y divide-gray-100 text-sm dark:divide-gray-700/60">
              <div v-for="{ label, value, title } in runDetails" :key="label" class="grid grid-cols-[minmax(0,1fr)_minmax(0,auto)] items-baseline gap-x-3 py-2.5">
                <dt class="text-gray-600 dark:text-gray-300">{{ label }}</dt>
                <dd :title="title" class="text-right font-medium tabular-nums text-gray-900 [overflow-wrap:anywhere] dark:text-gray-100">{{ value }}</dd>
              </div>
            </dl>
          </section>
        </div>

        <section v-if="exactRun" aria-label="Suite coverage"
          class="mb-6 rounded-xl border border-gray-100 bg-white px-6 py-4 text-sm text-gray-700 shadow-sm dark:border-gray-700/60 dark:bg-gray-800 dark:text-gray-200">
          <template v-if="selectedSuiteExecution?.suiteRun">
            <div class="flex flex-wrap items-baseline justify-between gap-2">
              <h3 class="text-base font-semibold text-gray-900 dark:text-gray-100">Suite coverage</h3>
              <p v-if="missingWorkflowCount != null">
                <strong class="whitespace-nowrap font-semibold tabular-nums">{{ selectedSuiteExecution.workflowsRan }} of {{ plannedWorkflows }}</strong> planned workflows recorded
              </p>
            </div>
            <p v-if="missingWorkflowCount == null" class="mt-1">Suite coverage is unavailable for this run.</p>
            <template v-else>
              <dl class="mt-3 flex flex-wrap items-baseline gap-x-2">
                <dt>No recorded results</dt>
                <dd class="font-semibold tabular-nums">{{ missingWorkflowCount }}</dd>
              </dl>
              <ul v-if="workflowsWithoutResult.length" aria-label="Workflows with no result recorded" class="mt-3 grid gap-x-8 lg:grid-cols-2">
                <li v-for="{ workflowId, title } in pagedMissingWorkflows" :key="workflowId"
                  class="min-w-0 border-t border-gray-100 py-2.5 [overflow-wrap:anywhere] dark:border-gray-700/60">
                  <p v-if="title" class="font-medium text-gray-900 dark:text-gray-100">{{ title }}</p>
                  <p class="font-mono" :class="title ? 'mt-1 text-xs text-gray-500 dark:text-gray-400' : 'text-gray-700 dark:text-gray-200'">{{ workflowId }}</p>
                </li>
              </ul>
              <WorkflowPagination label="Unrecorded workflow pages" items="workflows" :page="missingPage" :loading="loading"
                multiple-only @previous="goToMissingPage" @next="goToMissingPage" />
            </template>
          </template>
          <h3 v-else-if="selectedSuiteExecution?.suiteRun === false" class="text-base font-semibold text-gray-900 dark:text-gray-100">Ad hoc run</h3>
          <p v-else>Suite coverage is unavailable for this run.</p>
        </section>

        <div v-if="visibleNewIssues.length || visibleKnownIssues.length" class="grid grid-cols-1 gap-6 mb-6"
          :class="{ 'lg:grid-cols-2': visibleNewIssues.length && visibleKnownIssues.length }">
          <div v-if="visibleNewIssues.length" class="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-100 dark:border-gray-700/60 overflow-hidden">
            <div class="px-6 py-4 border-b border-gray-100 dark:border-gray-700/60">
              <h3 class="text-base font-semibold text-gray-900 dark:text-gray-100">New Jira Issues Opened</h3>
              <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">Jira issues first opened during this test run.</p>
            </div>
            <div class="divide-y divide-gray-100 dark:divide-gray-700/60">
              <BugRow v-for="bug in pagedNewIssues" :key="bug.id" :bug="bug" />
            </div>
            <WorkflowPagination label="New Jira issue pages" items="issues" :page="newIssuePage" :loading="loading"
              multiple-only @previous="goToNewIssuePage" @next="goToNewIssuePage" />
          </div>
          <div v-if="visibleKnownIssues.length" class="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-100 dark:border-gray-700/60 overflow-hidden">
            <div class="px-6 py-4 border-b border-gray-100 dark:border-gray-700/60">
              <h3 class="text-base font-semibold text-gray-900 dark:text-gray-100">Existing Jira Issues Encountered</h3>
              <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">Previously reported Jira issues encountered again during this test run; no new issue was opened.</p>
            </div>
            <div class="divide-y divide-gray-100 dark:divide-gray-700/60">
              <BugRow v-for="bug in pagedKnownIssues" :key="bug.id" :bug="bug" />
            </div>
            <WorkflowPagination label="Existing Jira issue pages" items="issues" :page="knownIssuePage" :loading="loading"
              multiple-only @previous="goToKnownIssuePage" @next="goToKnownIssuePage" />
          </div>
        </div>

        <div class="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-100 dark:border-gray-700/60 overflow-hidden">
          <div class="px-6 py-4 border-b border-gray-100 dark:border-gray-700/60 flex items-center justify-between">
            <div>
              <h3 class="text-base font-semibold text-gray-900 dark:text-gray-100">Test Results</h3>
              <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">Every test recorded in this test run.</p>
            </div>
          </div>
          <DashboardTestTable
            :tests="charts.tests || []"
            :loading="loading"
            :costs-visible="costsVisible"
            :empty-message="recordedResultCount == null ? 'Recorded results are unavailable' : 'No tests were recorded for this test run'"
            @select="openTest"
          />
        </div>
      </template>
    </WorkflowLoadingResults>
  </div>
</template>

<script setup>
import '../styles/workflow-colors.css'
import { computed, inject, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { ServerCrash as ServerCrashIcon } from 'lucide-vue-next'
import { releaseVersionLabel } from '../composables/useReleaseDefault'
import FilterBar from '../components/FilterBar.vue'
import CiStatusBadge from '../components/CiStatusBadge.vue'
import OutcomeDonut from '../components/OutcomeDonut.vue'
import DashboardTestTable from '../components/DashboardTestTable.vue'
import BugRow from '../components/BugRow.vue'
import WorkflowLoadingResults from '../components/WorkflowLoadingResults.vue'
import WorkflowPagination from '../components/WorkflowPagination.vue'
import { isVisibleJiraIssue } from '../utils/product-bugs'
import { useCostVisibility } from '../composables/useCostVisibility'
import { useCiStatuses } from '../composables/useCiStatuses'
import { useListPagination } from '../composables/useWorkflowPagination'
import {
  displayedOutcomeCounts, filterQueryValues, filters, hydrateFilters, recordedTestOutcome, syncQueryParams, useWorkflowValidation,
  formatBuildId, formatSuiteName, formatUsd, formatPercent
} from '../composables/useWorkflowValidation'

const nav = inject('moduleNav')
const FILTER_KEYS = ['version', 'testSuite', 'invocationId', 'datePreset', 'dateFrom', 'dateTo']
if (nav?.params?.value?.exactRun !== '1') hydrateFilters(nav?.params?.value, FILTER_KEYS)
const { getOverview, getCharts, getTestSuite } = useWorkflowValidation()
const { ciStatusFor, loadCiStatuses, clearCiStatuses } = useCiStatuses()
const exactRun = computed(() => nav?.params?.value?.exactRun === '1')
const recentRunsHref = computed(() => {
  const query = new URLSearchParams(nav?.params?.value?.recentRunsQuery || '').toString()
  return '#/workflow-validation/recent-runs' + (query ? `?${query}` : '')
})
const costsVisible = useCostVisibility()

const loading = ref(true)
const hasLoaded = ref(false)
let requestId = 0
const unreachable = ref('')
const selectedSuiteExecution = ref(null)
const plannedWorkflows = computed(() => {
  const run = selectedSuiteExecution.value
  return exactRun.value && run?.suiteRun && Number.isInteger(run.workflowsExpected) ? run.workflowsExpected : null
})
const missingWorkflowCount = computed(() => {
  const recorded = selectedSuiteExecution.value?.workflowsRan
  const planned = plannedWorkflows.value
  if (planned == null || !Number.isInteger(recorded) || recorded < 0 || recorded > planned) return null
  return planned - recorded
})
const workflowsWithoutResult = computed(() => {
  const run = selectedSuiteExecution.value
  if (missingWorkflowCount.value == null || !Array.isArray(run.workflowsMissing)) return []
  return run.workflowsMissing.map(({ title, workflowId }) => {
    const label = title?.trim()
    // Some workflow specs report their metadata section heading as their title.
    const meaningfulTitle = label && label !== workflowId && !/^prd[-\s]+required metadata\b/i.test(label)
    return { workflowId, title: meaningfulTitle ? label : null }
  })
})
const overview = reactive({
  runs: { total: 0, passRate: null, passed: 0, failed: 0, aiCost: null, infraCost: null, suiteDuration: null, version: null, rhodsOperatorDigest: null },
  bugs: { total: 0, opened: 0, distinctJira: 0 }
})
const charts = reactive({ tests: null, newProductBugs: [], knownProductBugs: [] })
const visibleNewIssues = computed(() => charts.newProductBugs.filter(isVisibleJiraIssue))
const visibleKnownIssues = computed(() => charts.knownProductBugs.filter(isVisibleJiraIssue))
const scope = FILTER_KEYS.map(key => () => nav?.params?.value?.[key])
const { rows: pagedMissingWorkflows, page: missingPage, goTo: goToMissingPage } = useListPagination(workflowsWithoutResult, scope)
const { rows: pagedNewIssues, page: newIssuePage, goTo: goToNewIssuePage } = useListPagination(visibleNewIssues, scope)
const { rows: pagedKnownIssues, page: knownIssuePage, goTo: goToKnownIssuePage } = useListPagination(visibleKnownIssues, scope)
const recordedResultCount = computed(() => charts.tests?.length ?? null)
const outcomeCounts = computed(() => displayedOutcomeCounts(charts.tests || [], recordedTestOutcome))
const recordedOutcomes = computed(() => {
  const { pass, fail, skip } = outcomeCounts.value
  const unknown = (recordedResultCount.value ?? 0) - pass - fail - skip
  const outcomes = [
    { label: 'Passed', count: pass, color: 'var(--wv-pass)' },
    { label: 'Failed', count: fail, color: 'var(--wv-fail)' }
  ]
  if (skip > 0) outcomes.push({ label: 'Skipped', count: skip, color: 'var(--wv-skip)' })
  if (unknown > 0) outcomes.push({ label: 'Unknown verdict', count: unknown, color: 'var(--wv-unknown)' })
  return outcomes
})
const recordedPassRate = computed(() => recordedResultCount.value
  ? formatPercent(outcomeCounts.value.pass / recordedResultCount.value)
  : '—')
const recordedPassRateContext = computed(() => {
  const total = recordedResultCount.value
  return `${outcomeCounts.value.pass} of ${total} recorded result${total === 1 ? '' : 's'}`
})
const recordedChartLabel = computed(() => {
  const total = recordedResultCount.value
  const breakdown = recordedOutcomes.value.map(outcome => `${outcome.label} ${outcome.count}`).join(', ')
  return `${total} recorded result${total === 1 ? '' : 's'}. ${breakdown}. Recorded pass rate ${recordedPassRate.value}.`
})
const buildDigest = computed(() => {
  const digest = selectedSuiteExecution.value?.rhodsOperatorDigest || overview.runs.rhodsOperatorDigest
  return digest && digest.toLowerCase() !== 'unknown' ? digest : null
})
const runDetails = computed(() => {
  const version = selectedSuiteExecution.value?.rhoaiVersion
    || overview.runs.version
    || (exactRun.value ? nav.params.value.version : releaseVersionLabel(filters.version))
  const details = [{ label: 'Version', value: version || 'Unknown' }]
  if (buildDigest.value) details.push({ label: 'RHODS Image build ID', value: formatBuildId(buildDigest.value), title: buildDigest.value })
  details.push(
    { label: 'Issues Opened', value: visibleNewIssues.value.length },
    { label: 'Existing Issues Encountered', value: visibleKnownIssues.value.length }
  )
  if (costsVisible.value) details.push(
    { label: 'AI Cost', value: formatUsd(overview.runs.aiCost) },
    { label: 'Infra Cost', value: formatUsd(overview.runs.infraCost) }
  )
  return details
})

function openTest(test) { nav.navigateTo('run-detail', { runKey: test.execution_id || test.id }) }

async function loadAll(refresh = false) {
  const id = ++requestId
  clearCiStatuses()
  loading.value = true
  hasLoaded.value = false
  unreachable.value = ''
  try {
    const suiteScoped = Boolean(filters.testSuite)
    const dashboardScope = {
      verdict: '', q: '',
      ...(suiteScoped ? { dateFrom: '', dateTo: '' } : {}),
      ...(exactRun.value ? {
        version: '', // Suite and invocation identify the whole run, including mixed versions.
        testSuite: nav.params.value.testSuite || '',
        invocationId: nav.params.value.invocationId || '',
        dateFrom: '', dateTo: ''
      } : {})
    }
    if (exactRun.value) {
      if (!dashboardScope.testSuite || !dashboardScope.invocationId) throw new Error('The run link is incomplete.')
      const execution = await getTestSuite(dashboardScope.testSuite, dashboardScope.invocationId)
      if (id !== requestId) return
      selectedSuiteExecution.value = execution
      void loadCiStatuses([execution], refresh === true)
    }
    const [ov, ch] = await Promise.all([getOverview(dashboardScope), getCharts(dashboardScope)])
    if (id !== requestId) return
    Object.assign(overview, ov)
    Object.assign(charts, {
      tests: Array.isArray(ch?.tests) ? ch.tests : null,
      newProductBugs: ch?.newProductBugs || [],
      knownProductBugs: ch?.knownProductBugs || []
    })
    hasLoaded.value = true
    if (!exactRun.value) syncQueryParams(nav, filterQueryValues(FILTER_KEYS))
  } catch (err) {
    if (id !== requestId) return
    if (exactRun.value && err.status === 404) {
      unreachable.value = 'This run is no longer available. Select another run from Recent Runs.'
    } else if (err.status === 503 || err.data?.code === 'OS_UNREACHABLE') {
      unreachable.value = err.data?.error || err.message
    } else {
      unreachable.value = err.message || 'Failed to load data'
    }
  } finally {
    if (id === requestId) loading.value = false
  }
}

watch(() => [nav?.params?.value?.exactRun, nav?.params?.value?.testSuite, nav?.params?.value?.invocationId, nav?.params?.value?.version], () => {
  if (exactRun.value) loadAll()
}, { immediate: true })
onBeforeUnmount(() => { requestId += 1 })
</script>
