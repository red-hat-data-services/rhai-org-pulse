<template>
  <div>
    <a v-if="catalogReturn" :href="catalogReturn" :class="catalogLink" class="mb-3 inline-block">← Back to workflow catalog</a>
    <WorkflowLoadingResults label="Loading test details…" :loading="loading" placeholder>
      <div v-if="error" class="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-xl p-6 text-center text-red-700 dark:text-red-300">
        {{ error }}
      </div>

      <template v-else-if="run">
        <!-- Header -->
        <div class="flex items-start justify-between gap-4 mb-4 flex-wrap">
          <div>
            <div class="flex items-center gap-3 mb-1">
              <StatusBadge :value="recordedTestOutcome(run)" />
              <h2 class="text-2xl font-bold text-gray-900 dark:text-gray-100">{{ run.workflow_label || run.workflow || 'Unknown test' }}</h2>
            </div>
            <p class="text-sm text-gray-500 dark:text-gray-400 font-mono break-all">{{ run.execution_id }}</p>
            <p class="mt-2 max-w-3xl text-sm text-gray-600 dark:text-gray-300">{{ run.workflowCatalog?.description || 'Description unavailable' }}</p>
          </div>
          <button v-if="run.workflow" class="text-sm font-medium text-blue-600 hover:underline dark:text-blue-400" @click="openTrend">View test trend →</button>
        </div>

        <div
          v-if="hasPassedTestWithFailedTask"
          role="alert"
          class="flex items-start gap-3 mb-6 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-amber-900 dark:border-amber-700 dark:bg-amber-900/20 dark:text-amber-200"
        >
          <AlertTriangleIcon :size="18" class="mt-0.5 shrink-0" />
          <p class="text-sm">
            This test is marked passed but with a failed task. An AI judge determines pass and fail statuses for tests and tasks. This verdict represents a corner case and the AI's judgement may have been incorrect.
          </p>
        </div>

        <!-- KPI strip -->
        <div class="flex flex-wrap justify-center gap-4 mb-6 [&>*]:w-[calc(50%-0.5rem)] md:[&>*]:w-[calc(33.333%-0.75rem)] lg:[&>*]:w-[calc(16.666%-0.875rem)]">
          <MetricCard :value="run.rhoai_version" label="Version" />
          <MetricCard :value="formatRatio(run.tasks_passed, run.tasks_total)" label="Tasks Passed"
            :tone="run.tasks_failed == null ? 'neutral' : run.tasks_failed ? 'red' : 'green'" />
          <MetricCard v-if="costsVisible" :value="formatUsd(run.cost_usd)" label="AI Cost" tone="teal" />
          <MetricCard v-if="costsVisible" :value="formatUsd(run.infra_cost_usd)" label="Infra Cost" tone="teal" />
          <MetricCard :value="formatDuration(run.duration_s)" label="Duration" />
          <MetricCard :value="run.num_turns ?? '—'" label="Agent Turns" />
        </div>

        <!-- Meta -->
        <div class="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-100 dark:border-gray-700/60 p-5 mb-6 text-sm grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-y-2 gap-x-8">
          <div><span class="text-gray-500 dark:text-gray-400">Model:</span> <span class="text-gray-800 dark:text-gray-200">{{ run.model || '—' }}</span></div>
          <div><span class="text-gray-500 dark:text-gray-400">When:</span> <span class="text-gray-800 dark:text-gray-200">{{ formatDate(run.timestamp) }}</span></div>
          <div><span class="text-gray-500 dark:text-gray-400">Cluster:</span> <span class="text-gray-800 dark:text-gray-200 break-all">{{ run.cluster_name || '—' }}</span></div>
          <div v-if="run.telemetry_origin"><span class="text-gray-500 dark:text-gray-400">Origin:</span> <span class="text-gray-800 dark:text-gray-200">{{ run.telemetry_origin }}</span></div>
          <div v-if="run.classification"><span class="text-gray-500 dark:text-gray-400">RCA:</span> <StatusBadge :value="run.classification" /></div>
          <div v-if="run.rhoaieng_component"><span class="text-gray-500 dark:text-gray-400">Jira component:</span> <span class="text-gray-800 dark:text-gray-200">{{ run.rhoaieng_component }}</span></div>
        </div>

        <!-- Root cause cards -->
        <div class="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-100 dark:border-gray-700/60 overflow-hidden mb-6">
            <div class="px-6 py-4 border-b border-gray-100 dark:border-gray-700/60 flex items-center justify-between">
              <h3 class="text-base font-semibold text-gray-900 dark:text-gray-100">Root Cause Analysis</h3>
              <span class="text-xs text-gray-500 dark:text-gray-400">{{ visibleBugs.length }} finding{{ visibleBugs.length === 1 ? '' : 's' }}</span>
            </div>
            <div v-if="visibleBugs.length" class="divide-y divide-gray-50 dark:divide-gray-700/40">
              <BugRow v-for="b in pagedBugs" :key="b.id" :bug="b" />
            </div>
            <div v-else class="px-6 py-10 text-center">
              <p class="text-sm text-gray-500 dark:text-gray-400">
                No visible root-cause findings for this test.
              </p>
              <div v-if="run.classification" class="mt-3 inline-flex items-center gap-2">
                <span class="text-xs text-gray-500 dark:text-gray-400">Test classification:</span>
                <StatusBadge :value="run.classification" />
              </div>
            </div>
            <WorkflowPagination label="Test finding pages" items="findings" :page="bugsPage" :loading="loading" multiple-only
              @previous="goToBugsPage" @next="goToBugsPage" />
        </div>

        <!-- Tasks -->
        <div class="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-100 dark:border-gray-700/60 overflow-hidden mb-6">
          <div class="px-6 py-4 border-b border-gray-100 dark:border-gray-700/60">
            <h3 class="text-base font-semibold text-gray-900 dark:text-gray-100">Tasks</h3>
          </div>
          <div v-if="tasks.length">
            <div v-for="(t, i) in pagedTasks" :key="t.id || t.task_execution_id || tasksPage.start + i"
              class="px-6 py-3 border-b border-gray-50 dark:border-gray-700/40 last:border-0">
              <div class="flex items-center gap-3">
                <StatusBadge :value="t.status" />
                <span class="text-sm text-gray-800 dark:text-gray-200 font-medium">{{ t.task || 'Unknown task' }}</span>
              </div>
              <p v-if="t.reason" class="text-xs mt-1 pl-1 italic"
                :class="String(t.status).toUpperCase() === 'FAIL' ? 'text-[color:var(--wv-fail)]' : 'text-gray-500 dark:text-gray-400'">
                {{ t.reason }}
              </p>
            </div>
          </div>
          <p v-else class="px-6 py-8 text-center text-sm text-gray-400 dark:text-gray-500">No per-task detail recorded for this test</p>
          <WorkflowPagination label="Test task pages" items="tasks" :page="tasksPage" :loading="loading" multiple-only
            @previous="goToTasksPage" @next="goToTasksPage" />
        </div>

        <!-- Summary text -->
        <div v-if="run.summary_text" class="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-100 dark:border-gray-700/60 p-5 mb-6">
          <h3 class="text-base font-semibold text-gray-900 dark:text-gray-100 mb-2">AI Summary</h3>
          <MarkdownContent :content="run.summary_text" />
        </div>

      </template>
    </WorkflowLoadingResults>
  </div>
</template>

<script setup>
import { computed, inject, ref, watch } from 'vue'
import { AlertTriangle as AlertTriangleIcon } from 'lucide-vue-next'
import MetricCard from '../components/MetricCard.vue'
import StatusBadge from '../components/StatusBadge.vue'
import BugRow from '../components/BugRow.vue'
import MarkdownContent from '../components/MarkdownContent.vue'
import WorkflowLoadingResults from '../components/WorkflowLoadingResults.vue'
import WorkflowPagination from '../components/WorkflowPagination.vue'
import { catalogFilters, catalogHref, catalogLink } from '../composables/useWorkflowCatalog'
import { isVisibleFinding } from '../utils/product-bugs'
import { useListPagination } from '../composables/useWorkflowPagination'
import { useCostVisibility } from '../composables/useCostVisibility'
import { recordedTestOutcome, useWorkflowValidation, formatUsd, formatDuration, formatDate, formatRatio } from '../composables/useWorkflowValidation'

const nav = inject('moduleNav')
const catalogReturn = computed(() => {
  const { catalogReturn: query, catalogTab } = nav.params.value || {}
  if (!query) return ''
  const values = Object.fromEntries(new URLSearchParams(query))
  if (!values.workflowId) return ''
  return catalogHref('catalog-detail', { ...catalogFilters(values), workflowId: values.workflowId,
    catalogTab, detailCursor: values.detailCursor })
})
const { getRun } = useWorkflowValidation()
const costsVisible = useCostVisibility()

const run = ref(null)
const bugs = ref([])
const visibleBugs = computed(() => bugs.value.filter(isVisibleFinding))
const tasks = ref([])
const runKey = () => nav.params.value?.runKey
const { rows: pagedBugs, page: bugsPage, goTo: goToBugsPage } = useListPagination(visibleBugs, [runKey])
const { rows: pagedTasks, page: tasksPage, goTo: goToTasksPage } = useListPagination(tasks, [runKey])
const loading = ref(false)
const error = ref('')
const hasPassedTestWithFailedTask = computed(() =>
  String(run.value?.verdict || '').toUpperCase() === 'PASS' && (
    Number(run.value?.tasks_failed) > 0 || tasks.value.some((task) =>
      String(task.status || '').toUpperCase() === 'FAIL' || task.passed === false)
  ))

function openTrend() { nav.navigateTo('workflow-history', { workflow: run.value.workflow }) }

watch(runKey, async (runKey, _, onCleanup) => {
  if (!runKey) {
    loading.value = false
    error.value = 'No test specified'
    return
  }
  const controller = new AbortController()
  const { signal } = controller
  onCleanup(() => controller.abort())
  loading.value = true
  error.value = ''
  try {
    const data = await getRun(runKey, { signal })
    if (signal.aborted) return
    run.value = data.run
    tasks.value = data.tasks || []
    bugs.value = data.bugs || []
  } catch (err) {
    if (!signal.aborted) error.value = err.data?.error || err.message || 'Failed to load test'
  } finally {
    if (!signal.aborted) loading.value = false
  }
}, { immediate: true })
</script>
