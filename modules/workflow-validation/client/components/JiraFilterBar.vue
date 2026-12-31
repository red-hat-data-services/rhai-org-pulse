<template>
  <div class="mb-4 rounded-xl border border-gray-100 bg-white p-3 shadow-sm dark:border-gray-700/60 dark:bg-gray-800">
    <fieldset aria-label="Jira filters" :disabled="!initialized" class="grid min-w-0 grid-cols-2 items-end gap-3 sm:flex sm:flex-wrap">
      <label :class="labelClass">View By
        <select v-model="filters.jiraScope" aria-label="View By" :class="inputClass" @change="changeScope">
          <option value="all">All Issues</option>
          <option value="suite" :disabled="!suiteOptionsLoaded">Test Suite</option>
          <option value="release">RHOAI Release</option>
          <option value="date">Date Range</option>
        </select>
      </label>

      <template v-if="filters.jiraScope === 'suite'">
        <label :class="labelClass">Test Suite
          <select v-model="filters.testSuite" aria-label="Test Suite" :class="inputClass" @change="changeSuite">
            <option v-for="suite in testSuites" :key="suite.value" :value="suite.value">{{ formatSuiteName(suite.value) }}</option>
          </select>
        </label>
        <label :class="labelClass" class="col-span-2">Show Issues From
          <select v-model="filters.jiraSuiteMode" aria-label="Show Issues From" :class="inputClass" @change="changeSuiteMode">
            <option value="run">Single test run</option>
            <option value="date">Date range</option>
          </select>
        </label>
        <label v-if="filters.jiraSuiteMode === 'run'" :class="labelClass" class="col-span-2">Test Run
          <select v-model="filters.invocationId" aria-label="Test Run" :class="inputClass" :disabled="!ready" @change="emitChange">
            <option v-for="run in suiteRuns" :key="run.invocationId" :value="run.invocationId">{{ formatDate(run.timestamp) }}</option>
          </select>
        </label>
      </template>

      <RecentVersionSelect v-if="showsVersions" v-model="filters.versions" :options="versionOptions"
        :disabled="!ready" class="min-w-0 sm:w-52" @update:model-value="changeVersion" />

      <template v-if="filters.jiraScope === 'date' || (filters.jiraScope === 'suite' && filters.jiraSuiteMode === 'date')">
        <label :class="labelClass">Date Range
          <select v-model="filters.datePreset" aria-label="Date Range" :class="inputClass" @change="applyDatePreset">
            <option value="7">Last 7 days</option>
            <option value="30">Last 30 days</option>
            <option value="90">Last 90 days</option>
            <option value="custom">Custom dates</option>
          </select>
        </label>
        <label :class="labelClass">Start Date
          <input v-model="filters.dateFrom" type="date" aria-label="Start Date" :max="filters.dateTo || undefined" :class="inputClass" @change="useCustomDates" />
        </label>
        <label :class="labelClass">End Date
          <input v-model="filters.dateTo" type="date" aria-label="End Date" :min="filters.dateFrom || undefined" :class="inputClass" @change="useCustomDates" />
        </label>
      </template>

      <label :class="labelClass" class="col-span-2 flex-1 sm:min-w-[15rem]">Search
        <span class="relative">
          <SearchIcon :size="15" class="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
          <input v-model="search" type="text" aria-label="Search Jira keys, tests, components, or issue details…" placeholder="Search issues"
            :class="[inputClass, 'w-full pl-8']" @keydown.enter="applySearch" />
        </span>
      </label>
      <details class="relative col-span-2 ml-auto">
        <summary :class="[inputClass, 'cursor-pointer']">More filters</summary>
        <div class="absolute right-0 z-30 mt-1 w-56 rounded-md border border-gray-200 bg-white p-3 shadow-lg dark:border-gray-700 dark:bg-gray-800">
          <label class="flex cursor-pointer items-center gap-2 text-sm">
            <input v-model="filters.includeInternal" type="checkbox" class="accent-primary-600" @change="emitChange">
            Display internal bugs
          </label>
        </div>
      </details>
    </fieldset>
    <fieldset aria-label="Issue filters" :disabled="!ready" class="mt-3 grid min-w-0 grid-cols-2 gap-3 border-t border-gray-100 pt-3 dark:border-gray-700 sm:grid-cols-3">
      <label v-for="{ key, label, all, empty } in tableFilters" :key="key" :class="labelClass">
        {{ label }}
        <select v-model="filters[key]" :class="inputClass" :disabled="!tableOptions?.[key]?.length && !filters[key]" @change="emitChange">
          <option value="">{{ all }}</option>
          <option v-if="filters[key] && !tableOptions?.[key]?.some(option => option.value === filters[key])" :value="filters[key]">
            {{ filters[key] === 'none' ? empty : filters[key].replace(/^name:/, '') }}
          </option>
          <option v-for="option in tableOptions?.[key]" :key="option.value" :value="option.value">{{ option.label }}</option>
        </select>
      </label>
    </fieldset>
    <p v-if="loading" role="status" class="mt-3 text-sm text-gray-500 dark:text-gray-400">Loading Jira filters…</p>
    <div v-else-if="loadError" role="alert" class="mt-3 text-sm text-amber-800 dark:text-amber-300">
      Could not load Jira filters.
      <button type="button" class="ml-1 font-semibold underline" @click="retry">Retry</button>
    </div>
  </div>
</template>

<script setup>
import { computed, inject, onBeforeUnmount, onMounted, ref } from 'vue'
import { Search as SearchIcon } from 'lucide-vue-next'
import { defaultDateRange, formatDate, formatSuiteName, useWorkflowValidation } from '../composables/useWorkflowValidation'
import { jiraDateFilter, singleFilterValue, suiteOption, useSharedWorkflowFilters } from '../composables/useSharedWorkflowFilters'
import { initialReleaseVersion } from '../composables/useReleaseDefault'
import { filterInputClass as inputClass, filterLabelClass as labelClass } from '../utils/filter-styles'
import { runSuiteScope } from '../utils/run-suites'
import RecentVersionSelect from './RecentVersionSelect.vue'

const sharedFilters = useSharedWorkflowFilters(inject('moduleNav', null))
defineProps({ tableOptions: { type: Object, default: null } })
const tableFilters = [
  { key: 'jiraComponent', label: 'Component', all: 'All components', empty: 'No component' },
  { key: 'jiraStatus', label: 'Status', all: 'All statuses' },
  { key: 'jiraPriority', label: 'Priority', all: 'All priorities', empty: 'No priority' }
]
const filters = defineModel('filters', { type: Object, required: true })
const search = ref(filters.value.q)
const emit = defineEmits(['change'])
const ready = defineModel('ready', { type: Boolean, default: false })
const loading = defineModel('loading', { type: Boolean, default: true })
const versionOptions = defineModel('versionOptions', { type: Array, default: () => [] })
const showsVersions = computed(() => ['all', 'release'].includes(filters.value.jiraScope))
const { getFilters, getTestSuites, getRecentRuns } = useWorkflowValidation()
const testSuites = ref([])
const suiteOptionsLoaded = ref(false)
let versionOptionsLoaded = false
const suiteRuns = ref([])
const initialized = ref(false)
const loadError = ref(false)
let selectionRequest = 0

function emitChange() {
  if (ready.value) emit('change')
}

function applySearch(event) {
  if (event.isComposing) return
  event.preventDefault()
  filters.value.q = search.value.trim()
  emitChange()
}

async function loadSelection() {
  const request = ++selectionRequest
  const { jiraScope, jiraSuiteMode, testSuite, invocationId } = filters.value
  ready.value = false
  loading.value = true
  loadError.value = !suiteOptionsLoaded.value

  try {
    const [selection, recorded] = await Promise.all([
      jiraScope === 'suite' && jiraSuiteMode === 'run' && testSuite ? getTestSuites({ suite: testSuite }) : null,
      showsVersions.value && !versionOptionsLoaded ? getRecentRuns({
        pageSize: 1, includeSummary: false, includeBugTickets: false,
        suites: runSuiteScope(sharedFilters.suites ?? [], sharedFilters.externalOnly !== false)
      }).catch(() => {
        if (request === selectionRequest) loadError.value = true
        return null
      }) : null
    ])
    if (request !== selectionRequest) return
    if (recorded) {
      versionOptions.value = recorded.options.versions
      versionOptionsLoaded = true
    }
    const runs = selection?.rows || []
    suiteRuns.value = runs
    filters.value.invocationId = runs.find(run => run.invocationId === invocationId)?.invocationId || runs[0]?.invocationId || ''
    ready.value = true
    emit('change')
  } catch (error) {
    if (request !== selectionRequest) return
    loadError.value = true
    if (error instanceof TypeError || error instanceof RangeError) {
      console.warn('Unexpected Jira selection lookup error', error)
    }
  } finally {
    if (request === selectionRequest) loading.value = false
  }
}

function changeSuite() {
  sharedFilters.suites = filters.value.testSuite ? [filters.value.testSuite] : []
  filters.value.invocationId = ''
  loadSelection()
}

function changeSuiteMode() {
  filters.value.invocationId = ''
  if (filters.value.jiraSuiteMode === 'date') {
    restoreDates()
  } else {
    filters.value.dateFrom = ''
    filters.value.dateTo = ''
  }
  loadSelection()
}

function changeScope() {
  filters.value.versions = []
  filters.value.testSuite = ''
  filters.value.jiraSuiteMode = 'run'
  filters.value.invocationId = ''
  filters.value.dateFrom = ''
  filters.value.dateTo = ''
  if (filters.value.jiraScope === 'suite') {
    filters.value.testSuite = suiteOption(singleFilterValue(sharedFilters.suites), testSuites.value) || testSuites.value[0]?.value || ''
  } else if (filters.value.jiraScope === 'release') {
    filters.value.versions = sharedFilters.versions ?? [initialReleaseVersion()].filter(Boolean)
  } else if (filters.value.jiraScope === 'date') {
    restoreDates()
  }
  loadSelection()
}

function restoreDates() {
  const saved = jiraDateFilter(sharedFilters.dates)
  const datePreset = saved?.datePreset || '90'
  const bounds = saved && (datePreset === 'custom' || saved.dateFrom || saved.dateTo)
    ? { dateFrom: saved.dateFrom, dateTo: saved.dateTo }
    : defaultDateRange(Number(datePreset))
  Object.assign(filters.value, { datePreset, ...bounds })
}

function changeVersion() {
  sharedFilters.versions = [...filters.value.versions]
  emitChange()
}

function rememberDates() {
  const { datePreset, dateFrom, dateTo } = filters.value
  if (!(dateFrom && dateTo && dateFrom > dateTo)) sharedFilters.dates = { datePreset, dateFrom, dateTo }
}

function applyDatePreset() {
  if (filters.value.datePreset !== 'custom') Object.assign(filters.value, defaultDateRange(Number(filters.value.datePreset)))
  rememberDates()
  loadSelection()
}

function useCustomDates() {
  filters.value.datePreset = 'custom'
  rememberDates()
  loadSelection()
}

async function initialize() {
  const request = ++selectionRequest
  loading.value = true
  loadError.value = false
  try {
    const response = await getFilters({ requireOptions: true })
    if (request !== selectionRequest) return
    testSuites.value = response.testSuites
    suiteOptionsLoaded.value = true
  } catch {
    if (request !== selectionRequest) return
    if (filters.value.jiraScope === 'suite') {
      loadError.value = true
      loading.value = false
      return
    }
  }
  initialized.value = true
  if (filters.value.jiraScope === 'suite') {
    filters.value.versions = []
    filters.value.testSuite = suiteOption(filters.value.testSuite, testSuites.value) || testSuites.value[0]?.value || ''
    if (filters.value.jiraSuiteMode === 'date') {
      filters.value.invocationId = ''
      if (!filters.value.dateFrom && !filters.value.dateTo && filters.value.datePreset !== 'custom') {
        Object.assign(filters.value, defaultDateRange(Number(filters.value.datePreset) || 90))
      }
    } else {
      filters.value.dateFrom = ''
      filters.value.dateTo = ''
    }
  } else if (filters.value.jiraScope === 'date') {
    filters.value.versions = []
    filters.value.testSuite = ''
    filters.value.invocationId = ''
    if (!filters.value.dateFrom && !filters.value.dateTo && filters.value.datePreset !== 'custom') {
      Object.assign(filters.value, defaultDateRange(Number(filters.value.datePreset) || 90))
    }
  } else {
    filters.value.testSuite = ''
    filters.value.invocationId = ''
    filters.value.dateFrom = ''
    filters.value.dateTo = ''
  }
  loadSelection()
}

function retry() {
  if (suiteOptionsLoaded.value) loadSelection()
  else initialize()
}

onMounted(initialize)
onBeforeUnmount(() => { selectionRequest += 1 })
</script>
