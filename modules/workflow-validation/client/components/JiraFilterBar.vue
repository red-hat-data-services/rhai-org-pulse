<template>
  <div class="mb-4 rounded-xl border border-gray-100 bg-white p-3 shadow-sm dark:border-gray-700/60 dark:bg-gray-800">
    <fieldset aria-label="Jira filters" :disabled="!initialized" class="grid min-w-0 grid-cols-2 items-end gap-3 sm:flex sm:flex-wrap">
      <label :class="labelClass">View By
        <select v-model="filters.jiraScope" aria-label="View By" :class="inputClass" @change="changeScope">
          <option value="all">All Issues</option>
          <option value="suite">Test Suite</option>
          <option value="release">RHOAI Release</option>
          <option value="date">Date Range</option>
        </select>
      </label>

      <template v-if="filters.jiraScope === 'suite'">
        <label :class="labelClass">Test Suite
          <select v-model="filters.testSuite" aria-label="Test Suite" :class="inputClass" @change="changeSuite">
            <option v-for="suite in options.testSuites" :key="suite.value" :value="suite.value">{{ formatSuiteName(suite.value) }}</option>
          </select>
        </label>
        <label :class="labelClass" class="col-span-2">Show Issues From
          <select v-model="filters.jiraSuiteMode" aria-label="Show Issues From" :class="inputClass" @change="changeSuiteMode">
            <option value="run">Single test run</option>
            <option value="date">Date range</option>
          </select>
        </label>
        <label v-if="filters.jiraSuiteMode === 'run'" :class="labelClass" class="col-span-2">Test Run
          <select v-model="filters.invocationId" aria-label="Test Run" :class="inputClass" :disabled="!ready" @change="changeRun">
            <option v-for="run in suiteRuns" :key="run.invocationId" :value="run.invocationId">{{ formatDate(run.timestamp) }}</option>
          </select>
        </label>
      </template>

      <label v-if="filters.jiraScope === 'all' || filters.jiraScope === 'release'" :class="labelClass">RHOAI Version
        <select v-model="filters.version" aria-label="RHOAI Version" :class="inputClass" @change="emitChange">
          <option v-if="filters.jiraScope === 'all'" value="">All versions</option>
          <option v-for="version in options.versions" :key="version.value" :value="version.value">{{ version.value }}</option>
        </select>
      </label>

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

      <label :class="labelClass" class="col-span-2">Test
        <select v-model="filters.workflow" aria-label="Test" :class="inputClass" :disabled="!ready" @change="emitChange">
          <option value="">All tests</option>
          <option v-for="workflow in workflows" :key="workflow.value" :value="workflow.value">{{ workflow.label }}</option>
        </select>
      </label>

      <label :class="labelClass" class="col-span-2 sm:max-w-60">FBC fragment
        <select v-model="filters.fbc" aria-label="FBC fragment" :class="inputClass" @change="emitChange">
          <option value="">All fragments</option>
          <option v-if="filters.fbc && !fragmentReferences.includes(filters.fbc)" :value="filters.fbc">{{ fragmentOptionLabel(filters.fbc) }}</option>
          <option v-for="reference in fragmentReferences" :key="reference" :value="reference">{{ fragmentOptionLabel(reference) }}</option>
        </select>
      </label>

      <label :class="labelClass" class="col-span-2 flex-1 sm:min-w-[15rem]">Search
        <span class="relative">
          <SearchIcon :size="15" class="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
          <input v-model="filters.q" type="text" aria-label="Search Jira keys, tests, components, or issue details…" placeholder="Search issues"
            :class="[inputClass, 'w-full pl-8']" @input="scheduleSearch" @keyup.enter="emitChange" />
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
    <p v-if="loading" role="status" class="mt-3 text-sm text-gray-500 dark:text-gray-400">Loading Jira filters…</p>
    <div v-else-if="loadError" role="alert" class="mt-3 text-sm text-amber-800 dark:text-amber-300">
      Could not load Jira filters.
      <button type="button" class="ml-1 font-semibold underline" @click="retry">Retry</button>
    </div>
    <p v-if="fragmentsError" role="status" class="mt-3 text-xs text-gray-600 dark:text-gray-300">
      FBC fragment options unavailable.
      <button type="button" class="ml-1 font-semibold underline" @click="loadFragments">Retry</button>
    </p>
  </div>
</template>

<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { Search as SearchIcon } from 'lucide-vue-next'
import { defaultDateRange, formatDate, formatSuiteName, highestNumberedVersion, useWorkflowValidation } from '../composables/useWorkflowValidation'
import { fbcFragmentLabel } from '../utils/fbc-reference'
import { compareVersions } from '../../lib/versions'

const filters = defineModel('filters', { type: Object, required: true })
const emit = defineEmits(['change'])
const ready = defineModel('ready', { type: Boolean, default: false })
const loading = defineModel('loading', { type: Boolean, default: true })
const { getFilters, getTestSuite, getTestSuites, getWorkflows, getJiraFbcFragments } = useWorkflowValidation()
const options = ref({ versions: [], workflows: [], testSuites: [] })
const workflows = ref([])
const suiteRuns = ref([])
const initialized = ref(false)
const loadError = ref(false)
const fragmentReferences = ref([])
const fragmentsError = ref(false)
let fragmentsRequest
let selectionRequest = 0
let searchTimer
const inputClass = 'min-w-0 max-w-full text-sm font-normal rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-red-500/40'
const labelClass = 'flex min-w-0 max-w-full flex-col gap-1 text-xs font-semibold text-gray-500 dark:text-gray-400'

function fragmentOptionLabel(reference) {
  const digest = reference.match(/(?:^|@)(sha256:[a-f0-9]{64})$/i)?.[1]
  return digest ? fbcFragmentLabel({ digest }) : reference
}

function emitChange() {
  clearTimeout(searchTimer)
  if (ready.value) emit('change')
}

function scheduleSearch(event) {
  if (event.isComposing) return
  clearTimeout(searchTimer)
  searchTimer = setTimeout(emitChange, 300)
}

function setWorkflows(rows) {
  workflows.value = (rows || []).map((test) => ({
    value: test.value || test.workflow,
    label: test.label || test.workflowLabel || test.workflow_label || test.workflow
  })).filter((test, index, items) => test.value && items.findIndex((item) => item.value === test.value) === index)
    .sort((a, b) => a.label.localeCompare(b.label))
  if (filters.value.workflow && !workflows.value.some((workflow) => workflow.value === filters.value.workflow)) filters.value.workflow = ''
}

async function loadSelection({ reuseRuns = false } = {}) {
  const request = ++selectionRequest
  const { jiraScope, jiraSuiteMode, testSuite, dateFrom, dateTo } = filters.value
  let invocationId = filters.value.invocationId
  let runs = []
  let tests = options.value.workflows
  ready.value = false
  loading.value = true
  loadError.value = false

  try {
    if (jiraScope === 'suite' && testSuite) {
      if (jiraSuiteMode === 'date') {
        const response = await getWorkflows({ version: '', q: '', testSuite, dateFrom, dateTo })
        tests = response.workflows
      } else {
        runs = reuseRuns ? suiteRuns.value : (await getTestSuites({ suite: testSuite })).rows || []
        if (request !== selectionRequest) return
        invocationId = runs.find(run => run.invocationId === invocationId)?.invocationId || runs[0]?.invocationId || ''
        tests = invocationId ? (await getTestSuite(testSuite, invocationId)).tests : []
      }
    }
    if (request !== selectionRequest) return
    suiteRuns.value = runs
    filters.value.invocationId = invocationId
    setWorkflows(tests)
    ready.value = true
    clearTimeout(searchTimer)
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
  filters.value.invocationId = ''
  filters.value.workflow = ''
  loadSelection()
}

function changeSuiteMode() {
  filters.value.invocationId = ''
  filters.value.workflow = ''
  if (filters.value.jiraSuiteMode === 'date') {
    filters.value.datePreset = '90'
    Object.assign(filters.value, defaultDateRange(90))
  } else {
    filters.value.dateFrom = ''
    filters.value.dateTo = ''
  }
  loadSelection()
}

function changeRun() {
  loadSelection({ reuseRuns: true })
}

function changeScope() {
  filters.value.version = ''
  filters.value.testSuite = ''
  filters.value.jiraSuiteMode = 'run'
  filters.value.invocationId = ''
  filters.value.workflow = ''
  filters.value.dateFrom = ''
  filters.value.dateTo = ''
  if (filters.value.jiraScope === 'suite') {
    filters.value.testSuite = options.value.testSuites[0]?.value || ''
  } else {
    if (filters.value.jiraScope === 'release') filters.value.version = highestNumberedVersion(options.value.versions) || ''
    if (filters.value.jiraScope === 'date') {
      filters.value.datePreset = '90'
      Object.assign(filters.value, defaultDateRange(90))
    }
  }
  loadSelection()
}

function applyDatePreset() {
  if (filters.value.datePreset !== 'custom') Object.assign(filters.value, defaultDateRange(Number(filters.value.datePreset)))
  loadSelection()
}

function useCustomDates() {
  filters.value.datePreset = 'custom'
  loadSelection()
}

async function initialize() {
  const request = ++selectionRequest
  loading.value = true
  loadError.value = false
  try {
    const response = await getFilters({ requireOptions: true })
    if (request !== selectionRequest) return
    const versions = new Set(response.versions.map(({ value }) => value === '3.6' ? '3.6.0' : value))
    options.value = { ...response, versions: [...versions].sort((a, b) => compareVersions(b, a)).map(value => ({ value })) }
    if (filters.value.version === '3.6') filters.value.version = '3.6.0'
  } catch {
    if (request === selectionRequest) {
      loadError.value = true
      loading.value = false
    }
    return
  }
  initialized.value = true
  if (filters.value.jiraScope === 'suite') {
    filters.value.version = ''
    if (!filters.value.testSuite) filters.value.testSuite = options.value.testSuites[0]?.value || ''
    if (filters.value.jiraSuiteMode === 'date') {
      filters.value.invocationId = ''
      if (!filters.value.dateFrom && !filters.value.dateTo) Object.assign(filters.value, defaultDateRange(90))
    } else {
      filters.value.dateFrom = ''
      filters.value.dateTo = ''
    }
  } else if (filters.value.jiraScope === 'date') {
    filters.value.version = ''
    filters.value.testSuite = ''
    filters.value.invocationId = ''
    if (!filters.value.dateFrom && !filters.value.dateTo && filters.value.datePreset !== 'custom') {
      Object.assign(filters.value, defaultDateRange(Number(filters.value.datePreset) || 90))
    }
  } else {
    if (filters.value.jiraScope === 'release' && !filters.value.version) {
      filters.value.version = highestNumberedVersion(options.value.versions) || ''
    }
    filters.value.testSuite = ''
    filters.value.invocationId = ''
    filters.value.dateFrom = ''
    filters.value.dateTo = ''
  }
  loadSelection()
}

function retry() {
  if (initialized.value) loadSelection()
  else initialize()
}

async function loadFragments() {
  fragmentsRequest?.abort()
  const controller = new AbortController()
  fragmentsRequest = controller
  fragmentsError.value = false
  try {
    const { references } = await getJiraFbcFragments({ signal: controller.signal })
    if (!controller.signal.aborted) fragmentReferences.value = references || []
  } catch {
    if (!controller.signal.aborted) fragmentsError.value = true
  }
}

onMounted(() => { initialize(); loadFragments() })
onBeforeUnmount(() => { selectionRequest += 1; clearTimeout(searchTimer); fragmentsRequest?.abort() })
</script>
