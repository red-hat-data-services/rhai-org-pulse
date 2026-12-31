import { reactive } from 'vue'
import { apiRequest } from '@shared/client/services/api'
import { isVisibleJiraIssue } from '../utils/product-bugs'
import { useTrackedWorkflowLoad } from './useWorkflowLoadProgress'
import { WORKFLOW_PAGE_SIZE } from './useWorkflowPagination'
import { initialReleaseVersion, releaseVersionFromParams, resolveReleaseVersion } from './useReleaseDefault'

const BASE = '/modules/workflow-validation'
const EMPTY_FILTER_OPTIONS = { versions: [], providers: [], models: [], workflows: [], testSuites: [] }
let filterOptionsPromise
let versionInitialized = false
let explicitDateSelection = false

/**
 * Shared, module-wide filter state. Every view reads/writes the same object so
 * a version/verdict/search chosen on one page carries to the others — mirroring
 * the global filter bar in the reference OSD dashboard.
 */
export const filters = reactive({
  version: '',
  verdict: '',
  workflow: '',
  category: '',
  action: '',
  q: '',
  jiraScope: '',
  jiraSuiteMode: 'run',
  testSuite: '',
  invocationId: '',
  datePreset: '90',
  dateFrom: '',
  dateTo: ''
})

export function resetFilters() {
  versionInitialized = true
  explicitDateSelection = false
  const dates = defaultDateRange()
  filters.version = ''
  filters.verdict = ''
  filters.workflow = ''
  filters.category = ''
  filters.action = ''
  filters.q = ''
  filters.jiraScope = ''
  filters.jiraSuiteMode = 'run'
  filters.testSuite = ''
  filters.invocationId = ''
  filters.datePreset = '90'
  filters.dateFrom = dates.dateFrom
  filters.dateTo = dates.dateTo
}

export function hydrateFilters(params = {}, keys = []) {
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(params, key)) filters[key] = params[key]
  }
  if (keys.includes('version') && Object.hasOwn(params, 'version')) {
    filters.version = releaseVersionFromParams(params)
    versionInitialized = true
  }
  if (keys.some((key) => ['datePreset', 'dateFrom', 'dateTo'].includes(key)) && (
    Object.prototype.hasOwnProperty.call(params, 'dateFrom') || Object.prototype.hasOwnProperty.call(params, 'dateTo')
  )) explicitDateSelection = true
}

export function syncQueryParams(nav, values) {
  nav?.updateParams?.(Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value ?? ''])), { push: false })
}

export function filterQueryValues(keys = []) {
  return Object.fromEntries(keys.map((key) => [key, filters[key]]))
}

/** Build a query string from the shared filters plus any extra params. */
export function buildQuery(extra = {}, base = filters) {
  const params = new URLSearchParams()
  for (const [k, value] of Object.entries({ ...base, ...extra })) {
    const v = k === 'version' ? resolveReleaseVersion(value)
      : k === 'versions' && Array.isArray(value) ? value.map(resolveReleaseVersion).filter(Boolean) : value
    if (Array.isArray(v)) v.forEach(item => params.append(k, item))
    else if (v !== '' && v !== null && v !== undefined) params.set(k, v)
  }
  const s = params.toString()
  return s ? `?${s}` : ''
}

/** Compare arbitrary labels by their numeric runs, from left to right. */
export function compareVersionNumbers(a, b) {
  const numbers = (value) => (String(value).match(/\d+/g) || []).map((part) => BigInt(part))
  const left = numbers(a)
  const right = numbers(b)
  const length = Math.max(left.length, right.length)
  for (let index = 0; index < length; index += 1) {
    if (index >= left.length) return -1
    if (index >= right.length) return 1
    if (left[index] < right[index]) return -1
    if (left[index] > right[index]) return 1
  }
  return String(a).localeCompare(String(b))
}

export function highestNumberedVersion(versions = []) {
  const values = versions.map((version) => version?.value ?? version).filter(Boolean)
  const numbered = values.filter((value) => /\d/.test(String(value)))
  return numbered.reduce((highest, value) =>
    highest == null || compareVersionNumbers(value, highest) > 0 ? value : highest, null)
}

function inputDate(date) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function defaultDateRange(days = 90, now = new Date()) {
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const start = new Date(end)
  start.setDate(start.getDate() - (days - 1))
  return { dateFrom: inputDate(start), dateTo: inputDate(end) }
}

async function initializeVersionFilter({ requireOptions = false } = {}) {
  if (!versionInitialized) {
    versionInitialized = true
    if (!filters.version) filters.version = initialReleaseVersion()
  }
  if (!filterOptionsPromise) {
    filterOptionsPromise = apiRequest(`${BASE}/filters`)
      .then((options) => {
        if (!explicitDateSelection && !filters.dateFrom && !filters.dateTo) Object.assign(filters, defaultDateRange())
        return options
      })
  }

  const pending = filterOptionsPromise
  try {
    return await pending
  } catch (error) {
    if (!requireOptions) return EMPTY_FILTER_OPTIONS
    // Jira needs the filter options to choose a scope. Let its Retry start a fresh lookup.
    if (filterOptionsPromise === pending) filterOptionsPromise = null
    throw error
  }
}

async function filteredRequest(path, keys, extra, ...options) {
  await initializeVersionFilter()
  const scoped = Object.fromEntries(keys.map((key) => [key, filters[key]]))
  return apiRequest(`${BASE}/${path}${buildQuery(extra, scoped)}`, ...options)
}

// ─── Formatting helpers ───

export function formatUsd(n) {
  if (n == null) return '—'
  const value = Number(n)
  if (!Number.isFinite(value)) return '—'
  if (value >= 1000) return '$' + (value / 1000).toFixed(1) + 'k'
  return '$' + value.toFixed(2)
}

export function formatDuration(seconds) {
  if (seconds == null) return '—'
  const s = Math.round(seconds)
  if (s < 60) return s + 's'
  const m = Math.floor(s / 60)
  if (m < 60) return m + 'm ' + (s % 60) + 's'
  const h = Math.floor(m / 60)
  return h + 'h ' + (m % 60) + 'm'
}

export function formatPercent(rate) {
  if (rate == null) return '—'
  return Math.round(rate * 100) + '%'
}

export function formatDate(iso) {
  if (!iso) return '—'
  const d = new Date(iso)
  return d.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

export function formatRatio(value, total) {
  if (value == null || total == null) return '—'
  return `${value}/${total}`
}

export function formatSuiteName(value) {
  if (!value) return 'Unknown test run'
  return String(value).replaceAll(/[_-]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())
}

export function formatBuildId(value) {
  if (!value || String(value).toLowerCase() === 'unknown') return 'Unknown'
  return String(value).replace(/^sha256:/i, '').slice(0, 8)
}

const VERSION_COLORS = ['#3b82f6', '#f97316', '#a855f7', '#14b8a6', '#ec4899', '#eab308', '#06b6d4', '#ef4444', '#6366f1', '#84cc16', '#f43f5e', '#0ea5e9']

export function versionColor(version, domain = [], alpha = 1) {
  const versions = domain.length ? domain : [version || 'Unknown']
  const index = Math.max(0, versions.indexOf(version || 'Unknown'))
  const color = VERSION_COLORS[index % VERSION_COLORS.length]
  if (alpha >= 1) return color
  return `${color}${Math.round(alpha * 255).toString(16).padStart(2, '0')}`
}

export function compareTableValues(left, right, direction = 'asc') {
  const a = left == null ? '' : left
  const b = right == null ? '' : right
  const result = typeof a === 'number' && typeof b === 'number'
    ? a - b
    : String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' })
  return direction === 'desc' ? -result : result
}

export function displayedTestOutcome(test = {}) {
  const verdict = String(test.verdict || '').toUpperCase()
  if (test.passed === true || verdict === 'PASS') return 'PASS'
  if (!['FAIL', 'ERROR'].includes(verdict) && test.passed !== false) return verdict || 'UNKNOWN'
  const hasJiraIssue = (test.productBugs || []).some(isVisibleJiraIssue)
  return hasJiraIssue ? 'FAIL' : 'SKIP'
}

/** Use the execution's recorded verdict for the run overview and its drill-down. */
export function recordedTestOutcome(test = {}) {
  const verdict = String(test.verdict || '').trim().toUpperCase()
  if (verdict === 'SKIPPED') return 'SKIP'
  if (verdict) return verdict
  if (test.passed === true) return 'PASS'
  if (test.passed === false) return 'FAIL'
  return 'UNKNOWN'
}

export function displayedOutcomeCounts(tests = [], outcomeForTest = displayedTestOutcome) {
  return tests.reduce((counts, test) => {
    const verdict = outcomeForTest(test)
    const outcome = verdict === 'ERROR' ? 'fail' : verdict.toLowerCase()
    if (Object.hasOwn(counts, outcome)) counts[outcome] += 1
    return counts
  }, { pass: 0, fail: 0, skip: 0 })
}

export function runOutcomeCounts(run = {}) {
  if (Array.isArray(run.tests)) return displayedOutcomeCounts(run.tests)
  const pass = Number(run.passed) || 0
  const unsuccessful = (Number(run.failed) || 0) + (Number(run.errors) || 0)
  const jiraIssueTests = new Set((run.productBugs || [])
    .filter(isVisibleJiraIssue)
    .map((finding) => finding.workflow || finding.root_cause_id || finding.id)
    .filter(Boolean)).size
  const fail = Math.min(unsuccessful, jiraIssueTests)
  return { pass, fail, skip: Math.max(0, unsuccessful - fail) }
}

// ─── API ───

export const RECENT_RUNS_PAGE_SIZE = WORKFLOW_PAGE_SIZE

export function useWorkflowValidation() {
  const track = useTrackedWorkflowLoad()
  const request = (operation, path, ...options) => track(operation, () => apiRequest(`${BASE}/${path}`, ...options), options[0]?.signal)
  const withFilters = (path, keys, extra, ...options) => track(path, () => filteredRequest(path, keys, extra, ...options), options[0]?.signal)
  const getFilters = (options) => track('filters', () => initializeVersionFilter(options))
  const getRecentRuns = (params = {}, options = {}) => apiRequest(`${BASE}/test-suites${buildQuery({ pageSize: RECENT_RUNS_PAGE_SIZE, includeBugs: false, includeBugTickets: true, includeSummary: true, ...params }, {})}`, options)
  const getCiStatuses = (runs, refresh, signal) => apiRequest(`${BASE}/ci-status`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ runs, refresh }), signal
  })
  const getOverview = (extra = {}) => withFilters('overview', ['version', 'dateFrom', 'dateTo', 'testSuite', 'invocationId'], extra)
  const getCharts = (extra = {}) => withFilters('charts', ['version', 'dateFrom', 'dateTo', 'testSuite', 'invocationId'], extra)
  const getRuns = (cursor = '', size = 25, sorting = {}, options) => withFilters('runs', ['version', 'verdict', 'workflow', 'q', 'testSuite', 'invocationId', 'dateFrom', 'dateTo'], { cursor, size, ...sorting }, options)
  const getRun = (executionId, ...options) => request('run-detail', `runs/${encodeURIComponent(executionId)}`, ...options)
  const getBugs = (params, options) => {
    const path = `bugs${buildQuery(params, {})}`
    return params.includeAdjacent ? apiRequest(`${BASE}/${path}`, options) : request('bugs', path, options)
  }
  const getJiraSummary = (params, options) => request('jira-summary', `bugs/jira-summary${buildQuery(params, {})}`, options)
  const getWorkflowHistory = (workflow, ...options) => withFilters('workflow-history', ['version', 'dateFrom', 'dateTo'], { workflow }, ...options)
  const getCompareRuns = (testSuite = '', { version = '', ...options } = {}) =>
    request('compare-runs', `compare-runs${buildQuery({ testSuite, version }, {})}`, options)
  const getRunCompare = (baselineInvocation, targetInvocation, testSuite, { version = '', ...options } = {}) =>
    request('run-compare', `run-compare${buildQuery({ baselineInvocation, targetInvocation, testSuite, version }, {})}`, options)
  const getTestSuites = (params = {}, ...options) => request('test-suites', `test-suites${buildQuery(params, {})}`, ...options)
  const getTestSuite = (suite, invocationId) => request('test-suite', `test-suites/${encodeURIComponent(suite)}/${encodeURIComponent(invocationId)}`)

  return {
    getRecentRuns, getCiStatuses,
    getFilters, getOverview, getCharts, getRuns, getRun, getBugs, getJiraSummary,
    getWorkflowHistory,
    getCompareRuns, getRunCompare, getTestSuites, getTestSuite
  }
}
