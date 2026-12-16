<script setup>
import { computed, inject, onBeforeUnmount, ref, watch } from 'vue'
import StatusBadge from '../components/StatusBadge.vue'
import WorkflowLoadingResults from '../components/WorkflowLoadingResults.vue'
import { useTrackedWorkflowLoad } from '../composables/useWorkflowLoadProgress'
import { formatDate, formatDuration, recordedTestOutcome } from '../composables/useWorkflowValidation'
import { catalogControl, catalogFilters, catalogHref, catalogLink, catalogRequest } from '../composables/useWorkflowCatalog'

const testSuiteStructure = `${import.meta.env.BASE_URL}workflow-validation/test-suite-structure-dark.png`
const nav = inject('moduleNav')
const track = useTrackedWorkflowLoad()
const params = computed(() => catalogFilters(nav.params.value))
const branches = ref([])
const result = ref(null)
const error = ref('')
const loading = ref(true)
const search = ref('')
let request
let searchTimer
const cards = [
  ['defined', 'Workflows defined', ''],
  ['recorded', 'With a recorded run', 'recorded'],
  ['failed', 'Latest result failed or errored', 'failed'],
  ['noRun', 'Without a recorded run', 'noRun']
]
const extraFilters = [
  ['gate', 'Release gate'], ['gpu', 'Requires a GPU'],
  ['changed', 'Definition changed since last run'], ['noPlan', 'No committed plan']
]

function update(values) {
  nav.updateParams({ ...params.value, cursor: '', ...values }, { push: false })
}

function updateSearch(value) {
  search.value = value
  clearTimeout(searchTimer)
  searchTimer = setTimeout(() => update({ search: value }), 250)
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
      const data = await track('catalog-branches', () => catalogRequest('branches', {}, signal), signal)
      if (signal.aborted) return
      branches.value = data.branches
    }
    if (!branches.value.length) return
    const branch = filters.branch || branches.value.find(item => item.is_default_branch)?.branch || branches.value[0].branch
    const data = await track('catalog-workflows', () => catalogRequest('workflows', { ...filters, branch }, signal), signal)
    if (!signal.aborted) result.value = data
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

onBeforeUnmount(() => { request?.abort(); clearTimeout(searchTimer) })

const currentBranch = computed(() => params.value.branch || result.value?.head?.branch
  || branches.value.find(item => item.is_default_branch)?.branch || branches.value[0]?.branch)
const listSettings = computed(() => ({ ...params.value, branch: currentBranch.value }))
const pageNumber = computed(() => Math.floor((Number(params.value.cursor) || 0) / 25) + 1)
const detailHref = row => catalogHref('catalog-detail', { ...listSettings.value, workflowId: row.workflow_id })
const executionHref = row => catalogHref('run-detail', {
  runKey: row.latest.execution_id,
  catalogReturn: detailHref(row).split('?')[1],
  catalogTab: 'runs'
})
</script>

<template>
  <WorkflowLoadingResults label="Loading workflow catalog…" :loading="loading">
    <section class="space-y-5">
      <h2 class="text-2xl font-bold text-gray-900 dark:text-gray-100">Workflow Catalog</h2>
      <div class="flex flex-wrap items-end gap-3">
        <label class="grid gap-1 text-sm font-medium">
          Specs branch
          <select :value="currentBranch" :class="catalogControl" @change="update({ branch: $event.target.value, version: '', state: '' })">
            <option v-for="branch in branches" :key="branch.branch" :value="branch.branch">
              {{ branch.branch }}{{ branch.is_default_branch ? ' · Current development' : '' }}
            </option>
          </select>
        </label>
        <label class="grid gap-1 text-sm font-medium">
          Tested RHOAI version
          <select :value="params.version" :class="catalogControl" @change="update({ version: $event.target.value })">
            <option value="">All versions</option>
            <option v-for="version in result?.versions || []" :key="version">{{ version }}</option>
          </select>
        </label>
        <label class="grid gap-1 text-sm font-medium">
          Run history window
          <select :value="params.days" :class="catalogControl" @change="update({ days: $event.target.value, version: '' })">
            <option value="">All time</option>
            <option v-for="days in [7, 30, 90, 365]" :key="days" :value="String(days)">Last {{ days }} days</option>
          </select>
        </label>
        <label class="grid flex-1 gap-1 text-sm font-medium">
          Search workflows
          <input type="search" :class="catalogControl" :value="search" placeholder="Title, summary, ID, or tag" @input="updateSearch($event.target.value)">
        </label>
        <details class="relative">
          <summary :class="[catalogControl, 'cursor-pointer']">More filters</summary>
          <div class="absolute right-0 z-10 mt-1 grid w-72 gap-3 rounded-md border border-gray-200 bg-white p-4 shadow-lg dark:border-gray-700 dark:bg-gray-800">
            <label v-for="[key, name] in extraFilters" :key="key" class="flex items-center gap-2 text-sm">
              <input type="checkbox" :checked="params[key] === 'true'" @change="update({ [key]: $event.target.checked ? 'true' : '' })">
              {{ name }}
            </label>
          </div>
        </details>
      </div>

      <p v-if="error" role="alert" class="rounded-md bg-red-50 px-4 py-3 text-sm text-red-800 dark:bg-red-950/30 dark:text-red-200">{{ error }}</p>
      <p v-else-if="!loading && !branches.length" role="status" class="text-sm">No branch snapshots have been published yet.</p>
      <template v-if="result">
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

        <div class="grid grid-cols-2 gap-3 xl:grid-cols-4">
          <button v-for="[key, name, state] in cards" :key="key" type="button"
            :aria-pressed="params.state === state" :disabled="result.counts[key] === null"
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
              <tr><th class="p-4">Workflow</th><th class="p-4">Product area</th><th class="p-4">Tasks</th><th class="p-4">Latest result</th><th class="p-4">Duration</th><th class="p-4">Bugs filed</th>
                <th v-if="params.compare === 'true' && !result.head.is_default_branch" class="p-4">Compared with main</th></tr>
            </thead>
            <tbody class="divide-y divide-gray-100 dark:divide-gray-700">
              <tr v-for="row in result.entries" :key="row.workflow_id">
                <td class="max-w-lg p-4 align-top">
                  <a :href="detailHref(row)" :class="catalogLink">{{ row.title }}</a>
                  <div class="text-xs text-gray-500 dark:text-gray-400">{{ row.workflow_id }}</div>
                  <p v-if="row.summary" class="mt-1 text-gray-700 dark:text-gray-200">{{ row.summary }}</p>
                  <p v-if="row.release_gate || row.requirements?.length" class="mt-1 text-xs text-gray-500 dark:text-gray-400">
                    {{ [row.release_gate && 'Release gate', ...(row.requirements || [])].filter(Boolean).join(' · ') }}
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
                    <span v-if="row.definitionChanged" class="mt-1 block text-xs text-gray-500 dark:text-gray-400">Specs branch changed since last run</span>
                  </template>
                  <span v-else>{{ result.resultsAvailable ? 'No recorded run' : 'Results unavailable' }}</span>
                </td>
                <td class="p-4 align-top">{{ formatDuration(row.latest?.duration_s) }}</td>
                <td class="p-4 align-top">
                  <a v-if="row.filed" :href="catalogHref('catalog-detail', { ...listSettings, workflowId: row.workflow_id, catalogTab: 'findings' })" :class="catalogLink">{{ row.filed }}</a>
                  <span v-else>{{ row.latest && row.filed === 0 ? '0' : '—' }}</span>
                </td>
                <td v-if="params.compare === 'true' && !result.head.is_default_branch" class="p-4 align-top">
                  {{ row.comparison }}
                  <span v-if="row.durationTrend" class="block text-xs text-gray-500 dark:text-gray-400">
                    Median {{ formatDuration(row.durationTrend.median) }}, p90 {{ formatDuration(row.durationTrend.p90) }} ({{ row.durationTrend.samples }} runs)
                  </span>
                </td>
              </tr>
              <tr v-if="!result.entries.length"><td colspan="7" class="p-8 text-center text-gray-500 dark:text-gray-400">No workflows match these filters.</td></tr>
            </tbody>
          </table>
        </div>
        <nav v-if="result.total > 25 || params.cursor" aria-label="Catalog pages" class="flex items-center justify-end gap-3 text-sm">
          <button type="button" :class="catalogControl" :disabled="loading || pageNumber === 1" @click="update({ cursor: String(Math.max(0, (Number(params.cursor) || 0) - 25)) })">Previous</button>
          <span>Page {{ pageNumber }} of {{ Math.max(1, Math.ceil(result.total / 25)) }}</span>
          <button type="button" :class="catalogControl" :disabled="loading || !result.nextCursor" @click="update({ cursor: result.nextCursor })">Next</button>
        </nav>
        <details v-if="result.comparisons.length" class="rounded-lg border border-gray-200 p-4 dark:border-gray-700">
          <summary class="cursor-pointer text-sm font-medium">Only on main ({{ result.comparisons.length }})</summary>
          <ul class="mt-2 grid gap-1 text-sm">
            <li v-for="item in result.comparisons" :key="item.workflow_id">
              <a :href="catalogHref('catalog-detail', { branch: 'main', workflowId: item.workflow_id })" :class="catalogLink">{{ item.title }}</a>
            </li>
          </ul>
        </details>
      </template>
    </section>
  </WorkflowLoadingResults>
</template>
