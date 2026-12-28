<script setup>
import { computed, inject, onBeforeUnmount, ref, watch } from 'vue'
import StatusBadge from '../components/StatusBadge.vue'
import MarkdownContent from '../components/MarkdownContent.vue'
import JiraIssueDetails from '../components/JiraIssueDetails.vue'
import WorkflowLoadingResults from '../components/WorkflowLoadingResults.vue'
import WorkflowPagination from '../components/WorkflowPagination.vue'
import externalSuiteValues from '../../lib/external-suites.json'
import { useTrackedWorkflowLoad } from '../composables/useWorkflowLoadProgress'
import { CATALOG_PAGE_SIZE, catalogControl, catalogFilters, catalogHref, catalogLink, catalogRequest, catalogWorkflowPath } from '../composables/useWorkflowCatalog'
import { resolveReleaseVersion } from '../composables/useReleaseDefault'
import { offsetPagination, useListPagination } from '../composables/useWorkflowPagination'
import { formatDate, formatDuration, formatSuiteName, recordedTestOutcome } from '../composables/useWorkflowValidation'

const nav = inject('moduleNav')
const track = useTrackedWorkflowLoad()
const params = computed(() => nav.params.value)
const settings = computed(() => catalogFilters(params.value))
const tabs = [['definition', 'Definition & tasks'], ['runs', 'Run history'], ['findings', 'Findings']]
const groups = [['FILED', 'Filed by this workflow'], ['EXISTING', 'Existing issues encountered'], ['MATCH', 'Historical candidates']]
const tab = computed(() => tabs.some(([key]) => key === params.value.catalogTab) ? params.value.catalogTab : 'definition')
const path = computed(() => catalogWorkflowPath(settings.value.branch || 'main', params.value.workflowId || ''))
const entry = ref(null)
const page = ref(null)
const error = ref('')
const pageError = ref('')
const loading = ref(false)
const loadingPage = ref(false)
const loadingResults = computed(() => loading.value || Boolean(entry.value && loadingPage.value))
const loadingLabel = computed(() => {
  if (loading.value || tab.value === 'definition') return 'Loading workflow…'
  return tab.value === 'runs' ? 'Loading run history…' : 'Loading findings…'
})
let detailRequest, pageRequest

function groupPlans(tasks) {
  const grouped = new Map()
  for (const task of tasks) {
    if (!grouped.has(task.plan)) grouped.set(task.plan, [])
    grouped.get(task.plan).push(task)
  }
  return grouped
}
const plans = computed(() => groupPlans(entry.value?.tasks || []))
const taskPaging = useListPagination(() => [...plans.value.values()].flat(), [path, tab])
const { page: taskPage } = taskPaging
const visiblePlans = computed(() => groupPlans(taskPaging.rows.value))
const detailsPage = computed(() => offsetPagination(params.value.detailCursor, page.value?.entries.length || 0,
  page.value?.total || 0, CATALOG_PAGE_SIZE, page.value?.nextCursor))

const fields = computed(() => {
  const workflow = entry.value || {}
  const suites = (workflow.suites || []).filter(suite =>
    settings.value.externalOnly === 'false' || Object.hasOwn(externalSuiteValues, suite))
  return [
    ['Components', [workflow.primary_area, ...(workflow.areas || [])].filter(Boolean).join(', ')],
    ['Surfaces', workflow.surfaces?.join(', ')],
    ['Suites', suites.map(formatSuiteName).join(', ')],
    ['Target RHOAI version', workflow.target_rhoai_version],
    ['Tags', workflow.tags?.join(', ')],
    ['Folder', workflow.folder]
  ]
})

function safeLink(value) {
  try { return new URL(value).protocol === 'https:' ? value : undefined } catch { return undefined }
}
function jiraHref(key) {
  return /^[A-Z][A-Z0-9]+-\d+$/.test(key) ? `https://redhat.atlassian.net/browse/${key}` : undefined
}
function executionHref(id) {
  const back = new URLSearchParams({ ...settings.value, workflowId: params.value.workflowId })
  if (params.value.detailCursor) back.set('detailCursor', params.value.detailCursor)
  return catalogHref('run-detail', { runKey: id, catalogReturn: back.toString(), catalogTab: tab.value })
}
function changeTab(next) {
  nav.updateParams({ ...params.value, catalogTab: next, detailCursor: '' }, { push: false })
}
function changePage(cursor) {
  nav.updateParams({ ...params.value, detailCursor: cursor, version: cursor ? resolveReleaseVersion(settings.value.version) : settings.value.version }, { push: false })
}

watch(path, async (endpoint) => {
  detailRequest?.abort()
  const request = new AbortController()
  detailRequest = request
  entry.value = null
  error.value = ''
  loading.value = true
  try {
    const data = await track('catalog-definition', () => catalogRequest(endpoint, {}, request.signal), request.signal)
    if (!request.signal.aborted) entry.value = data.entry
  } catch (err) {
    if (!request.signal.aborted) error.value = err.data?.error || 'The workflow definition is unavailable.'
  } finally {
    if (!request.signal.aborted) loading.value = false
  }
}, { immediate: true })

watch([
  path, tab, () => params.value.detailCursor, () => settings.value.version, () => settings.value.days,
  () => settings.value.suite, () => settings.value.externalOnly
], async ([endpoint, view, cursor, version, days, suite, externalOnly]) => {
  pageRequest?.abort()
  page.value = null
  pageError.value = ''
  loadingPage.value = false
  if (view === 'definition') return
  const request = new AbortController()
  pageRequest = request
  loadingPage.value = true
  try {
    const data = await track(`catalog-${view}`,
      () => catalogRequest(`${endpoint}/${view}`, { cursor, version, days, suite, externalOnly }, request.signal), request.signal)
    if (!request.signal.aborted) page.value = data
  } catch (err) {
    if (!request.signal.aborted) pageError.value = err.data?.error || 'Results unavailable.'
  } finally {
    if (!request.signal.aborted) loadingPage.value = false
  }
}, { immediate: true })

onBeforeUnmount(() => { detailRequest?.abort(); pageRequest?.abort() })
</script>

<template>
  <section class="space-y-5">
    <a :href="catalogHref('catalog', settings)" :class="catalogLink">← Workflow Catalog</a>
    <template v-if="entry">
      <div class="space-y-1">
        <h2 class="text-2xl font-bold">{{ entry.title }}</h2>
        <p class="text-sm text-gray-500 dark:text-gray-400">{{ entry.branch }} · {{ entry.workflow_id }}</p>
        <p v-if="entry.summary">{{ entry.summary }}</p>
      </div>
      <nav aria-label="Workflow details" class="flex flex-wrap gap-2 border-b border-gray-200 pb-3 dark:border-gray-700">
        <button v-for="[key, label] in tabs" :key="key" type="button" :aria-pressed="tab === key"
          :class="[catalogControl, { 'border-blue-500 font-semibold text-blue-700 dark:text-blue-400': tab === key }]"
          @click="changeTab(key)">{{ label }}</button>
      </nav>
    </template>
    <WorkflowLoadingResults :label="loadingLabel" :loading="loadingResults" placeholder>
      <p v-if="error" role="alert" class="text-red-700 dark:text-red-300">{{ error }}</p>
      <div v-else-if="entry" class="space-y-5">
        <template v-if="tab === 'definition'">
          <dl class="grid gap-4 rounded-lg border border-gray-200 bg-white p-5 sm:grid-cols-2 lg:grid-cols-4 dark:border-gray-700 dark:bg-gray-800">
            <div v-for="[label, value] in fields" :key="label"><dt class="text-xs font-semibold text-gray-500 dark:text-gray-400">{{ label }}</dt><dd class="text-sm">{{ value || '—' }}</dd></div>
          </dl>
          <a v-if="safeLink(entry.source_url)" :href="entry.source_url" target="_blank" rel="noopener noreferrer" :class="catalogLink">
            View source at {{ entry.branch_commit_sha?.slice(0, 8) }}
          </a>
          <MarkdownContent v-if="entry.description" :content="entry.description" />
          <div class="space-y-3">
            <h3 class="text-lg font-semibold">Committed task plans</h3>
            <p v-if="!plans.size" class="text-sm text-gray-500 dark:text-gray-400">No committed plan</p>
            <details v-for="[name, tasks] in visiblePlans" :key="name" open class="rounded-lg border border-gray-200 p-4 dark:border-gray-700">
              <summary class="cursor-pointer font-medium">{{ name }} ({{ plans.get(name).length }})</summary>
              <ol class="mt-3 divide-y divide-gray-100 dark:divide-gray-700">
                <li v-for="task in tasks" :key="`${task.ordinal}-${task.title}`" class="space-y-1 py-3 text-sm">
                  <div class="font-medium">{{ task.ordinal }} · {{ task.title }}</div>
                  <p v-if="task.summary" class="whitespace-pre-line">{{ task.summary }}</p>
                  <p v-if="task.role || task.app" class="text-xs text-gray-500 dark:text-gray-400">
                    {{ [task.role && `Role: ${task.role}`, task.app && `Planned app: ${task.app}`].filter(Boolean).join(' · ') }}
                  </p>
                </li>
              </ol>
            </details>
            <WorkflowPagination label="Committed task pages" items="tasks" :page="taskPage" :loading="loading" multiple-only
              @previous="taskPaging.goTo" @next="taskPaging.goTo" />
          </div>
        </template>
        <p v-else-if="pageError" role="alert" class="text-red-700 dark:text-red-300">{{ pageError }}</p>
        <div v-else-if="tab === 'runs'" class="overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-700">
          <table v-if="page?.entries.length" class="w-full min-w-[640px] text-left text-sm">
            <thead class="bg-gray-50 dark:bg-gray-800">
              <tr><th class="p-3">Execution</th><th class="p-3">Verdict</th><th class="p-3">Duration</th><th class="p-3">Tested version</th><th class="p-3">Specs commit</th><th class="p-3">CI</th></tr>
            </thead>
            <tbody class="divide-y divide-gray-100 dark:divide-gray-700">
              <tr v-for="run in page.entries" :key="run.execution_id">
                <td class="p-3"><a :href="executionHref(run.execution_id)" :class="catalogLink">{{ formatDate(run.timestamp) }}</a></td>
                <td class="p-3"><StatusBadge :value="recordedTestOutcome(run)" /></td>
                <td class="p-3">{{ formatDuration(run.duration_s) }}</td>
                <td class="p-3">{{ run.rhoai_version || '—' }}</td>
                <td class="p-3">{{ run.specs_commit_sha?.slice(0, 8) || '—' }}<span class="block text-xs text-gray-500 dark:text-gray-400">{{ run.branchSource }}</span></td>
                <td class="p-3"><a v-if="safeLink(run.ci_job_url)" :href="run.ci_job_url" :class="catalogLink" target="_blank" rel="noopener noreferrer">CI job</a><span class="block text-xs">{{ run.telemetry_suite || 'Ad hoc' }}</span></td>
              </tr>
            </tbody>
          </table>
          <p v-else class="p-6 text-sm text-gray-500 dark:text-gray-400">No recorded run in this scope.</p>
        </div>
        <div v-else class="grid gap-4">
          <section v-for="[action, label] in groups" :key="action" class="rounded-lg border border-gray-200 p-4 dark:border-gray-700">
            <h3 class="mb-2 font-semibold">{{ label }}</h3>
            <ul v-if="page?.entries.some(finding => finding.action === action)" class="grid gap-3 text-sm">
              <li v-for="finding in page.entries.filter(item => item.action === action)" :key="finding.root_cause_id">
                <a :href="jiraHref(finding.bug_key)" target="_blank" rel="noopener noreferrer" :class="catalogLink">{{ finding.bug_key }}</a>
                {{ finding.summary || finding.error_summary }}
                <JiraIssueDetails :issue="finding" />
                <span class="block text-xs text-gray-500 dark:text-gray-400">{{ [finding.component, finding.association].filter(Boolean).join(' · ') }}</span>
                <a v-if="finding.execution_id" :href="executionHref(finding.execution_id)" :class="catalogLink">View execution</a>
              </li>
            </ul>
            <p v-else class="text-sm text-gray-500 dark:text-gray-400">No findings on this page.</p>
          </section>
        </div>
        <WorkflowPagination v-if="tab !== 'definition' && !pageError" label="Workflow detail pages"
          :items="tab === 'runs' ? 'runs' : 'findings'" :page="detailsPage" :loading="loadingPage" multiple-only
          @previous="changePage" @next="changePage" />
      </div>
    </WorkflowLoadingResults>
  </section>
</template>
