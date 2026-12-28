<template>
  <div>
    <div class="mb-4">
      <h2 class="text-2xl font-bold text-gray-900 dark:text-gray-100">Test Results</h2>
      <p class="text-sm text-gray-500 dark:text-gray-400 mt-0.5">Individual test executions, newest first. Filter results or select one for task and defect details.</p>
    </div>

    <FilterBar show-test-suite search-placeholder="Search test names…" @change="reload" />

    <!-- Active workflow chip (set from Overview drill-down) -->
    <div v-if="filters.workflow" class="mb-4 flex items-center gap-2">
      <span class="text-xs text-gray-500 dark:text-gray-400">Test:</span>
      <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300 border border-red-100 dark:border-red-800">
        {{ filters.workflow }}
        <button class="hover:text-red-900 dark:hover:text-red-100" @click="clearWorkflow">
          <XIcon :size="13" />
        </button>
      </span>
    </div>

    <div v-if="unreachable" class="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-xl p-10 text-center">
      <ServerCrashIcon :size="28" class="mx-auto mb-3 text-amber-500" />
      <h3 class="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-2">OpenSearch is unreachable</h3>
      <p class="text-sm text-gray-600 dark:text-gray-400 max-w-md mx-auto">{{ unreachable }}</p>
    </div>

    <template v-else>
      <div class="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-100 dark:border-gray-700/60 overflow-hidden">
        <div class="overflow-x-auto">
          <table class="w-full text-sm">
            <thead>
              <tr class="text-left text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400 border-b border-gray-100 dark:border-gray-700/60">
                <th scope="col" :aria-sort="ariaSort('verdict')" class="px-5 py-3 font-semibold">
                  <button @click="setSort('verdict')">Verdict <span aria-hidden="true">{{ sortMark('verdict') }}</span></button>
                </th>
                <th scope="col" :aria-sort="ariaSort('workflow')" class="px-4 py-3 font-semibold">
                  <button @click="setSort('workflow')">Test <span aria-hidden="true">{{ sortMark('workflow') }}</span></button>
                </th>
                <th scope="col" :aria-sort="ariaSort('version')" class="px-4 py-3 font-semibold">
                  <button @click="setSort('version')">Version <span aria-hidden="true">{{ sortMark('version') }}</span></button>
                </th>
                <th scope="col" :aria-sort="ariaSort('tasks')" class="px-4 py-3 font-semibold text-right">
                  <button @click="setSort('tasks')">Tasks <span aria-hidden="true">{{ sortMark('tasks') }}</span></button>
                </th>
                <th v-if="costsVisible" class="px-4 py-3 font-semibold text-right">AI Cost</th>
                <th scope="col" :aria-sort="ariaSort('duration')" class="px-4 py-3 font-semibold text-right">
                  <button @click="setSort('duration')">Duration <span aria-hidden="true">{{ sortMark('duration') }}</span></button>
                </th>
                <th class="px-4 py-3 font-semibold min-w-72">Jira issue</th>
                <th scope="col" :aria-sort="ariaSort('timestamp')" class="px-4 py-3 font-semibold">
                  <button @click="setSort('timestamp')">When <span aria-hidden="true">{{ sortMark('timestamp') }}</span></button>
                </th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="loading">
                <td :colspan="costsVisible ? 8 : 7" class="px-5 py-10 text-center text-gray-400 dark:text-gray-500">Loading tests…</td>
              </tr>
              <tr
                v-for="r in runs"
                v-else
                :key="r.id"
                class="border-b border-gray-50 dark:border-gray-700/40 hover:bg-gray-50 dark:hover:bg-gray-700/30 cursor-pointer"
                @click="openRun(r)"
              >
                <td class="px-5 py-3"><StatusBadge :value="recordedTestOutcome(r)" /></td>
                <td class="px-4 py-3">
                  <div class="flex items-center gap-1 font-medium text-gray-800 dark:text-gray-200">
                    <span>{{ r.workflow_label || r.workflow || 'Unknown test' }}</span>
                    <WorkflowSummary v-if="r.workflowCatalog?.summary" :summary="r.workflowCatalog.summary" />
                  </div>
                  <div v-if="r.telemetry_origin" class="mt-0.5 text-xs text-gray-400 dark:text-gray-500">Origin: {{ r.telemetry_origin }}</div>
                </td>
                <td class="px-4 py-3 font-mono text-xs text-gray-600 dark:text-gray-300">{{ r.rhoai_version }}</td>
                <td class="px-4 py-3 text-right font-mono text-xs text-gray-600 dark:text-gray-300">
                  {{ formatRatio(r.tasks_passed, r.tasks_total) }}
                </td>
                <td v-if="costsVisible" class="px-4 py-3 text-right font-mono text-gray-600 dark:text-gray-300">{{ formatUsd(r.cost_usd) }}</td>
                <td class="px-4 py-3 text-right font-mono text-gray-600 dark:text-gray-300">{{ formatDuration(r.duration_s) }}</td>
                <td class="px-4 py-3"><ProductBugStatus :findings="r.productBugs" :verdict="r.verdict" /></td>
                <td class="px-4 py-3 text-xs text-gray-500 dark:text-gray-400 whitespace-nowrap">{{ formatDate(r.timestamp) }}</td>
              </tr>
              <tr v-if="!loading && !runs.length">
                <td :colspan="costsVisible ? 8 : 7" class="px-5 py-10 text-center text-gray-400 dark:text-gray-500">No tests match the current filters</td>
              </tr>
            </tbody>
          </table>
        </div>

        <WorkflowPagination label="Test result pages" items="tests" :page="page" :loading="loading"
          @previous="load(paging.previous())" @next="load(paging.next())" />
      </div>
    </template>
  </div>
</template>

<script setup>
import { inject, onBeforeUnmount, onMounted, ref } from 'vue'
import { ServerCrash as ServerCrashIcon, X as XIcon } from 'lucide-vue-next'
import FilterBar from '../components/FilterBar.vue'
import StatusBadge from '../components/StatusBadge.vue'
import WorkflowSummary from '../components/WorkflowSummary.vue'
import ProductBugStatus from '../components/ProductBugStatus.vue'
import WorkflowPagination from '../components/WorkflowPagination.vue'
import { useCostVisibility } from '../composables/useCostVisibility'
import { useCursorPagination } from '../composables/useWorkflowPagination'
import {
  recordedTestOutcome, filterQueryValues, filters, hydrateFilters, syncQueryParams, useWorkflowValidation, formatUsd, formatDuration, formatDate, formatRatio
} from '../composables/useWorkflowValidation'

const nav = inject('moduleNav')
const FILTER_KEYS = ['version', 'verdict', 'workflow', 'q', 'testSuite', 'invocationId', 'datePreset', 'dateFrom', 'dateTo']
hydrateFilters(nav?.params?.value, FILTER_KEYS)
const { getRuns } = useWorkflowValidation()
const costsVisible = useCostVisibility()

const runs = ref([])
const paging = useCursorPagination()
const { page } = paging
const loading = ref(false)
const unreachable = ref('')
const sortBy = ref('timestamp')
const sortDir = ref('desc')
let request

async function load(target = paging.current()) {
  if (!target) return
  request?.abort()
  request = new AbortController()
  const { signal } = request
  loading.value = true
  unreachable.value = ''
  try {
    const data = await getRuns(target.cursor, 25, { sortBy: sortBy.value, sortDir: sortDir.value }, { signal })
    if (signal.aborted) return
    runs.value = data.runs
    paging.accept(target, data.runs.length, data.total, data.nextCursor)
    syncQueryParams(nav, filterQueryValues(FILTER_KEYS))
  } catch (err) {
    if (signal.aborted) return
    if (err.status === 503 || err.data?.code === 'OS_UNREACHABLE') {
      unreachable.value = err.data?.error || err.message
    } else {
      unreachable.value = err.message || 'Failed to load tests'
    }
  } finally {
    if (!signal.aborted) loading.value = false
  }
}

function reload() { paging.reset(); load() }
function clearWorkflow() { filters.workflow = ''; reload() }
function openRun(r) { nav.navigateTo('run-detail', { runKey: r.execution_id || r.id }) }
function setSort(column) {
  sortDir.value = sortBy.value === column && sortDir.value === 'desc' ? 'asc' : 'desc'
  sortBy.value = column
  reload()
}
function sortMark(column) { return sortBy.value === column ? (sortDir.value === 'desc' ? '↓' : '↑') : '' }
function ariaSort(column) {
  if (sortBy.value === column) return sortDir.value === 'desc' ? 'descending' : 'ascending'
}

onMounted(() => {
  load()
})
onBeforeUnmount(() => request?.abort())
</script>
