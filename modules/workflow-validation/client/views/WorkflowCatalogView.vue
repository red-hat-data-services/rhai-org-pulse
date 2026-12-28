<script setup>
import { computed, inject, onBeforeUnmount, ref, watch } from 'vue'
import testSuiteDiagramAsset from '../assets/test-suite-structure-dark.png'
import StatusBadge from '../components/StatusBadge.vue'
import WorkflowLoadingResults from '../components/WorkflowLoadingResults.vue'
import WorkflowPagination from '../components/WorkflowPagination.vue'
import externalSuiteValues from '../../lib/external-suites.json'
import { useTrackedWorkflowLoad } from '../composables/useWorkflowLoadProgress'
import { formatDate, formatDuration, formatSuiteName, recordedTestOutcome } from '../composables/useWorkflowValidation'
import { CATALOG_PAGE_SIZE, catalogControl, catalogFilters, catalogHref, catalogLink, catalogRequest } from '../composables/useWorkflowCatalog'
import { releaseVersionChoices, releaseVersionLabel, resolveReleaseVersion, SCHEDULED_RELEASE } from '../composables/useReleaseDefault'
import { singleFilterValue, suiteFilterKey, useSharedWorkflowFilters } from '../composables/useSharedWorkflowFilters'
import { offsetPagination, useListPagination } from '../composables/useWorkflowPagination'

// A Vite timestamp routes module assets to the frontend in development.
const testSuiteStructure = import.meta.env.DEV ? `${testSuiteDiagramAsset}?t=0` : testSuiteDiagramAsset
const nav = inject('moduleNav')
const track = useTrackedWorkflowLoad()
const sharedFilters = useSharedWorkflowFilters(nav)
const suite = suiteFilterKey(singleFilterValue(sharedFilters.suites))
const sharedDays = sharedFilters.dates?.datePreset
const catalogDefaults = {
  version: singleFilterValue(sharedFilters.versions),
  days: ['7', '30', '90', '365'].includes(sharedDays) ? sharedDays : '',
  externalOnly: sharedFilters.externalOnly === false ? 'false' : 'true',
  suite: sharedFilters.externalOnly !== false && suite && !Object.hasOwn(externalSuiteValues, suite) ? undefined : suite
}
const params = computed(() => catalogFilters(nav.params.value.cursor ? nav.params.value : { ...catalogDefaults, ...nav.params.value }))
const displayInternalSuites = computed(() => params.value.externalOnly === 'false')
const branches = ref([])
const result = ref(null)
const error = ref('')
const loading = ref(true)
const search = ref('')
const branchController = new AbortController()
let branchesPending
let request
const cards = [
  ['defined', 'Workflows defined', ''],
  ['recorded', 'With a recorded run', 'recorded'],
  ['failed', 'Latest result failed or errored', 'failed'],
  ['historyFailed', 'Failed or errored in run history', 'historyFailed'],
  ['noRun', 'Without a recorded run', 'noRun']
]
const extraFilters = [
  ['gate', 'Release gate'], ['gpu', 'Requires a GPU'],
  ['changed', 'Definition changed since last run'], ['noPlan', 'No committed plan']
]
const showComparison = computed(() => params.value.compare === 'true' && result.value?.head?.is_default_branch === false)
const columns = computed(() => [
  { field: 'workflow', label: 'Workflow', firstDirection: 'asc' },
  { field: 'area', label: 'Component', firstDirection: 'asc' },
  { field: 'tasks', label: 'Tasks', firstDirection: 'desc' },
  { field: 'latest', label: 'Latest result', firstDirection: 'desc' },
  { field: 'duration', label: 'Duration', firstDirection: 'desc' },
  { field: 'filed', label: 'Bugs filed', firstDirection: 'desc' },
  ...(showComparison.value ? [{ field: 'comparison', label: 'Compared with main', firstDirection: 'asc' }] : [])
])
const sortField = computed(() => columns.value.some(column => column.field === params.value.sort) ? params.value.sort : 'workflow')
const sortDirection = computed(() => sortField.value === params.value.sort && params.value.direction === 'desc' ? 'desc' : 'asc')

function update(values) {
  nav.updateParams({ ...params.value, cursor: '', ...values }, { push: false })
}

function changeInternalSuites(checked) {
  sharedFilters.externalOnly = !checked
  const { suite } = params.value
  update({
    externalOnly: String(!checked),
    suite: !checked && !Object.hasOwn(externalSuiteValues, suite) ? '' : suite,
    version: versionAfterScopeChange()
  })
}

function changeSharedCatalogFilter(key, value) {
  if (key === 'suite') sharedFilters.suites = value ? [value] : []
  if (key === 'version') sharedFilters.versions = value ? [value] : []
  if (key === 'days') sharedFilters.dates = { datePreset: value || 'all', dateFrom: '', dateTo: '' }
  update({ [key]: value })
}

function versionAfterScopeChange() {
  return params.value.version === SCHEDULED_RELEASE ? SCHEDULED_RELEASE : ''
}

function changeSort({ field, firstDirection }) {
  const direction = sortField.value === field ? (sortDirection.value === 'asc' ? 'desc' : 'asc') : firstDirection
  update({ sort: field, direction })
}

function applySearch(event) {
  if (event.isComposing) return
  event.preventDefault()
  update({ search: search.value.trim() })
}

async function load(filters) {
  request?.abort()
  const controller = new AbortController()
  request = controller
  const { signal } = controller
  loading.value = true
  error.value = ''
  try {
    if (!branches.value.length) {
      // Filter changes can reuse the in-flight branch lookup.
      const branchSignal = branchController.signal
      branchesPending ??= track('catalog-branches', () => catalogRequest('branches', {}, branchSignal), branchSignal)
        .finally(() => { branchesPending = null })
      const data = await branchesPending
      if (signal.aborted) return
      if (!Array.isArray(data.branches)) throw new Error('Invalid catalog branches response')
      branches.value = data.branches
    }
    if (!branches.value.length) return
    const branch = filters.branch || branches.value.find(item => item.is_default_branch)?.branch || branches.value[0].branch
    const data = await track('catalog-workflows', () => catalogRequest('workflows', { ...filters, branch }, signal), signal)
    if (!signal.aborted) result.value = { ...data, filters }
  } catch (err) {
    if (!signal.aborted) {
      result.value = null
      error.value = err.data?.error || 'The workflow catalog is unavailable.'
    }
  } finally {
    if (!signal.aborted) loading.value = false
  }
}

watch(params, (next, previous) => {
  if (next.search !== previous?.search) search.value = next.search
  load(next)
}, { immediate: true })

onBeforeUnmount(() => {
  branchController.abort()
  request?.abort()
})

const currentBranch = computed(() => params.value.branch || result.value?.head?.branch
  || branches.value.find(item => item.is_default_branch)?.branch || branches.value[0]?.branch)
const suiteOptions = computed(() => {
  if (!result.value || result.value.head.branch !== currentBranch.value) return null
  return (result.value.suites || []).filter(suite => displayInternalSuites.value || Object.hasOwn(externalSuiteValues, suite))
})
const areaOptions = computed(() => {
  if (!result.value || result.value.head.branch !== currentBranch.value) return null
  return result.value.areas || []
})
const versionOptions = computed(() => {
  if (!result.value || result.value.head.branch !== currentBranch.value) return null
  const { days, suite, externalOnly } = result.value.filters
  if (days !== params.value.days || suite !== params.value.suite || externalOnly !== params.value.externalOnly) return null
  const versions = result.value.versions || []
  const selected = params.value.version
  if (!selected || selected === SCHEDULED_RELEASE || selected.startsWith('family:') || versions.includes(selected)) return versions
  return [selected, ...versions]
})
const listSettings = computed(() => ({ ...params.value, branch: currentBranch.value }))
const page = computed(() => {
  const { entries, total, nextCursor, filters } = result.value
  return offsetPagination(filters.cursor, entries.length, total, CATALOG_PAGE_SIZE, nextCursor)
})
const comparisonPage = useListPagination(() => result.value?.comparisons || [], [
  currentBranch, () => params.value.compare, () => params.value.suite, () => params.value.externalOnly
])
const { rows: visibleComparisons, page: comparisonPagination } = comparisonPage
function changePage(cursor) { update({ cursor, version: cursor ? resolveReleaseVersion(params.value.version) : params.value.version }) }
const detailHref = row => catalogHref('catalog-detail', { ...listSettings.value, workflowId: row.workflow_id })
const executionHref = (row, execution = row.latest) => catalogHref('run-detail', {
  runKey: execution.execution_id,
  catalogReturn: detailHref(row).split('?')[1],
  catalogTab: 'runs'
})
</script>

<template>
  <section class="space-y-5">
    <h2 class="text-2xl font-bold text-gray-900 dark:text-gray-100">Workflow Catalog</h2>
    <div class="flex flex-wrap items-end gap-3">
      <label class="grid gap-1 text-sm font-medium">
        Specs branch
        <select :value="currentBranch || ''" :disabled="!branches.length" :class="[catalogControl, 'disabled:opacity-60']"
          @change="update({ branch: $event.target.value, suite: '', area: '', version: versionAfterScopeChange(), state: '' })">
          <option v-if="!branches.length" :value="currentBranch || ''">{{ loading ? 'Loading branches…' : 'No branches available' }}</option>
          <option v-for="branch in branches" :key="branch.branch" :value="branch.branch">
            {{ branch.branch }}{{ branch.is_default_branch ? ' · Current development' : '' }}
          </option>
        </select>
      </label>
      <label class="grid gap-1 text-sm font-medium">
        Test suite
        <select :value="params.suite" :disabled="!suiteOptions" :class="[catalogControl, 'disabled:opacity-60']"
          @change="changeSharedCatalogFilter('suite', $event.target.value)">
          <option v-if="!suiteOptions" :value="params.suite">{{ loading ? 'Loading suites…' : 'Suites unavailable' }}</option>
          <template v-else>
            <option value="">All suites</option>
            <option v-for="suite in suiteOptions" :key="suite" :value="suite">{{ formatSuiteName(suite) }}</option>
          </template>
        </select>
      </label>
      <label class="grid gap-1 text-sm font-medium">
        Component
        <select :value="params.area" :disabled="!areaOptions" :class="[catalogControl, 'disabled:opacity-60']"
          @change="update({ area: $event.target.value })">
          <option v-if="!areaOptions" :value="params.area">{{ loading ? 'Loading components…' : 'Components unavailable' }}</option>
          <template v-else>
            <option value="">All components</option>
            <option v-for="area in areaOptions" :key="area" :value="area">{{ area }}</option>
          </template>
        </select>
      </label>
      <label class="grid gap-1 text-sm font-medium">
        Tested RHOAI version
        <select :value="params.version" :disabled="!versionOptions" :class="[catalogControl, 'disabled:opacity-60']"
          @change="changeSharedCatalogFilter('version', $event.target.value)">
          <option v-if="!versionOptions" :value="params.version">{{ loading ? 'Loading versions…' : 'Versions unavailable' }}</option>
          <template v-else>
            <option value="">All versions</option>
            <option v-for="version in releaseVersionChoices([params.version])" :key="version" :value="version">{{ releaseVersionLabel(version) }}</option>
            <option v-for="version in versionOptions" :key="version">{{ version }}</option>
          </template>
        </select>
      </label>
      <label class="grid gap-1 text-sm font-medium">
        Run history window
        <select :value="params.days" :class="catalogControl" @change="changeSharedCatalogFilter('days', $event.target.value)">
          <option value="">All time</option>
          <option v-for="days in [7, 30, 90, 365]" :key="days" :value="String(days)">Last {{ days }} days</option>
        </select>
      </label>
      <label class="grid flex-1 gap-1 text-sm font-medium">
        Search workflows
        <input v-model="search" type="search" :class="catalogControl" placeholder="Title, summary, ID, or tag" @keydown.enter="applySearch">
      </label>
      <details class="relative ml-auto">
        <summary :class="[catalogControl, 'cursor-pointer']">More filters</summary>
        <div class="absolute right-0 z-10 mt-1 grid w-72 gap-3 rounded-md border border-gray-200 bg-white p-4 shadow-lg dark:border-gray-700 dark:bg-gray-800">
          <label class="flex items-center gap-2 text-sm">
            <input type="checkbox" :checked="displayInternalSuites" @change="changeInternalSuites($event.target.checked)">
            Display internal suites
          </label>
          <label v-for="[key, name] in extraFilters" :key="key" class="flex items-center gap-2 text-sm">
            <input type="checkbox" :checked="params[key] === 'true'" @change="update({ [key]: $event.target.checked ? 'true' : '' })">
            {{ name }}
          </label>
        </div>
      </details>
    </div>

    <WorkflowLoadingResults label="Loading workflow catalog…" :loading="loading" :placeholder="!result">
      <p v-if="error" role="alert" class="rounded-md bg-red-50 px-4 py-3 text-sm text-red-800 dark:bg-red-950/30 dark:text-red-200">{{ error }}</p>
      <p v-else-if="!loading && !branches.length" role="status" class="text-sm">No branch snapshots have been published yet.</p>
      <div v-if="result" class="space-y-5">
        <div class="flex flex-wrap items-center justify-between gap-3 rounded-md border border-gray-200 bg-gray-50 px-4 py-3 text-sm dark:border-gray-700 dark:bg-gray-800">
          <p>
            Catalog synced {{ formatDate(result.head.synced_at) }}.
            <span v-if="result.head.sync_status !== 'ok'"> Latest sync: {{ result.head.sync_status }}.</span>
            <span v-if="!result.head.is_default_branch"> Runs appear after CI uses this branch’s specs.</span>
          </p>
          <label v-if="!result.head.is_default_branch" class="flex items-center gap-2">
            <input type="checkbox" :checked="params.compare === 'true'" @change="update({ compare: $event.target.checked ? 'true' : '' })">
            Compare with main
          </label>
        </div>

        <details class="overflow-hidden rounded-lg border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800">
          <summary class="cursor-pointer p-4 text-sm font-medium focus-visible:-outline-offset-2">Test suite structure</summary>
          <img :src="testSuiteStructure" alt="A test suite contains four example workflows. Each workflow contains four tasks."
            width="2720" height="1530" loading="lazy" decoding="async" class="block h-auto w-full">
        </details>

        <div class="grid grid-cols-2 gap-3 xl:grid-cols-5">
          <button v-for="[key, name, state] in cards" :key="key" type="button"
            :aria-pressed="params.state === state" :disabled="result.counts[key] == null"
            class="rounded-lg border p-4 text-left disabled:cursor-default"
            :class="params.state === state ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/40' : 'border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800'"
            @click="update({ state: params.state === state ? '' : state })">
            <span class="block text-xl font-semibold">{{ result.counts[key] ?? 'Results unavailable' }}</span>
            <span class="text-sm text-gray-600 dark:text-gray-300">{{ name }}</span>
          </button>
        </div>

        <div class="overflow-x-auto rounded-lg border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800">
          <table class="w-full min-w-[800px] text-left text-sm">
            <thead class="border-b border-gray-200 bg-gray-50 text-gray-600 dark:border-gray-700 dark:bg-gray-900/40 dark:text-gray-300">
              <tr>
                <th v-for="column in columns" :key="column.field" scope="col" :aria-label="column.label" class="p-0"
                  :aria-sort="sortField === column.field ? (sortDirection === 'asc' ? 'ascending' : 'descending') : undefined">
                  <button type="button" :aria-label="`Sort ${column.label.toLowerCase()}`"
                    class="flex w-full cursor-pointer items-center justify-between gap-2 p-4 text-left hover:bg-gray-100 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-500 dark:hover:bg-gray-700"
                    @click="changeSort(column)">
                    <span>{{ column.label }}</span>
                    <span aria-hidden="true">{{ sortField === column.field ? (sortDirection === 'asc' ? '↑' : '↓') : '↕' }}</span>
                  </button>
                </th>
              </tr>
            </thead>
            <tbody class="divide-y divide-gray-100 dark:divide-gray-700">
              <tr v-for="row in result.entries" :key="row.workflow_id">
                <td class="max-w-lg p-4 align-top">
                  <a :href="detailHref(row)" :class="catalogLink">{{ row.title }}</a>
                  <div class="text-xs text-gray-500 dark:text-gray-400">{{ row.workflow_id }}</div>
                  <p v-if="row.summary" class="mt-1 text-gray-700 dark:text-gray-200">{{ row.summary }}</p>
                  <p v-if="row.suites?.length" class="mt-1 text-xs text-gray-600 dark:text-gray-300">
                    Test suites: {{ row.suites.map(formatSuiteName).join(', ') }}
                  </p>
                  <p v-if="row.requirements?.length" class="mt-1 text-xs text-gray-500 dark:text-gray-400">
                    {{ row.requirements.join(' · ') }}
                  </p>
                </td>
                <td class="p-4 align-top">{{ row.primary_area || row.areas?.join(', ') || '—' }}</td>
                <td class="p-4 align-top">
                  {{ row.has_committed_plan ? row.tasks_total : 'No committed plan' }}
                  <span v-if="row.plans_total > 1" class="block text-xs text-gray-500 dark:text-gray-400">{{ row.plans_total }} plans</span>
                </td>
                <td class="p-4 align-top">
                  <template v-if="row.latest">
                    <a :href="executionHref(row)" :class="catalogLink"><StatusBadge :value="recordedTestOutcome(row.latest)" />
                      <span class="block">{{ formatDate(row.latest.timestamp) }}</span></a>
                    <a v-if="params.state === 'historyFailed' && row.lastFailure?.execution_id && row.lastFailure.execution_id !== row.latest.execution_id"
                      :href="executionHref(row, row.lastFailure)" :class="[catalogLink, 'mt-1 block text-xs']">Last failure or error</a>
                    <span v-if="row.definitionChanged" class="mt-1 block text-xs text-gray-500 dark:text-gray-400">Specs branch changed since last run</span>
                  </template>
                  <span v-else>{{ result.resultsAvailable ? 'No recorded run' : 'Results unavailable' }}</span>
                </td>
                <td class="p-4 align-top">{{ formatDuration(row.latest?.duration_s) }}</td>
                <td class="p-4 align-top">
                  <a v-if="row.filed" :href="catalogHref('catalog-detail', { ...listSettings, workflowId: row.workflow_id, catalogTab: 'findings' })" :class="catalogLink">{{ row.filed }}</a>
                  <span v-else>{{ row.latest && row.filed === 0 ? '0' : '—' }}</span>
                </td>
                <td v-if="showComparison" class="p-4 align-top">
                  {{ row.comparison }}
                  <span v-if="row.durationTrend" class="block text-xs text-gray-500 dark:text-gray-400">
                    Median {{ formatDuration(row.durationTrend.median) }}, p90 {{ formatDuration(row.durationTrend.p90) }} ({{ row.durationTrend.samples }} runs)
                  </span>
                </td>
              </tr>
              <tr v-if="!result.entries.length"><td :colspan="columns.length" class="p-8 text-center text-gray-500 dark:text-gray-400">No workflows match these filters.</td></tr>
            </tbody>
          </table>
        </div>
        <WorkflowPagination label="Catalog pages" items="workflows" :page="page" :loading="loading" multiple-only
          @previous="changePage" @next="changePage" />
        <details v-if="result.comparisons.length" class="rounded-lg border border-gray-200 p-4 dark:border-gray-700">
          <summary class="cursor-pointer text-sm font-medium">Only on main ({{ result.comparisons.length }})</summary>
          <ul class="mt-2 grid gap-1 text-sm">
            <li v-for="item in visibleComparisons" :key="item.workflow_id">
              <a :href="catalogHref('catalog-detail', { ...listSettings, branch: 'main', workflowId: item.workflow_id })" :class="catalogLink">{{ item.title }}</a>
            </li>
          </ul>
          <WorkflowPagination label="Catalog comparison pages" items="workflows" :page="comparisonPagination"
            :loading="loading" multiple-only @previous="comparisonPage.goTo" @next="comparisonPage.goTo" />
        </details>
      </div>
    </WorkflowLoadingResults>
  </section>
</template>
