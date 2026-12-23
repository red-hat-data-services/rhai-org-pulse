import { ref } from 'vue'
import { apiRequest } from '@shared/client/services/api'

const API = '/modules/system-health/kube-linter'

export function useKubeLinter() {
  const summary = ref(null)
  const loading = ref(true)
  const error = ref(null)
  const refreshing = ref(false)
  const refreshResult = ref(null)

  async function load() {
    loading.value = true
    error.value = null
    try {
      summary.value = await apiRequest(`${API}/summary`)
    } catch (err) {
      error.value = err.message || 'Could not load kube-linter data'
    } finally {
      loading.value = false
    }
  }

  async function refresh() {
    refreshing.value = true
    refreshResult.value = null
    try {
      refreshResult.value = await apiRequest(`${API}/refresh`, { method: 'POST' })
      await load()
    } catch (err) {
      refreshResult.value = err.status === 429 && err.data?.status === 'cooldown'
        ? { status: 'cooldown', retryAfter: err.data.retryAfter } : { status: 'error', message: err.data?.message || err.message }
    } finally {
      refreshing.value = false
    }
  }

  return { summary, loading, error, refreshing, refreshResult, load, refresh }
}

export function loadKubeLinterRepo(key) {
  return apiRequest(`${API}/repos/${encodeURIComponent(key)}`)
}

export const LANES = { push: 'Default-branch pushes', pull_request: 'Pull requests' }
export const STATUS = {
  succeeded: { label: 'Passed', badge: 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300', dot: 'bg-emerald-500', mark: '✓' },
  failed: { label: 'Failed', badge: 'border-red-200 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950/30 dark:text-red-300', dot: 'bg-red-500', mark: '×' },
  pending: { label: 'In flight', badge: 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300', dot: 'bg-amber-500', mark: '…' },
  neutral: { label: 'Neutral', badge: 'border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300', dot: 'bg-slate-400', mark: '–' },
  unavailable: { label: 'Unavailable', badge: 'border-gray-200 bg-gray-100 text-gray-600 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300', dot: 'bg-gray-300 dark:bg-gray-600', mark: '?' },
  'no-runs': { label: 'No runs', badge: 'border-gray-200 bg-gray-100 text-gray-600 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300', dot: 'bg-gray-300 dark:bg-gray-600', mark: '–' }
}
export const SCANNING = {
  confirmed: 'Analysis confirmed',
  'access-unavailable': 'Code Scanning access unavailable',
  'not-confirmed': 'No matching analysis in returned results',
  'no-upload-step': 'No SARIF upload step',
  'query-unavailable': 'Code Scanning query unavailable'
}
export const UPLOAD = {
  'upload-reported': 'SARIF upload reported',
  'upload-failed': 'SARIF upload failed',
  'upload-unreported': 'No successful SARIF upload reported',
  'no-upload-step': 'No SARIF upload step'
}

export const PANEL = 'rounded-xl border border-gray-200 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-800'
export const CONTROL = 'rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-700 focus:border-primary-500 focus:ring-primary-500 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200'
export const LINK = 'font-medium text-primary-700 hover:underline focus-visible:underline dark:text-primary-300'
export const MUTED = 'text-gray-500 dark:text-gray-400'

export function countLabel(count, singular, plural = `${singular}s`) {
  return `${count} ${count === 1 ? singular : plural}`
}

const dateFormatter = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
export function formatDate(value) {
  const date = Date.parse(value)
  return Number.isFinite(date) ? dateFormatter.format(date) : '—'
}

export function repoUrl(org, repo) {
  return `https://github.com/${encodeURIComponent(org)}/${encodeURIComponent(repo)}`
}

export function runUrl(org, repo, run) {
  return `${repoUrl(org, repo)}/actions/runs/${encodeURIComponent(run.id)}/attempts/${encodeURIComponent(run.attempt)}`
}

export function workflowUrl(org, repo, branch, workflow) {
  return `${repoUrl(org, repo)}/blob/${encodeURIComponent(branch)}/${workflow.path.split('/').map(encodeURIComponent).join('/')}`
}

export function jobUrl(org, repo, run, check) {
  return check.jobId
    ? `${repoUrl(org, repo)}/actions/runs/${encodeURIComponent(run.id)}/job/${encodeURIComponent(check.jobId)}`
    : runUrl(org, repo, run)
}
