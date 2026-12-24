<template>
  <div data-wv-mobile-menu>
    <div class="mb-3">
      <h2 class="text-xl font-bold text-gray-900 dark:text-gray-100">Jira</h2>
      <p class="text-sm text-gray-500 dark:text-gray-400 mt-0.5">
        The Jira summary follows the selected RHOAI version and test. Occurrences and the table come from run records.
      </p>
    </div>

    <JiraFilterBar :key="filterRevision" v-model:ready="filtersReady" v-model:loading="filtersLoading"
      v-model:filters="filters" @change="reload" />
    <WorkflowLoadingResults label="Loading Jira issues…" :loading="loadingResults" :placeholder="!hasLoaded && !unreachable">
      <OpenPriorityBugsPanel :summary="summary?.priority" :loading="summaryLoading" @refresh="loadSummary(true)" />
      <JiraIssueCounts :counts="kpis" :existing-count="existingCount" :breakdown="summary?.breakdown"
        :occurrence-links="runLinks" :loading="loading || !hasLoaded || Boolean(unreachable)" :status-loading="summaryLoading" />
      <JiraBreakdownCharts :breakdown="summary?.breakdown" />

      <div v-if="filtersReady && unreachable" class="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-xl p-10 text-center">
        <ServerCrashIcon :size="28" class="mx-auto mb-3 text-amber-500" />
        <h3 class="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-2">OpenSearch is unreachable</h3>
        <p class="text-sm text-gray-600 dark:text-gray-400 max-w-md mx-auto">{{ unreachable }}</p>
      </div>

      <template v-else-if="filtersReady">
        <!-- Activity feed -->
        <div class="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-100 dark:border-gray-700/60 overflow-hidden">
          <div class="px-4 py-3 border-b border-gray-100 dark:border-gray-700/60 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 class="text-base font-semibold text-gray-900 dark:text-gray-100">{{ distinct ? 'Jira Issues' : 'Jira Issue Occurrences' }}</h3>
              <span v-if="!loading" class="text-xs text-gray-500 dark:text-gray-400">
                <JiraCountLink :value="page.total"
                  :url="distinct ? runLinks?.tickets : runLinks?.total"
                  label="issues in this activity view" :suffix="distinct ? 'issues' : 'occurrences'" />
                <span class="ml-2">From run records</span>
              </span>
              <p v-if="showTestCountDifference" class="mt-1 text-xs text-gray-600 dark:text-gray-300">
                The Jira query matches {{ summary.breakdown.tickets.total }} of {{ kpis.distinctJira }} distinct run issues.
              </p>
            </div>
            <label class="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300 cursor-pointer">
              <input v-model="distinct" type="checkbox" class="accent-blue-600" @change="reload">
              Show unique issues only
            </label>
          </div>
          <JiraIssueTable :label="distinct ? 'Jira tickets' : 'Jira ticket occurrences'" :issues="bugs" :loading="loading" @open-test="openTest" />

          <WorkflowPagination label="Jira issue pages" :items="distinct ? 'issues' : 'occurrences'" :page="page"
            :loading="loading" @previous="load(paging.previous())" @next="load(paging.next())" />
        </div>
      </template>
    </WorkflowLoadingResults>
  </div>
</template>

<script setup>
import { computed, inject, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { ServerCrash as ServerCrashIcon } from 'lucide-vue-next'
import JiraFilterBar from '../components/JiraFilterBar.vue'
import JiraIssueCounts from '../components/JiraIssueCounts.vue'
import JiraCountLink from '../components/JiraCountLink.vue'
import JiraIssueTable from '../components/JiraIssueTable.vue'
import OpenPriorityBugsPanel from '../components/OpenPriorityBugsPanel.vue'
import JiraBreakdownCharts from '../components/JiraBreakdownCharts.vue'
import WorkflowLoadingResults from '../components/WorkflowLoadingResults.vue'
import WorkflowPagination from '../components/WorkflowPagination.vue'
import '../styles/mobile-menu.css'
import { useCursorPagination } from '../composables/useWorkflowPagination'
import { syncQueryParams, useWorkflowValidation } from '../composables/useWorkflowValidation'

const { getBugs, getJiraSummary } = useWorkflowValidation()
const nav = inject('moduleNav')
const initialParams = nav?.params?.value || {}
function filtersFromParams(params) {
  const hasDates = Boolean(params.dateFrom || params.dateTo)
  return {
    jiraScope: params.jiraScope || (params.testSuite ? 'suite' : params.version ? 'release' : hasDates ? 'date' : 'all'),
    jiraSuiteMode: params.jiraSuiteMode || (hasDates && !params.invocationId ? 'date' : 'run'),
    version: params.version || '',
    testSuite: params.testSuite || '',
    invocationId: params.invocationId || '',
    workflow: params.workflow || '',
    fbc: params.fbc || '',
    q: params.q || '',
    includeInternal: params.includeInternal === 'true',
    datePreset: params.datePreset || '90',
    dateFrom: params.dateFrom || '',
    dateTo: params.dateTo || ''
  }
}
const filters = ref(filtersFromParams(initialParams))
const filterRevision = ref(0)
let writingParams = false

const bugs = ref([])
const distinct = ref(initialParams.distinct !== 'false')
const paging = useCursorPagination()
const { page } = paging
const filtersReady = ref(false)
const filtersLoading = ref(true)
const loading = ref(false)
const hasLoaded = ref(false)
const unreachable = ref('')
const kpis = reactive({ total: 0, opened: 0, existing: null, distinctJira: null })
const byAction = ref([])
const runLinks = ref(null)
const summary = ref(null)
const summaryLoading = ref(false)
const hasLoadedSummary = ref(false)
const loadingResults = computed(() => filtersLoading.value || loading.value || (!hasLoadedSummary.value && summaryLoading.value))
let summaryRequest
let issueRequest

const existingCount = computed(() => kpis.existing ?? byAction.value
  .filter((item) => ['EXISTING', 'MATCH'].includes(item.action))
  .reduce((total, item) => total + item.count, 0))

const showTestCountDifference = computed(() => {
  const jiraTotal = summary.value?.breakdown?.tickets?.total
  return filters.value.workflow && !loading.value && !summaryLoading.value
    && Number.isInteger(jiraTotal) && jiraTotal < kpis.distinctJira
})

function issueScope({ version, testSuite, invocationId, workflow, q, dateFrom, dateTo, fbc, includeInternal }) {
  return { version, testSuite, invocationId, workflow, q, dateFrom, dateTo, fbc, includeInternal }
}

const summaryScope = computed(() => {
  const { workflow, version, includeInternal } = filters.value
  return workflow ? issueScope(filters.value) : { version, includeInternal }
})

async function load(target = paging.current()) {
  if (!target || !filtersReady.value) return
  issueRequest?.abort()
  const request = new AbortController()
  issueRequest = request
  const applied = { ...filters.value }
  const useDistinct = distinct.value
  loading.value = true
  unreachable.value = ''
  try {
    const data = await getBugs({
      ...issueScope(applied), cursor: target.cursor, size: 50, distinct: useDistinct, includeFbc: true, includeLinks: true, sortBy: 'jiraCreated'
    }, { signal: request.signal })
    if (request.signal.aborted) return
    bugs.value = data.bugs
    paging.accept(target, data.bugs.length, data.total, data.nextCursor)
    runLinks.value = data.links ?? null
    Object.assign(kpis, { existing: null, distinctJira: null }, data.kpis)
    byAction.value = data.byAction || []
    hasLoaded.value = true
    writingParams = true
    try { syncQueryParams(nav, { ...applied, includeInternal: applied.includeInternal ? 'true' : '', distinct: useDistinct ? '' : 'false' }) }
    finally { writingParams = false }
  } catch (err) {
    if (request.signal.aborted) return
    if (target.cursor && err.data?.code === 'STALE_CURSOR') {
      paging.reset()
      return load()
    }
    if (err.status === 503 || err.data?.code === 'OS_UNREACHABLE') {
      unreachable.value = err.data?.error || err.message
    } else {
      unreachable.value = err.message || 'Failed to load Jira issues'
    }
  } finally {
    if (!request.signal.aborted) loading.value = false
  }
}

async function loadSummary(refresh = false) {
  summaryRequest?.abort()
  const request = new AbortController()
  summaryRequest = request
  summaryLoading.value = true
  summary.value = null
  try {
    const data = await getJiraSummary({
      ...summaryScope.value, ...(refresh ? { refresh: true } : {})
    }, { signal: request.signal })
    if (!request.signal.aborted) summary.value = data
  } catch {
    // A Jira summary error does not hide the findings returned by OpenSearch.
  } finally {
    if (!request.signal.aborted) {
      summaryLoading.value = false
      hasLoadedSummary.value = true
    }
  }
}

function reload() { paging.reset(); load() }
function openTest(executionId) { nav.navigateTo('run-detail', { runKey: executionId }) }
watch(() => JSON.stringify(summaryScope.value), () => loadSummary(), { immediate: true })
watch(filtersReady, ready => {
  if (ready) return
  issueRequest?.abort()
  loading.value = false
}, { flush: 'sync' })
watch(() => nav?.params?.value, params => {
  if (writingParams) return
  filtersLoading.value = true
  filtersReady.value = false
  filters.value = filtersFromParams(params || {})
  distinct.value = params?.distinct !== 'false'
  filterRevision.value += 1
}, { flush: 'sync' })
onBeforeUnmount(() => {
  issueRequest?.abort()
  summaryRequest?.abort()
})
</script>
