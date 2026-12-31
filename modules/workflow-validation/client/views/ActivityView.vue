<template>
  <div>
    <div class="mb-3">
      <h2 class="text-xl font-bold text-gray-900 dark:text-gray-100">Jira</h2>
      <p class="text-sm text-gray-500 dark:text-gray-400 mt-0.5">
        Browse issues from the Jira search and matching Workflow Validation runs.
      </p>
    </div>

    <JiraFilterBar :key="filterRevision" v-model:ready="filtersReady" v-model:loading="filtersLoading"
      v-model:filters="filters" v-model:version-options="versionOptions" :table-options="tableOptions" @change="reload" />
    <WorkflowLoadingResults label="Loading Jira issues…" :loading="loadingResults" :placeholder="!hasLoaded && !unreachable">
      <OpenPriorityBugsPanel :summary="priority" :loading="loading || filtersLoading" @refresh="refreshIssues" />
      <JiraIssueCounts v-if="hasLoaded && !unreachable" :summary="breakdown" :sources="sources" />
      <JiraBreakdownCharts :breakdown="breakdown" />

      <div v-if="filtersReady && unreachable" class="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-xl p-10 text-center">
        <ServerCrashIcon :size="28" class="mx-auto mb-3 text-amber-500" />
        <h3 class="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-2">Could not load Jira issues</h3>
        <p class="text-sm text-gray-600 dark:text-gray-400 max-w-md mx-auto">{{ unreachable }}</p>
      </div>

      <template v-else-if="filtersReady">
        <div class="overflow-hidden rounded-xl border border-gray-100 bg-white shadow-sm dark:border-gray-700/60 dark:bg-gray-800">
          <div class="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 px-4 py-3 dark:border-gray-700/60">
            <div>
              <h3 class="text-base font-semibold text-gray-900 dark:text-gray-100">Jira Issues</h3>
              <p v-if="!loading" class="text-xs text-gray-500 dark:text-gray-400">{{ issueCount }}</p>
            </div>
            <JiraSearchLink v-if="currentSearch" :url="currentSearch" class="text-sm font-semibold">Open in Jira</JiraSearchLink>
          </div>
          <JiraIssueTable label="Jira tickets" :issues="bugs" :loading="loading" @open-test="openTest" @open-run="openRun" />
          <WorkflowPagination label="Jira issue pages" items="issues" :page="page"
            :loading="loading" @previous="load(paging.previous())" @next="load(paging.next())" />
        </div>
      </template>
    </WorkflowLoadingResults>
  </div>
</template>

<script setup>
import { computed, inject, onBeforeUnmount, ref, watch } from 'vue'
import { ServerCrash as ServerCrashIcon } from 'lucide-vue-next'
import { jiraDateFilter, singleFilterValue, useSharedWorkflowFilters } from '../composables/useSharedWorkflowFilters'
import { initialReleaseVersion, resolveReleaseVersion } from '../composables/useReleaseDefault'
import { parseSavedVersions, recordedVersionSelection } from '../utils/version-selection'
import { normalizeVersions } from '../../lib/versions'
import JiraFilterBar from '../components/JiraFilterBar.vue'
import JiraIssueCounts from '../components/JiraIssueCounts.vue'
import JiraSearchLink from '../components/JiraSearchLink.vue'
import JiraIssueTable from '../components/JiraIssueTable.vue'
import OpenPriorityBugsPanel from '../components/OpenPriorityBugsPanel.vue'
import JiraBreakdownCharts from '../components/JiraBreakdownCharts.vue'
import WorkflowLoadingResults from '../components/WorkflowLoadingResults.vue'
import WorkflowPagination from '../components/WorkflowPagination.vue'
import { useCursorPagination } from '../composables/useWorkflowPagination'
import { useWorkflowValidation } from '../composables/useWorkflowValidation'
import { usePageWindowCache } from '../composables/usePageWindowCache'

const { getBugs } = useWorkflowValidation()
const pageCache = usePageWindowCache(getBugs)
const nav = inject('moduleNav')
const initialParams = nav?.params?.value || {}
const sharedFilters = useSharedWorkflowFilters(nav)
const jiraPreferences = (params = {}) => Object.keys(params).length ? params : sharedFilters.jira || {}
function filtersFromParams(params) {
  const preference = jiraPreferences(params)
  const savedDates = jiraDateFilter(params)
  const hasSavedScope = ['jiraScope', 'testSuite', 'invocationId', 'version', 'jiraVersions', 'dateFrom', 'dateTo', 'datePreset']
    .some(key => Object.hasOwn(params, key))
  const dates = hasSavedScope ? savedDates : jiraDateFilter(sharedFilters.dates)
  const testSuite = params.testSuite ?? (hasSavedScope ? '' : singleFilterValue(sharedFilters.suites) ?? '')
  let selectedVersions
  if (params.jiraVersions) {
    try { selectedVersions = parseSavedVersions(params.jiraVersions) }
    catch { selectedVersions = [] }
  } else {
    selectedVersions = params.version ? [params.version] : hasSavedScope ? [] : sharedFilters.versions ?? [initialReleaseVersion()]
  }
  const versions = normalizeVersions(selectedVersions).filter(value => resolveReleaseVersion(value))
  const datePreset = dates?.datePreset || '90'
  const dateFrom = params.dateFrom ?? dates?.dateFrom ?? ''
  const dateTo = params.dateTo ?? dates?.dateTo ?? ''
  const hasDates = Boolean(dateFrom || dateTo || dates)
  let jiraScope = params.jiraScope
  if (!jiraScope) {
    if (testSuite) jiraScope = 'suite'
    else if (versions.length && (params.version || params.jiraVersions || sharedFilters.versions?.length || !hasDates)) jiraScope = 'release'
    else jiraScope = hasDates ? 'date' : 'all'
  }
  return {
    jiraScope,
    jiraSuiteMode: params.jiraSuiteMode || (hasDates && !params.invocationId ? 'date' : 'run'),
    versions: ['release', 'all'].includes(jiraScope) ? versions : [],
    testSuite,
    invocationId: params.invocationId || '',
    q: preference.q || '',
    jiraComponent: preference.jiraComponent || '',
    jiraStatus: preference.jiraStatus || '',
    jiraPriority: preference.jiraPriority || '',
    includeInternal: preference.includeInternal === 'true',
    datePreset,
    dateFrom,
    dateTo
  }
}
const filters = ref(filtersFromParams(initialParams))
const filterRevision = ref(0)
let writingParams = false

const bugs = ref([])
const buckets = ref(null)
const sources = ref(null)
const breakdown = ref(null)
const formatter = new Intl.NumberFormat()
const currentSearch = computed(() => buckets.value?.all?.search)
const issueCount = computed(() => `${formatter.format(page.value.total)} ${page.value.total === 1 ? 'issue' : 'issues'}`)
const paging = useCursorPagination()
const { page } = paging
const filtersReady = ref(false)
const filtersLoading = ref(true)
const loading = ref(false)
const hasLoaded = ref(false)
const unreachable = ref('')
const tableOptions = ref(null)
const versionOptions = ref([])
const priority = ref(null)
const loadingResults = computed(() => filtersLoading.value || loading.value)
let issueRequest

async function load(target = paging.current(), refresh = false) {
  if (!target || !filtersReady.value) return
  issueRequest?.abort()
  const request = new AbortController()
  issueRequest = request
  const applied = { ...filters.value }
  const { versions, ...saved } = applied
  const { testSuite, invocationId, q, dateFrom, dateTo, includeInternal, jiraComponent, jiraStatus, jiraPriority } = saved
  const scope = { versions: recordedVersionSelection(versions, versionOptions.value), testSuite, invocationId, q, dateFrom, dateTo, includeInternal, jiraComponent, jiraStatus,
    jiraPriority, jiraScope: applied.jiraScope, size: 50, combined: true, distinct: true, sortBy: 'jiraCreated' }
  const key = JSON.stringify(scope)
  const query = { ...scope, cursor: target.cursor, bucket: 'all' }
  const cached = !refresh && pageCache.get(key, query.bucket, query.cursor)
  loading.value = !cached
  unreachable.value = ''
  try {
    const data = cached || await getBugs({ ...query, ...(refresh ? { refresh: true } : {}) }, { signal: request.signal })
    if (request.signal.aborted) return
    bugs.value = data.bugs
    paging.accept(target, data.bugs.length, data.total, data.nextCursor)
    buckets.value = data.buckets ?? null
    sources.value = data.sources ?? null
    breakdown.value = data.breakdown ?? null
    priority.value = data.priority ?? null
    rememberJiraFilters()
    tableOptions.value = data.filterOptions ?? null
    hasLoaded.value = true
    writingParams = true
    try {
      nav?.updateParams?.({
        ...saved, version: versions.length === 1 ? versions[0] : '', jiraVersions: versions.length > 1 ? JSON.stringify(versions) : null,
        workflow: null, fbc: null, includeInternal: includeInternal ? 'true' : '', distinct: null,
        bucket: null
      }, { push: false })
    } finally { writingParams = false }
    if (!cached) pageCache.accept(key, query, data, target.offset)
    pageCache.warm(key, query, target.offset, data)
  } catch (err) {
    if (request.signal.aborted) return
    if (target.cursor && err.data?.code === 'STALE_CURSOR') {
      pageCache.reset()
      paging.reset()
      return load()
    }
    priority.value = null
    unreachable.value = err.data?.error || err.message || 'Failed to load Jira issues'
  } finally {
    if (!request.signal.aborted) loading.value = false
  }
}

function refreshIssues() {
  pageCache.reset()
  paging.reset()
  load(paging.current(), true)
}

function rememberJiraFilters() {
  const { q, jiraComponent, jiraStatus, jiraPriority, includeInternal } = filters.value
  sharedFilters.jira = { q, jiraComponent, jiraStatus, jiraPriority, includeInternal: includeInternal ? 'true' : '' }
}
function reload() {
  rememberJiraFilters()
  pageCache.reset()
  paging.reset()
  load()
}
function openTest(executionId) { nav.navigateTo('run-detail', { runKey: executionId }) }
function openRun(run) {
  if (!run.telemetry_suite) return openTest(run.execution_id)
  nav.navigateTo('overview', {
    exactRun: '1', testSuite: run.telemetry_suite, invocationId: run.invocation_id, datePreset: 'all'
  })
}
watch(filtersReady, ready => {
  if (ready) return
  issueRequest?.abort()
  loading.value = false
}, { flush: 'sync' })
watch(() => nav?.params?.value, params => {
  if (writingParams) return
  filtersLoading.value = true
  filtersReady.value = false
  pageCache.reset()
  tableOptions.value = null
  versionOptions.value = []
  filters.value = filtersFromParams(params || {})
  filterRevision.value += 1
}, { flush: 'sync' })
onBeforeUnmount(() => {
  issueRequest?.abort()
  pageCache.reset()
})
</script>
