<template>
  <div class="min-w-0" data-wv-mobile-menu>
    <div class="mb-5 flex flex-wrap items-start justify-between gap-4">
      <div class="min-w-0">
        <h2 class="text-2xl font-bold text-gray-900 dark:text-gray-100">Recent Runs</h2>
        <p class="mt-2 max-w-3xl text-sm leading-6 text-gray-600 dark:text-gray-300">
          Select a run for its results. Select a bug count to preview its Jira issues. All dates are UTC.
          A <strong class="font-medium">suite run</strong> has a recorded plan. Other runs are <strong class="font-medium">ad hoc</strong>.
        </p>
      </div>
      <div class="flex flex-wrap items-center gap-3">
        <button type="button" :disabled="loading" :class="buttonClass" @click="requestRuns(applied, true)">Refresh</button>
      </div>
    </div>
    <form aria-label="Run filters" class="mb-5 rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800" @submit.prevent="applyFilters">
      <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <RecentVersionSelect v-model="draft.versions" :options="versionOptionsReady ? options.versions : []"
          :disabled="!versionOptionsReady" @update:model-value="applyFilters('versions')" />
        <RecentFilterSelect v-model="draft.suites" :options="draft.externalOnly ? externalSuites : options.suites" label="Test suites"
          all-label="All suites"
          :format-label="value => suiteFilterLabel(value, draft)" @update:model-value="applyFilters('suites')" />
        <label class="text-sm text-gray-700 dark:text-gray-200">Run ID
          <input v-model="runSearch" aria-label="Run ID" type="search" maxlength="256" placeholder="Search any run ID" :class="inputClass" @keydown.enter="applyRunSearch">
        </label>
        <label class="text-sm text-gray-700 dark:text-gray-200">Date Range
          <select v-model="draft.datePreset" aria-label="Date Range" :class="inputClass" @change="applyDatePreset">
            <option value="all">All time</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="custom">Custom dates</option>
          </select>
        </label>
        <template v-if="draft.datePreset === 'custom'">
          <label class="text-sm text-gray-700 dark:text-gray-200">Start Date (UTC)
            <input v-model="draft.dateFrom" aria-label="Start Date (UTC)" type="date" :max="draft.dateTo || undefined" :class="inputClass" @change="applyFilters('dates')">
          </label>
          <label class="text-sm text-gray-700 dark:text-gray-200">End Date (UTC)
            <input v-model="draft.dateTo" aria-label="End Date (UTC)" type="date" :min="draft.dateFrom || undefined" :class="inputClass" @change="applyFilters('dates')">
          </label>
        </template>
      </div>
      <div class="mt-4 flex flex-wrap gap-3">
        <button ref="clearFiltersButton" type="button" :class="buttonClass" @click="clearFilters">Clear filters</button>
        <button type="button" :aria-pressed="draft.bugsOnly"
          :class="[buttonClass, draft.bugsOnly ? 'bg-primary-50 ring-1 ring-primary-400 dark:bg-primary-900/30' : '']"
          @click="draft.bugsOnly = !draft.bugsOnly; applyFilters()">Contains bugs only</button>
        <button type="button" :aria-pressed="draft.suiteRunsOnly"
          :class="[buttonClass, draft.suiteRunsOnly ? 'bg-primary-50 ring-1 ring-primary-400 dark:bg-primary-900/30' : '']"
          @click="draft.suiteRunsOnly = !draft.suiteRunsOnly; applyFilters()">Suite runs only</button>
        <details class="relative ml-auto">
          <summary :class="[buttonClass, 'cursor-pointer']">More filters</summary>
          <div class="absolute right-0 z-30 mt-1 w-56 rounded-md border border-gray-200 bg-white p-4 shadow-lg dark:border-gray-700 dark:bg-gray-800">
            <label class="flex cursor-pointer items-center gap-2 text-sm">
              <input type="checkbox" :checked="!draft.externalOnly" class="accent-primary-600"
                @change="setExternalOnly(!$event.target.checked)">
              Display internal suites
            </label>
          </div>
        </details>
      </div>
      <p v-if="invalidDateRange" role="alert" class="mt-3 text-sm text-amber-700 dark:text-amber-300">Start Date must be on or before End Date.</p>
      <ul v-if="appliedChips.length" ref="chipList" aria-label="Applied filters" class="mb-0 mt-3 flex list-none flex-wrap gap-2 border-t border-gray-100 pt-3 dark:border-gray-700">
        <li v-for="(chip, index) in appliedChips" :key="chip.key" class="min-w-0 max-w-full">
          <button type="button" :aria-label="chip.removeLabel" @click="removeFilter(chip, index, $event.currentTarget)"
            class="flex min-h-8 w-full items-center gap-1.5 rounded-full border border-gray-200 bg-gray-50 px-3 py-1 text-left text-xs font-medium text-gray-700 hover:bg-gray-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 dark:hover:bg-gray-600 dark:focus-visible:outline-primary-300">
            <span class="min-w-0 [overflow-wrap:anywhere]">{{ chip.label }}</span>
            <X :size="13" class="shrink-0" aria-hidden="true" />
          </button>
        </li>
      </ul>
    </form>
    <WorkflowLoadingResults label="Loading recent runs…" :loading="loading" :placeholder="!hasLoaded">
      <div v-if="error || restoreError" role="alert" class="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-5 dark:border-amber-800 dark:bg-amber-900/20">
        <p class="text-sm text-gray-800 dark:text-gray-200">{{ restoreError || error }}</p>
        <p v-if="hasLoaded" class="mt-1 text-sm text-gray-600 dark:text-gray-300">The previous results are still shown.</p>
        <button v-if="!restoreError" type="button" :disabled="loading" class="mt-2 text-sm font-semibold text-primary-700 dark:text-primary-300" @click="retryRuns">{{ restartRequired ? 'Return to first page' : 'Retry' }}</button>
      </div>
      <p v-if="bugFilterIncomplete" role="status" class="mb-4 text-sm text-amber-700 dark:text-amber-300">Some bug counts are unavailable. This filter shows only verified matches.</p>
      <VersionSummaryPanel v-if="hasLoaded" class="mb-5" :summary="summary"
        :show-bug-previews="!loading && !error && !restoreError && !invalidDateRange" @preview="openSummaryPreview" />
      <div v-if="hasLoaded" class="overflow-hidden rounded-xl border border-gray-100 bg-white dark:border-gray-700 dark:bg-gray-800">
        <div ref="tableScroll" role="region" aria-label="Recent runs table" tabindex="0" @focusin="revealFocusedRow($event.target)"
          class="table-scroll relative overflow-auto focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary-500">
          <table class="compact-summary w-full min-w-[69.5rem] table-fixed text-left text-sm">
            <caption class="sr-only">Recent Workflow Validation runs. Select a run to open its details.</caption>
            <colgroup>
              <col v-for="(width, index) in columnWidths" :key="index" :style="{ width: `${width}%` }">
            </colgroup>
            <thead class="sticky top-0 z-10 bg-white text-xs uppercase tracking-wide text-gray-500 dark:bg-gray-800 dark:text-gray-400">
              <tr>
                <th v-for="column in columns" :key="column.field" scope="col" :aria-label="column.label"
                  :aria-sort="column.sortLabel ? (applied.sortField === column.field ? (applied.sortDir === 'asc' ? 'ascending' : 'descending') : 'none') : undefined" class="p-0">
                  <button v-if="column.sortLabel" type="button" :aria-label="column.sortLabel"
                    class="flex min-h-12 w-full cursor-pointer items-center justify-between gap-3 px-5 py-3 text-left hover:bg-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary-500 dark:hover:bg-gray-700/30"
                    @click="setSort(column)">
                    <span>{{ column.label }}</span>
                    <span aria-hidden="true" class="shrink-0 text-sm">{{ applied.sortField === column.field ? (applied.sortDir === 'asc' ? '↑' : '↓') : '↕' }}</span>
                  </button>
                  <span v-else class="block px-5 py-3">{{ column.label }}</span>
                </th>
                <th v-for="column in countColumns" :key="column.key" scope="col" :aria-label="column.label" class="px-4 py-3 text-right">{{ column.label }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="run in runs" :key="JSON.stringify([run.suite, run.invocationId])" :tabindex="canOpen(run) ? 0 : undefined" :aria-label="canOpen(run) ? `Open run ${run.invocationId}` : undefined"
                class="border-b border-gray-50 dark:border-gray-700" :class="canOpen(run) ? 'cursor-pointer hover:bg-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary-500 dark:hover:bg-gray-700/30' : ''"
                @click="openRun(run, $event)" @keydown.enter.prevent="openRun(run, $event)">
                <td class="px-5 py-4">
                  <div class="font-medium text-gray-900 dark:text-gray-100">{{ run.suite ? formatSuiteName(run.suite) : 'Test suite unavailable' }}
                    <span v-if="run.suiteRun === true" data-testid="run-kind" title="This run has a suite plan with expected workflows."
                      class="ml-1 inline-block whitespace-nowrap rounded-full bg-primary-50 px-2 py-0.5 text-xs font-medium text-primary-700 dark:bg-primary-900/30 dark:text-primary-200">Suite run</span>
                    <span v-else-if="run.suiteRun === false" data-testid="run-kind" title="This run was not started as a test suite, so it has no expected set of workflows."
                      class="ml-1 inline-block whitespace-nowrap rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600 dark:bg-gray-700 dark:text-gray-300">Ad hoc</span>
                  </div>
                  <p v-if="run.invocationId" class="mt-1 text-xs text-gray-500 dark:text-gray-400">
                    <span class="font-medium">ID:</span>{{ ' ' }}<code class="select-text [overflow-wrap:anywhere]">{{ run.invocationId }}</code>
                  </p>
                </td>
                <td class="break-words px-5 py-4 font-mono text-xs text-gray-600 dark:text-gray-300">{{ run.rhoaiVersion ? versionLabel(run.rhoaiVersion) : 'Version unavailable' }}</td>
                <td class="whitespace-nowrap px-5 py-4 text-xs">
                  <button v-if="run.fbcFragment" type="button" aria-haspopup="dialog"
                    class="cursor-pointer rounded font-medium text-primary-700 underline hover:text-primary-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500 dark:text-primary-300"
                    :class="{ 'font-mono': run.fbcFragment.digest }"
                    @click.stop="openFbc(run.fbcFragment, $event.currentTarget)" @keydown.enter.stop>{{ fbcFragmentLabel(run.fbcFragment) }}</button>
                  <span v-else class="text-gray-500 dark:text-gray-400">FBC not recorded</span>
                </td>
                <td class="whitespace-nowrap px-5 py-4 text-gray-600 dark:text-gray-300">
                  <time v-if="validTime(run.timestamp)" :datetime="run.timestamp">
                    <span class="inline-block whitespace-nowrap">{{ recordedTime(run.timestamp).split(', ')[0] }},</span>{{ ' ' }}<span class="inline-block whitespace-nowrap">{{ recordedTime(run.timestamp).split(', ')[1] }}</span>
                  </time>
                  <template v-else-if="run.hasExecutions === false">
                    <span class="block">No execution recorded</span>
                    <time v-if="validTime(run.announcedAt)" :datetime="run.announcedAt" class="mt-1 block text-xs text-gray-500 dark:text-gray-400">
                      Announced {{ recordedTime(run.announcedAt) }}
                    </time>
                  </template>
                  <span v-else>Unavailable</span>
                </td>
                <td v-for="column in countColumns" :key="column.key" class="px-4 py-4 text-right tabular-nums" :title="countTitle(run, column)"
                  :class="run[column.key] > 0 && column.tone ? column.tone : 'text-gray-600 dark:text-gray-300'">
                  <div v-if="column.key === 'bugs' && (run.bugs === 0 || run.bugTickets?.outcomes)"
                    class="grid grid-cols-[minmax(1.5rem,auto)_minmax(0,1fr)] items-center gap-2">
                    <RunBugCount class="justify-self-end font-semibold" :count="run.bugs" :available="Boolean(run.bugTickets?.previews?.total)"
                      label="Preview total Jira issues" @open="openRunPreview(run, 'total', $event)" />
                    <dl aria-label="Bug counts by outcome"
                      class="grid grid-cols-[1fr_auto] gap-x-1.5 gap-y-0.5 border-l border-gray-200 pl-2 text-left text-xs dark:border-gray-700">
                      <dt>New</dt><dd class="text-right font-medium">
                        <RunBugCount :count="run.bugTickets?.outcomes?.opened ?? 0" :available="Boolean(run.bugTickets?.previews?.opened)"
                          label="Preview new Jira issues" @open="openRunPreview(run, 'opened', $event)" />
                      </dd>
                      <dt>Existing</dt><dd class="text-right font-medium">
                        <RunBugCount :count="run.bugTickets?.outcomes?.existing ?? 0" :available="Boolean(run.bugTickets?.previews?.existing)"
                          label="Preview existing Jira issues" @open="openRunPreview(run, 'existing', $event)" />
                      </dd>
                      <template v-if="run.bugTickets?.outcomes?.unknown">
                        <dt>Unknown</dt><dd class="text-right font-medium">{{ formatCount(run.bugTickets.outcomes.unknown) }}</dd>
                      </template>
                    </dl>
                  </div>
                  <span v-else :title="column.key === 'bugs' && run.bugTickets?.status === 'unavailable' ? 'Jira issue associations are unavailable. Use Refresh to retry.' : undefined">{{ countText(run, column) }}</span>
                  <span v-if="column.key === 'workflows' && run.suiteRun === true" data-testid="run-workflows-missing"
                    class="mt-1 block whitespace-normal text-xs leading-tight text-gray-500 dark:text-gray-400">
                    {{ missingResultsText(run) }}
                  </span>
                  <CiStatusBadge v-if="column.key === 'workflows' && run.ciStatusAvailable"
                    :status="ciStatusFor(run)" class="mt-1" />
                </td>
              </tr>
              <tr v-if="!runs.length"><td colspan="10" class="px-5 py-12 text-center text-gray-500 dark:text-gray-400">{{ page.total ? 'This page has changed. Use Previous to return to the first page.' : hasFilters ? 'No runs match these filters.' : 'No runs are available.' }}</td></tr>
            </tbody>
          </table>
        </div>
        <WorkflowPagination label="Recent run pages" items="runs" :page="page" :loading="loading"
          @previous="loadPage" @next="loadPage" />
        <p class="border-t border-gray-100 px-5 py-3 text-xs text-gray-500 dark:border-gray-700 dark:text-gray-400">— means a count is unavailable. For a suite run, Workflows shows planned workflows with a recorded result / planned workflows. Passed, Failed, and Skipped count tasks.</p>
      </div>
    </WorkflowLoadingResults>
    <RunBugPreview v-if="selectedPreview" :preview="selectedPreview" @close="closeBugPreview" />
    <RunFbcDialog v-if="selectedFbc" :fragment="selectedFbc" @close="closeFbc" />
  </div>
</template>
<script setup>
import externalSuiteValues from '../../lib/external-suites.json'
import { computed, inject, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import WorkflowPagination from '../components/WorkflowPagination.vue'
import { X } from 'lucide-vue-next'
import { formatSuiteName, syncQueryParams, useWorkflowValidation } from '../composables/useWorkflowValidation'
import { useTrackedWorkflowLoad } from '../composables/useWorkflowLoadProgress'
import { useRecentRunsPageCache } from '../composables/useRecentRunsPageCache'
import { useCiStatuses } from '../composables/useCiStatuses'
import CiStatusBadge from '../components/CiStatusBadge.vue'
import RecentVersionSelect from '../components/RecentVersionSelect.vue'
import RecentFilterSelect from '../components/RecentFilterSelect.vue'
import RunBugCount from '../components/RunBugCount.vue'
import RunBugPreview from '../components/RunBugPreview.vue'
import RunFbcDialog from '../components/RunFbcDialog.vue'
import { fbcFragmentLabel } from '../utils/fbc-reference'
import VersionSummaryPanel from '../components/VersionSummaryPanel.vue'
import WorkflowLoadingResults from '../components/WorkflowLoadingResults.vue'
import * as versionRules from '../../lib/versions.js'
import { useSharedWorkflowFilters } from '../composables/useSharedWorkflowFilters'
import { initialReleaseVersion, resolveReleaseVersion } from '../composables/useReleaseDefault'
import { describeVersionSelection } from '../utils/version-selection'
import '../styles/mobile-menu.css'
const { normalizeVersions, versionLabel } = versionRules
const nav = inject('moduleNav', null)
const sharedFilters = useSharedWorkflowFilters(nav)
const { getRecentRuns } = useWorkflowValidation()
const trackLoad = useTrackedWorkflowLoad()
const pageCache = useRecentRunsPageCache(getRecentRuns)
const { ciStatusFor, loadCiStatuses } = useCiStatuses()
const columns = [
  { field: 'suite', label: 'Test suite', sortLabel: 'Sort test suite', firstDirection: 'asc' },
  { field: 'version', label: 'Version', sortLabel: 'Sort version', firstDirection: 'desc' },
  { field: 'fbc', label: 'FBC fragment' },
  { field: 'timestamp', label: 'Executed at (UTC)', sortLabel: 'Sort execution time', firstDirection: 'desc' }
]
const countColumns = [
  { key: 'workflows', label: 'Workflows' },
  { key: 'tasks', label: 'Tasks' },
  { key: 'passed', label: 'Passed', tone: 'text-[color:var(--wv-pass)]' },
  { key: 'failed', label: 'Failed', tone: 'text-[color:var(--wv-fail)]' },
  { key: 'skipped', label: 'Skipped', tone: 'text-[color:var(--wv-skip)]' },
  { key: 'bugs', label: 'Total bugs' }
]
const columnWidths = [24.5, 8.5, 11, 11, 10, 6, 5, 5.5, 6, 12.5]
const fields = { runQuery: 'recentRun', datePreset: 'recentDatePreset', dateFrom: 'recentFrom', dateTo: 'recentTo', sortField: 'recentSortField', sortDir: 'recentSort', cursor: 'recentCursor', bugsOnly: 'recentBugsOnly', suiteRunsOnly: 'recentSuiteRunsOnly' }
const toggleFields = ['bugsOnly', 'suiteRunsOnly']
const legacyFilters = ['recentVersion', 'recentVersions', 'recentExternalOnly', ...Object.values(fields)]
const unfiltered = () => ({ versions: [], suites: [], runQuery: '', datePreset: 'all', dateFrom: '', dateTo: '', sortField: 'timestamp', sortDir: 'desc', cursor: '', bugsOnly: false, suiteRunsOnly: false, externalOnly: false })
const externalSuites = Object.keys(externalSuiteValues)
const selectedExternalSuites = suites => externalSuites.filter(suite => externalSuiteValues[suite].some(value => suites.includes(value)))

function apiQuery({ externalOnly, ...query }) {
  if (!externalOnly) return query
  const suites = query.suites.length ? query.suites : externalSuites
  return { ...query, suites: suites.flatMap(suite => externalSuiteValues[suite]) }
}
function suiteScope(query) {
  return JSON.stringify([...apiQuery(query).suites].sort())
}
const restoreError = ref('')
/** Return inclusive UTC calendar bounds for a date preset. */
function utcRange(days, now = new Date()) {
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  return { dateFrom: new Date(end.getTime() - (days - 1) * 86400000).toISOString().slice(0, 10), dateTo: end.toISOString().slice(0, 10) }
}
/** Restore page-owned filters while keeping legacy cursor spellings intact. */
function fromUrl() {
  const query = unfiltered(), params = nav?.params?.value || {}
  restoreError.value = ''
  const hasCursor = Boolean(params.recentCursor)
  const hasDates = ['recentDatePreset', 'recentFrom', 'recentTo'].some(name => Object.hasOwn(params, name))
  const hasSavedSuites = ['recentSuites', 'recentSuite'].some(name => Object.hasOwn(params, name))
  if (!hasCursor && !hasDates && sharedFilters.dates?.datePreset !== '365') Object.assign(query, sharedFilters.dates)
  for (const [key, name] of Object.entries(fields)) if (typeof params[name] === 'string') query[key] = params[name]
  for (const key of toggleFields) query[key] = params[fields[key]] === 'true'
  query.externalOnly = params.recentExternalOnly === 'true'
  if (params.recentVersions) {
    try {
      query.versions = JSON.parse(params.recentVersions)
      if (!Array.isArray(query.versions) || query.versions.length > 50 || query.versions.some(value => typeof value !== 'string' || !value || value.length > 256)) throw new Error()
    } catch { query.versions = []; restoreError.value = 'The saved version selection is invalid. Choose versions again or clear filters.' }
  } else if (typeof params.recentVersion === 'string' && params.recentVersion) query.versions = [params.recentVersion]
  else if (!query.cursor && !Object.hasOwn(params, 'recentVersions') && !Object.hasOwn(params, 'recentVersion')) {
    query.versions = sharedFilters.versions ?? [initialReleaseVersion()].filter(Boolean)
  }
  query.versions = query.versions.filter(value => resolveReleaseVersion(value))
  if (params.recentSuites !== undefined) {
    try {
      const suites = JSON.parse(params.recentSuites)
      if (!Array.isArray(suites) || suites.length > 50 || suites.some(value => typeof value !== 'string' || !value.trim() || value.length > 256)) throw new Error()
      query.suites = [...new Set(suites.map(value => value.trim()))].sort()
    } catch { restoreError.value = 'The saved test suite selection is invalid. Choose suites again or clear filters.' }
  } else if (typeof params.recentSuite === 'string') query.suites = params.recentSuite.trim() ? [params.recentSuite.trim()] : []
  else if (!legacyFilters.some(key => Object.hasOwn(params, key))) query.externalOnly = true
  if (!hasCursor && !hasSavedSuites && sharedFilters.suites) {
    query.suites = [...sharedFilters.suites]
  }
  if (!hasCursor && !hasSavedSuites && !Object.hasOwn(params, 'recentExternalOnly')) {
    query.externalOnly = sharedFilters.externalOnly ?? query.externalOnly
  }
  // Older default URLs saved both suite names and an empty toggle. Keep existing cursor scopes.
  if (params.recentExternalOnly === '' && !query.cursor && query.suites.length === externalSuites.length
    && externalSuites.every(suite => query.suites.includes(suite))) {
    query.externalOnly = true
    query.suites = []
  }
  if (query.externalOnly) query.suites = selectedExternalSuites(query.suites)
  query.sortDir = query.sortDir === 'asc' ? 'asc' : 'desc'
  if (!columns.some(column => column.sortLabel && column.field === query.sortField)) {
    query.sortField = 'timestamp'
    query.sortDir = 'desc'
    query.cursor = ''
  }
  if (!['all', '7', '30', '90', 'custom'].includes(query.datePreset)) query.datePreset = 'all'
  if (hasDates && !params.recentDatePreset && (query.dateFrom || query.dateTo)) query.datePreset = 'custom'
  if (query.datePreset === 'all') { query.dateFrom = ''; query.dateTo = '' }
  if (['7', '30', '90'].includes(query.datePreset) && !query.dateFrom && !query.dateTo) Object.assign(query, utcRange(Number(query.datePreset)))
  return query
}
const applied = ref(fromUrl()), draft = reactive({ ...applied.value })
const runSearch = ref(draft.runQuery)
watch(() => draft.runQuery, value => { runSearch.value = value })
const invalidDateRange = computed(() => draft.dateFrom && draft.dateTo && draft.dateFrom > draft.dateTo)
const runs = ref([]), options = ref({ versions: [], suites: [] }), page = ref({ total: 0, start: 0, end: 0, nextCursor: null, previousCursor: null })
const loading = ref(false), hasLoaded = ref(false), error = ref(''), restartRequired = ref(false), lastAttempt = ref({ ...applied.value })
const versionOptionsReady = computed(() => hasLoaded.value && suiteScope(draft) === suiteScope(applied.value))
function suiteFilterLabel(value, { externalOnly, suites }) {
  const name = formatSuiteName(value)
  const aliases = externalSuiteValues.release_gate
  return !externalOnly && aliases.includes(value) && aliases.every(alias => suites.includes(alias) || options.value.suites.includes(alias))
    ? `${name} (${value})` : name
}
const appliedChips = computed(() => {
  const { versions, suites, runQuery, dateFrom, dateTo, bugsOnly, suiteRunsOnly } = applied.value
  const chips = describeVersionSelection(versions, options.value.versions).groups
    .map(({ label, values }) => ({ key: `version:${JSON.stringify(values)}`, field: 'versions', values,
      label: `Version: ${label}`, removeLabel: `Remove version ${label}` }))
  for (const value of suites) {
    const name = suiteFilterLabel(value, applied.value)
    chips.push({ key: `suite:${value}`, field: 'suites', value, label: `Suite: ${name}`, removeLabel: `Remove suite ${name}` })
  }
  const runId = runQuery.trim()
  if (runId) chips.push({ key: 'run', field: 'runQuery', label: `Run ID: ${runId}`, removeLabel: 'Remove run ID filter' })
  if (dateFrom || dateTo) {
    const range = dateFrom && dateTo ? `${dateFrom} to ${dateTo}` : dateFrom ? `from ${dateFrom}` : `through ${dateTo}`
    chips.push({ key: 'date', field: 'dates', label: `Date: ${range} (UTC)`, removeLabel: 'Remove date range filter' })
  }
  if (bugsOnly) chips.push({ key: 'bugs', field: 'bugsOnly', label: 'Contains bugs only', removeLabel: 'Remove contains bugs only filter' })
  if (suiteRunsOnly) chips.push({ key: 'suiteRuns', field: 'suiteRunsOnly', label: 'Suite runs only', removeLabel: 'Remove suite runs only filter' })
  return chips
})
const hasFilters = computed(() => applied.value.externalOnly || appliedChips.value.length > 0)
const emptySummary = () => ({ suiteRuns: null, workflows: null, tasks: null, passed: null, failed: null, skipped: null, bugs: null })
const summary = ref(emptySummary()), bugFilterIncomplete = ref(false)
const tableScroll = ref(null), chipList = ref(null), clearFiltersButton = ref(null)
const selectedPreview = ref(null)
const previewTitles = { total: 'All Jira issues', opened: 'New Jira issues', existing: 'Existing Jira issues' }
let bugPreviewTrigger

function openSummaryPreview(group, trigger) {
  const preview = summary.value.bugPreviews?.[group]
  if (!preview) return
  bugPreviewTrigger = trigger
  selectedPreview.value = { ...preview, title: previewTitles[group], scope: 'Matching runs',
    occurrences: summary.value.bugOccurrences?.[group], incomplete: summary.value.bugsIncomplete }
}

function openRunPreview(run, group, trigger) {
  const preview = run.bugTickets?.previews?.[group]
  if (!preview) return
  bugPreviewTrigger = trigger
  selectedPreview.value = { ...preview, title: previewTitles[group], scope: `${formatSuiteName(run.suite)} · ID: ${run.invocationId}` }
}

async function closeBugPreview() {
  const trigger = bugPreviewTrigger
  bugPreviewTrigger = null
  selectedPreview.value = null
  await nextTick()
  const focusTarget = trigger?.isConnected ? trigger : clearFiltersButton.value
  focusTarget?.focus()
}

const selectedFbc = ref(null)
let fbcTrigger
function openFbc(fragment, trigger) {
  fbcTrigger = trigger
  selectedFbc.value = fragment
}
async function closeFbc() {
  const trigger = fbcTrigger
  fbcTrigger = null
  selectedFbc.value = null
  await nextTick()
  const focusTarget = trigger?.isConnected ? trigger : clearFiltersButton.value
  focusTarget?.focus()
}
const inputClass = 'mt-1 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-600 dark:bg-gray-900'
const buttonClass = 'rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700'
const formatter = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'UTC' })
const validTime = value => typeof value === 'string' && Number.isFinite(Date.parse(value))
const recordedTime = value => formatter.format(new Date(value))
const formatCount = value => value == null ? '—' : new Intl.NumberFormat('en-US').format(value)
const showsExpected = (run, column) => column.key === 'workflows' && run.suiteRun === true && Number.isInteger(run.workflowsExpected)
/** Show suite coverage as planned workflows with a result / planned workflows. */
const countText = (run, column) => showsExpected(run, column)
  ? `${formatCount(run.workflowsRan)} / ${formatCount(run.workflowsExpected)}` : formatCount(run[column.key])
const missingResultsText = run => Array.isArray(run.workflowsMissing)
  ? `${formatCount(run.workflowsMissing.length)} without a result` : 'Coverage unavailable'
/** Name the planned workflows without a recorded result. */
function countTitle(run, column) {
  if (column.key !== 'workflows' || run.suiteRun !== true) return undefined
  if (!Array.isArray(run.workflowsMissing)) return 'Suite coverage is unavailable for this run.'
  if (!run.workflowsMissing.length) return 'Every planned workflow has a recorded result.'
  return `No result recorded for ${run.workflowsMissing.map(workflow => workflow.title || workflow.workflowId).join(', ')}`
}
const canOpen = run => Boolean(run.suite && run.invocationId)
let active = true, sequence = 0, controller, writingParams = false
/** Open the exact suite and invocation while allowing users to select row text. */
function openRun(run, event) {
  if (!canOpen(run) || (event?.type === 'click' && window.getSelection()?.toString())) return
  const recentRunsQuery = new URLSearchParams(window.location.hash.split('?')[1] || '').toString()
  const params = { exactRun: '1', version: '', testSuite: run.suite, invocationId: run.invocationId, datePreset: 'all', dateFrom: '', dateTo: '',
    ...(recentRunsQuery ? { recentRunsQuery } : {}) }
  if (nav?.navigateTo) nav.navigateTo('overview', params)
  else window.location.hash = `/workflow-validation/overview?${new URLSearchParams(params)}`
}
/** Keep a focused row or Jira link clear of the sticky header. */
function revealFocusedRow(target) {
  const scroll = tableScroll.value
  if (!scroll?.contains(target) || !target.closest('tbody')) return
  const bounds = target.getBoundingClientRect()
  const headerBottom = scroll.querySelector('thead').getBoundingClientRect().bottom
  const tableBottom = scroll.getBoundingClientRect().bottom
  if (bounds.top < headerBottom) scroll.scrollTop -= headerBottom - bounds.top
  else if (bounds.bottom > tableBottom) scroll.scrollTop += bounds.bottom - tableBottom
}
function displayPage(data) {
  pageCache.show(data)
  summary.value = { ...emptySummary(), ...data.summary }; bugFilterIncomplete.value = data.bugFilterIncomplete === true
  runs.value = data.rows; page.value = { total: data.total, start: data.start, end: data.end, nextCursor: data.nextCursor, previousCursor: data.previousCursor }; options.value = data.options
  const focused = document.activeElement
  if (tableScroll.value?.contains(focused) && focused.closest('tbody')) {
    nextTick(() => {
      if (!tableScroll.value?.contains(focused)) return
      // Moving a keyed row can drop focus. Restore it only if focus went back to the page.
      if (document.activeElement === document.body) focused.focus({ preventScroll: true })
      if (document.activeElement === focused) revealFocusedRow(focused)
    })
  } else if (tableScroll.value) tableScroll.value.scrollTop = 0
}

/** Load a validated page, ignore stale responses, and commit matching URL and cursor state. */
async function requestRuns(query, refresh = false, paginate = false) {
  const current = ++sequence
  controller?.abort()
  if (!paginate) pageCache.reset()
  if (restoreError.value || (query.dateFrom && query.dateTo && query.dateFrom > query.dateTo)) { loading.value = false; error.value = ''; return }
  controller = new AbortController()
  const requested = { ...query, versions: [...query.versions], suites: [...query.suites] }
  lastAttempt.value = requested
  loading.value = true; error.value = ''; restartRequired.value = false
  try {
    const signal = controller.signal
    const data = (paginate && pageCache.get(requested.cursor))
      || await trackLoad('recent-runs', () => pageCache.load(apiQuery(requested), { refresh, paginate, signal }), signal)
    if (!active || current !== sequence) return
    displayPage(data)
    // Keep the original spelling while a restored cursor still depends on its scope.
    if (!requested.cursor) requested.versions = normalizeVersions(requested.versions)
    applied.value = requested; hasLoaded.value = true
    void loadCiStatuses(data.rows, refresh)
    // A cursor belongs to the family that produced it, even when shared after the next GA switch.
    const savedVersions = requested.cursor ? requested.versions.map(resolveReleaseVersion).filter(Boolean) : requested.versions
    writingParams = true
    try {
      syncQueryParams(nav, { ...Object.fromEntries(Object.entries(fields).map(([key, name]) => [name, toggleFields.includes(key) ? (requested[key] ? 'true' : '') : requested[key]])),
        recentExternalOnly: String(requested.externalOnly),
        recentVersions: savedVersions.length ? JSON.stringify(savedVersions) : '', recentVersion: '',
        recentSuites: JSON.stringify(requested.suites), recentSuite: '' })
    } finally { writingParams = false }
    void prefetchPages()
  } catch (err) {
    if (active && current === sequence) {
      error.value = err.message || 'Failed to load recent runs.'
      restartRequired.value = err.data?.code === 'STALE_CURSOR'
    }
  }
  finally { if (active && current === sequence) loading.value = false }
}
/** Refill the window after a move, including a move made during the previous refill. */
async function prefetchPages() {
  const current = sequence
  const handled = await pageCache.prefetch(apiQuery(applied.value))
  if (handled !== undefined && active && !loading.value && (handled || current !== sequence)) void prefetchPages()
}
/** Retry a failed request, returning changed version results to page one. */
function retryRuns() {
  requestRuns({ ...lastAttempt.value, ...(restartRequired.value ? { cursor: '' } : {}) }, true)
}
function setExternalOnly(externalOnly) {
  if (draft.externalOnly && !externalOnly) {
    draft.suites = draft.suites.flatMap(suite => externalSuiteValues[suite])
  }
  draft.externalOnly = externalOnly
  return applyFilters('externalOnly')
}
/** Apply canonical filters from page one after a user changes the selection. */
function applyFilters(changed) {
  restoreError.value = ''
  if (draft.externalOnly) draft.suites = selectedExternalSuites(draft.suites)
  const versions = normalizeVersions(draft.versions)
  if (changed === 'suites' || changed === 'clear') sharedFilters.suites = [...draft.suites]
  if (changed === 'versions' || changed === 'clear') sharedFilters.versions = versions
  if ((changed === 'dates' || changed === 'clear') && !invalidDateRange.value) {
    const { datePreset, dateFrom, dateTo } = draft
    sharedFilters.dates = { datePreset, dateFrom, dateTo }
  }
  if (changed === 'externalOnly') sharedFilters.externalOnly = draft.externalOnly
  return requestRuns({ ...draft, versions, cursor: '' })
}
/** Remove one filter and keep keyboard focus in the filter controls. */
async function removeFilter(chip, index, button) {
  const wasFocused = document.activeElement === button
  // Failed or invalid edits do not belong to the results these chips describe.
  if (error.value || restoreError.value || invalidDateRange.value) Object.assign(draft, applied.value)
  switch (chip.field) {
    case 'versions': draft.versions = normalizeVersions(draft.versions).filter(value => !chip.values.includes(value)); break
    case 'suites': draft.suites = draft.suites.filter(value => value !== chip.value); break
    case 'dates': Object.assign(draft, { datePreset: 'all', dateFrom: '', dateTo: '' }); break
    case 'runQuery': draft.runQuery = ''; break
    case 'bugsOnly': draft.bugsOnly = false; break
    case 'suiteRunsOnly': draft.suiteRunsOnly = false; break
  }
  await applyFilters(chip.field)
  await nextTick()
  if (!wasFocused || button.isConnected || document.activeElement !== document.body) return
  const remaining = chipList.value?.querySelectorAll('button')
  const next = remaining?.[index] || remaining?.[index - 1] || clearFiltersButton.value
  next?.focus()
}
/** Set the date bounds for the selected preset before applying filters. */
function applyDatePreset() {
  Object.assign(draft, draft.datePreset === 'all' ? { dateFrom: '', dateTo: '' } : draft.datePreset === 'custom' ? {} : utcRange(Number(draft.datePreset)))
  applyFilters('dates')
}
/** Reverse the active sort or use the new column’s first direction, only for valid dates. */
function setSort(column) {
  if (invalidDateRange.value) return
  // During a request, reverse the latest intent; otherwise follow the displayed rows.
  const current = loading.value ? lastAttempt.value : applied.value
  draft.sortDir = current.sortField === column.field ? (current.sortDir === 'asc' ? 'desc' : 'asc') : column.firstDirection
  draft.sortField = column.field
  applyFilters()
}
function applyRunSearch(event) {
  if (event.isComposing) return
  event.preventDefault()
  draft.runQuery = runSearch.value.trim()
  applyFilters()
}
/** Restore the newest-first first page within the selected suite visibility. */
function clearFilters() {
  runSearch.value = ''
  Object.assign(draft, { ...unfiltered(), externalOnly: draft.externalOnly })
  applyFilters('clear')
}
/** Load a neighboring page with the exact filter scope that produced its cursor. */
function loadPage(cursor) { requestRuns({ ...applied.value, cursor: cursor || '' }, false, true) }
watch(() => nav?.params?.value, () => {
  if (writingParams) return
  const query = fromUrl()
  if (JSON.stringify(query) === JSON.stringify(applied.value)) return
  Object.assign(draft, query)
  requestRuns(query)
}, { deep: true, flush: 'sync' })
onMounted(() => requestRuns(applied.value))
onBeforeUnmount(() => { active = false; sequence += 1; controller?.abort(); pageCache.reset() })
</script>

<style scoped>
.table-scroll {
  max-height: min(34rem, 65vh);
}
.compact-summary :is(td, th:not(.p-0)) {
  padding-inline: 0.625rem;
}
.compact-summary td:first-child {
  padding-inline-end: 0.25rem;
}
.compact-summary th button {
  padding-inline: 0.625rem;
  gap: 0.375rem;
}
.compact-summary thead {
  text-transform: none;
  letter-spacing: normal;
}
.compact-summary :is(th, td):nth-child(3),
.compact-summary :is(th, td):nth-child(4) {
  white-space: normal;
}
.compact-summary :is(th, td):nth-child(n + 5) {
  padding-inline: 0.5rem;
  text-align: center;
  white-space: nowrap;
}
</style>
