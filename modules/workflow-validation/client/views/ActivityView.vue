<template>
  <div data-wv-mobile-menu>
    <div class="mb-4">
      <div class="flex flex-wrap items-center gap-3"><h2 class="text-2xl font-bold text-gray-900 dark:text-gray-100">Jira</h2><WorkflowCatalogLink /></div>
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
        <div class="relative mb-2 ml-auto w-fit" @keydown.esc.stop="showCountHelp = false">
          <button type="button" aria-label="How Jira counts are calculated" :aria-controls="countHelpId" :aria-expanded="showCountHelp"
            class="block cursor-pointer rounded-full p-1 text-gray-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500 dark:text-gray-400"
            @click="showCountHelp = !showCountHelp">
            <InfoIcon :size="18" />
          </button>
          <div v-show="showCountHelp" :id="countHelpId"
            class="absolute right-0 z-10 mt-2 w-80 max-w-[calc(100vw-3rem)] rounded-lg border border-gray-200 bg-white p-4 text-sm text-gray-700 shadow-lg dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200">
            <p class="font-semibold">The counts use the active filters.</p>
            <dl class="mt-2 space-y-2">
              <div><dt class="font-semibold">Issue Occurrences</dt><dd>Every recorded finding linked to a Jira ticket. A ticket can appear more than once.</dd></div>
              <div><dt class="font-semibold">New Jira Issues</dt><dd>Tickets filed by Workflow Validation in the selected results.</dd></div>
              <div><dt class="font-semibold">Unique Jira Issues</dt><dd>Each Jira ticket counts once, whether it was newly filed or already known.</dd></div>
              <div><dt class="font-semibold">Existing Issue Occurrences</dt><dd>Each finding that matched a previously reported Jira issue.</dd></div>
            </dl>
            <p class="mt-3">If validation files ticket A, encounters it twice again, and encounters an older ticket B once, the counts are 4 occurrences, 1 new issue, 2 unique issues, and 3 existing issue occurrences.</p>
          </div>
        </div>
        <div role="group" aria-label="Jira issue counts" class="grid grid-cols-2 gap-4 mb-6 md:grid-cols-3 xl:grid-cols-5">
          <MetricCard :value="loading ? '—' : kpis.total" label="Issue Occurrences" tone="amber" />
          <MetricCard :value="loading ? '—' : kpis.opened" label="New Jira Issues" tone="blue" />
          <MetricCard :value="loading ? '—' : kpis.distinctJira" label="Unique Jira Issues" />
          <MetricCard :value="loading ? '—' : existingCount" label="Existing Issue Occurrences" tone="teal" />
          <MetricCard :value="breakdown?.unassigned ?? '—'" label="Unassigned bugs" sub="Open Jira bugs">
            <a v-if="unassignedUrl" :href="unassignedUrl" target="_blank" rel="noopener noreferrer"
              class="mt-1 inline-block text-xs font-medium text-primary-700 underline dark:text-primary-300">View unassigned bugs in Jira</a>
          </MetricCard>
        </div>
        <JiraBreakdownCharts :breakdown="breakdown" />

        <!-- Activity feed -->
        <div class="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-100 dark:border-gray-700/60 overflow-hidden">
          <div class="px-6 py-4 border-b border-gray-100 dark:border-gray-700/60 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 class="text-base font-semibold text-gray-900 dark:text-gray-100">{{ distinct ? 'Jira Issues' : 'Jira Issue Occurrences' }}</h3>
              <span v-if="!loading" class="text-xs text-gray-500 dark:text-gray-400">{{ total }} {{ distinct ? 'issues' : 'occurrences' }}</span>
            </div>
            <label class="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300 cursor-pointer">
              <input v-model="distinct" type="checkbox" class="accent-blue-600" @change="reload">
              Show unique issues only
            </label>
          </div>
          <div v-if="bugs.length" class="divide-y divide-gray-50 dark:divide-gray-700/40">
            <BugRow v-for="b in bugs" :key="b.id" :bug="b" show-fbc @open-test="openTest" />
          </div>
          <p v-else-if="!loading" class="px-6 py-10 text-center text-sm text-gray-400 dark:text-gray-500">No Jira issues match the current filters</p>

          <div class="flex items-center justify-between px-6 py-3 border-t border-gray-100 dark:border-gray-700/60 text-sm">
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
import { computed, inject, onBeforeUnmount, reactive, ref, useId, watch } from 'vue'
import { Info as InfoIcon, ServerCrash as ServerCrashIcon } from 'lucide-vue-next'
import JiraFilterBar from '../components/JiraFilterBar.vue'
import MetricCard from '../components/MetricCard.vue'
import BugRow from '../components/BugRow.vue'
import OpenPriorityBugsPanel from '../components/OpenPriorityBugsPanel.vue'
import JiraBreakdownCharts from '../components/JiraBreakdownCharts.vue'
import WorkflowLoadingResults from '../components/WorkflowLoadingResults.vue'
import { safeExternalUrl } from '../utils/external-url'
import '../styles/mobile-menu.css'
import { syncQueryParams, useWorkflowValidation } from '../composables/useWorkflowValidation'

const { getBugs, getOpenPriorityBugs } = useWorkflowValidation()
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
    datePreset: params.datePreset || '90',
    dateFrom: params.dateFrom || '',
    dateTo: params.dateTo || ''
  }
}
const filters = ref(filtersFromParams(initialParams))
const filterRevision = ref(0)
let writingParams = false

const bugs = ref([])
const showCountHelp = ref(false)
const countHelpId = useId()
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
const kpis = reactive({ total: 0, opened: 0, distinctJira: 0 })
const byAction = ref([])
const openPriority = ref(null)
const breakdown = computed(() => openPriority.value?.breakdown)
const unassignedUrl = computed(() => safeExternalUrl(breakdown.value?.unassignedUrl))
const priorityLoading = ref(false)
const waitingForPriority = ref(false)
const loadingResults = computed(() => filtersLoading.value || loading.value || waitingForPriority.value)
let priorityRequest
let issueRequest

const existingCount = computed(() => byAction.value
  .filter((item) => ['EXISTING', 'MATCH'].includes(item.action))
  .reduce((total, item) => total + item.count, 0))

function issueScope({ version, testSuite, invocationId, workflow, q, dateFrom, dateTo, fbc }) {
  return { version, testSuite, invocationId, workflow, q, dateFrom, dateTo, fbc }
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
      ...issueScope(applied), cursor: cursor.value, size: size.value, distinct: useDistinct, includeFbc: true
    }, { signal: request.signal })
    if (request.signal.aborted) return
    bugs.value = data.bugs
    total.value = data.total
    nextCursor.value = data.nextCursor
    Object.assign(kpis, data.kpis)
    byAction.value = data.byAction
    hasLoaded.value = true
    writingParams = true
    try { syncQueryParams(nav, { ...applied, distinct: useDistinct ? '' : 'false' }) }
    finally { writingParams = false }
  } catch (err) {
    if (request.signal.aborted) return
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
