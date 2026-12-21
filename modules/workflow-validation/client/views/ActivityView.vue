<template>
  <div data-wv-mobile-menu>
    <div class="mb-3">
      <div class="flex flex-wrap items-center gap-3"><h2 class="text-xl font-bold text-gray-900 dark:text-gray-100">Jira</h2><WorkflowCatalogLink /></div>
      <p class="text-sm text-gray-500 dark:text-gray-400 mt-0.5">
        Jira issues opened or encountered during workflow validation.
      </p>
    </div>

    <JiraFilterBar :key="filterRevision" v-model:ready="filtersReady" v-model:loading="filtersLoading"
      v-model:filters="filters" @change="reload" />
    <WorkflowLoadingResults label="Loading Jira issues…" :loading="loadingResults" :placeholder="!hasLoaded || !filtersReady">
      <OpenPriorityBugsPanel v-if="filtersReady" :summary="openPriority" :loading="priorityLoading" @refresh="loadPriority(true)" />

      <div v-if="filtersReady && unreachable" class="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-xl p-10 text-center">
        <ServerCrashIcon :size="28" class="mx-auto mb-3 text-amber-500" />
        <h3 class="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-2">OpenSearch is unreachable</h3>
        <p class="text-sm text-gray-600 dark:text-gray-400 max-w-md mx-auto">{{ unreachable }}</p>
      </div>

      <template v-else-if="filtersReady">
        <JiraIssueCounts :counts="kpis" :existing-count="existingCount" :breakdown="breakdown"
          :loading="loading" :status-loading="priorityLoading" />
        <JiraBreakdownCharts :breakdown="breakdown" />

        <!-- Activity feed -->
        <div class="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-100 dark:border-gray-700/60 overflow-hidden">
          <div class="px-4 py-3 border-b border-gray-100 dark:border-gray-700/60 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 class="text-base font-semibold text-gray-900 dark:text-gray-100">{{ distinct ? 'Jira Issues' : 'Jira Issue Occurrences' }}</h3>
              <span v-if="!loading" class="text-xs text-gray-500 dark:text-gray-400">
                <JiraCountLink :value="total"
                  :url="distinct ? breakdown?.ticketLinks?.total : breakdown?.occurrenceLinks?.total"
                  label="issues in this activity view" :suffix="distinct ? 'issues' : 'occurrences'" />
              </span>
            </div>
            <label class="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300 cursor-pointer">
              <input v-model="distinct" type="checkbox" class="accent-blue-600" @change="reload">
              Show unique issues only
            </label>
          </div>
          <table v-if="bugs.length" class="w-full table-fixed text-left">
            <thead class="border-b border-gray-100 text-xs font-semibold text-gray-600 dark:border-gray-700/60 dark:text-gray-300">
              <tr>
                <th scope="col" class="px-4 py-2 sm:px-6">Issue details</th>
                <th scope="col" aria-sort="descending" class="w-24 px-2 py-2 sm:w-32 sm:px-4">
                  <span class="inline-flex items-center gap-1">Jira Created <ArrowDownIcon :size="12" aria-hidden="true" /></span>
                </th>
              </tr>
            </thead>
            <tbody class="divide-y divide-gray-50 dark:divide-gray-700/40">
              <tr v-for="b in bugs" :key="b.id">
                <td class="align-top">
                  <BugRow :bug="b" show-fbc class="max-sm:px-3" @open-test="openTest" />
                </td>
                <td class="px-2 py-4 align-top text-xs tabular-nums text-gray-600 dark:text-gray-300 sm:px-4 sm:text-sm">
                  <time v-if="b.jiraCreatedAt" :datetime="b.jiraCreatedAt" :title="b.jiraCreatedAt">{{ jiraDate.format(new Date(b.jiraCreatedAt)) }}</time>
                  <span v-else aria-label="Jira creation date unavailable">—</span>
                </td>
              </tr>
            </tbody>
          </table>
          <p v-else-if="!loading" class="px-6 py-10 text-center text-sm text-gray-400 dark:text-gray-500">No Jira issues match the current filters</p>

          <div class="flex items-center justify-between px-4 py-2 border-t border-gray-100 dark:border-gray-700/60 text-sm">
            <span class="text-gray-500 dark:text-gray-400">
              <template v-if="!loading">Showing {{ bugs.length }} of {{ total }}</template>
            </span>
            <div class="flex items-center gap-2">
              <button class="px-3 py-1 rounded-lg border border-gray-200 dark:border-gray-600 text-gray-600 dark:text-gray-300 disabled:opacity-40 hover:bg-gray-50 dark:hover:bg-gray-700"
                :disabled="!cursorHistory.length || loading" @click="previous">Prev</button>
              <button class="px-3 py-1 rounded-lg border border-gray-200 dark:border-gray-600 text-gray-600 dark:text-gray-300 disabled:opacity-40 hover:bg-gray-50 dark:hover:bg-gray-700"
                :disabled="!nextCursor || loading" @click="next">Next</button>
            </div>
          </div>
        </div>
      </template>
    </WorkflowLoadingResults>
  </div>
</template>

<script setup>
import WorkflowCatalogLink from '../components/WorkflowCatalogLink.vue'
import { computed, inject, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { ArrowDown as ArrowDownIcon, ServerCrash as ServerCrashIcon } from 'lucide-vue-next'
import JiraFilterBar from '../components/JiraFilterBar.vue'
import JiraIssueCounts from '../components/JiraIssueCounts.vue'
import JiraCountLink from '../components/JiraCountLink.vue'
import BugRow from '../components/BugRow.vue'
import OpenPriorityBugsPanel from '../components/OpenPriorityBugsPanel.vue'
import JiraBreakdownCharts from '../components/JiraBreakdownCharts.vue'
import WorkflowLoadingResults from '../components/WorkflowLoadingResults.vue'
import '../styles/mobile-menu.css'
import { syncQueryParams, useWorkflowValidation } from '../composables/useWorkflowValidation'

const { getBugs, getOpenPriorityBugs } = useWorkflowValidation()
const jiraDate = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' })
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
const total = ref(0)
const size = ref(50)
const cursor = ref('')
const nextCursor = ref(null)
const cursorHistory = ref([])
const filtersReady = ref(false)
const filtersLoading = ref(true)
const loading = ref(false)
const hasLoaded = ref(false)
const unreachable = ref('')
const kpis = reactive({ total: 0, opened: 0, existing: null, distinctJira: 0 })
const byAction = ref([])
const openPriority = ref(null)
const breakdown = computed(() => openPriority.value?.breakdown)
const priorityLoading = ref(false)
const waitingForPriority = ref(false)
const loadingResults = computed(() => filtersLoading.value || loading.value || waitingForPriority.value)
let priorityRequest
let issueRequest

const existingCount = computed(() => kpis.existing ?? byAction.value
  .filter((item) => ['EXISTING', 'MATCH'].includes(item.action))
  .reduce((total, item) => total + item.count, 0))

function issueScope({ version, testSuite, invocationId, workflow, q, dateFrom, dateTo, fbc, includeInternal }) {
  return { version, testSuite, invocationId, workflow, q, dateFrom, dateTo, fbc, includeInternal }
}

async function load() {
  if (!filtersReady.value) return
  issueRequest?.abort()
  const request = new AbortController()
  issueRequest = request
  const applied = { ...filters.value }
  const useDistinct = distinct.value
  loading.value = true
  unreachable.value = ''
  try {
    const data = await getBugs({
      ...issueScope(applied), cursor: cursor.value, size: size.value, distinct: useDistinct, includeFbc: true, sortBy: 'jiraCreated'
    }, { signal: request.signal })
    if (request.signal.aborted) return
    bugs.value = data.bugs
    total.value = data.total
    nextCursor.value = data.nextCursor
    Object.assign(kpis, { existing: null }, data.kpis)
    byAction.value = data.byAction || []
    hasLoaded.value = true
    writingParams = true
    try { syncQueryParams(nav, { ...applied, includeInternal: applied.includeInternal ? 'true' : '', distinct: useDistinct ? '' : 'false' }) }
    finally { writingParams = false }
  } catch (err) {
    if (request.signal.aborted) return
    if (cursor.value && err.data?.code === 'STALE_CURSOR') {
      cursor.value = ''
      cursorHistory.value = []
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

async function loadPriority(refresh = false) {
  if (!filtersReady.value) return
  priorityRequest?.abort()
  const request = new AbortController()
  priorityRequest = request
  priorityLoading.value = true
  waitingForPriority.value = !refresh
  openPriority.value = null
  try {
    const data = await getOpenPriorityBugs({
      ...issueScope(filters.value), includeBreakdown: true, ...(refresh ? { refresh: true } : {})
    }, { signal: request.signal })
    if (!request.signal.aborted) openPriority.value = data
  } catch {
    // The panel reports an unavailable count while the activity feed stays visible.
  } finally {
    if (!request.signal.aborted) {
      priorityLoading.value = false
      waitingForPriority.value = false
    }
  }
}

function reload() { cursor.value = ''; cursorHistory.value = []; load(); loadPriority() }
function openTest(executionId) { nav.navigateTo('run-detail', { runKey: executionId }) }
function next() { cursorHistory.value.push(cursor.value); cursor.value = nextCursor.value; load() }
function previous() { cursor.value = cursorHistory.value.pop() || ''; load() }
function abortRequests() {
  priorityRequest?.abort()
  issueRequest?.abort()
}
watch(filtersReady, ready => {
  if (ready) return
  abortRequests()
  loading.value = false
  priorityLoading.value = false
  waitingForPriority.value = false
}, { flush: 'sync' })
watch(() => nav?.params?.value, params => {
  if (writingParams) return
  filtersLoading.value = true
  filtersReady.value = false
  filters.value = filtersFromParams(params || {})
  distinct.value = params?.distinct !== 'false'
  filterRevision.value += 1
}, { flush: 'sync' })
onBeforeUnmount(abortRequests)
</script>
