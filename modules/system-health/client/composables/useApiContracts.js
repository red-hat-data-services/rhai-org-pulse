import { ref, computed } from 'vue'
import { apiRequest } from '@shared/client/services/api'

const summary = ref(null)
const loading = ref(false)
const error = ref(null)
const refreshing = ref(false)
const refreshResult = ref(null)
let summaryRequestId = 0

export function formatRelativeTime(dateStr) {
  if (!dateStr) return '—'
  const diff = Date.now() - new Date(dateStr).getTime()
  const mins = Math.floor(diff / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return mins + ' min ago'
  const hours = Math.floor(mins / 60)
  if (hours < 24) return hours + 'h ago'
  const days = Math.floor(hours / 24)
  return days + 'd ago'
}

export function formatDate(dateStr) {
  if (!dateStr) return '—'
  return new Date(dateStr).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })
}

export function statusLabel(status) {
  switch (status) {
    case 'pass': return 'Passing'
    case 'fail': return 'Failing'
    case 'pending': return 'Pending'
    case 'neutral': return 'Neutral'
    case 'disabled': return 'Disabled'
    case 'no-runs': return 'No runs'
    default: return 'Unknown'
  }
}

export function statusBadgeClass(status) {
  switch (status) {
    case 'pass':
      return 'bg-green-100 dark:bg-green-500/20 text-green-700 dark:text-green-400 border-green-300 dark:border-green-500/30'
    case 'fail':
      return 'bg-red-100 dark:bg-red-500/20 text-red-700 dark:text-red-400 border-red-300 dark:border-red-500/30'
    case 'pending':
      return 'bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-400 border-amber-300 dark:border-amber-500/30'
    case 'neutral':
      return 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 border-gray-300 dark:border-gray-600'
    default:
      return 'bg-gray-50 dark:bg-gray-800 text-gray-500 dark:text-gray-400 border-gray-200 dark:border-gray-700'
  }
}

export function kindLabel(kind) {
  switch (kind) {
    case 'openapi': return 'OpenAPI'
    case 'crd': return 'CRD'
    case 'manifest': return 'Manifest'
    case 'consumer': return 'Consumer'
    case 'coverage': return 'Coverage'
    default: return kind || 'Other'
  }
}

export function kindChipClass(kind) {
  switch (kind) {
    case 'openapi':
      return 'bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-200 dark:border-blue-500/30'
    case 'crd':
      return 'bg-purple-50 dark:bg-purple-500/10 text-purple-700 dark:text-purple-400 border-purple-200 dark:border-purple-500/30'
    case 'manifest':
      return 'bg-indigo-50 dark:bg-indigo-500/10 text-indigo-700 dark:text-indigo-400 border-indigo-200 dark:border-indigo-500/30'
    case 'consumer':
      return 'bg-teal-50 dark:bg-teal-500/10 text-teal-700 dark:text-teal-400 border-teal-200 dark:border-teal-500/30'
    default:
      return 'bg-gray-50 dark:bg-gray-700 text-gray-600 dark:text-gray-300 border-gray-200 dark:border-gray-600'
  }
}

export function shortSha(sha) {
  return sha ? String(sha).slice(0, 10) : null
}

export function useApiContracts() {
  async function loadSummary() {
    const requestId = ++summaryRequestId
    loading.value = true
    error.value = null
    try {
      const data = await apiRequest('/modules/system-health/api-contracts/summary')
      if (requestId !== summaryRequestId) return null
      summary.value = data
      return data
    } catch (err) {
      if (requestId !== summaryRequestId) return null
      error.value = err.message || 'Failed to load API-contract data'
      summary.value = null
      return null
    } finally {
      if (requestId === summaryRequestId) loading.value = false
    }
  }

  async function loadRepoDetail(repoKey) {
    return apiRequest(`/modules/system-health/api-contracts/repos/${encodeURIComponent(repoKey)}`)
  }

  async function refresh() {
    refreshing.value = true
    refreshResult.value = null
    try {
      const result = await apiRequest('/modules/system-health/api-contracts/refresh', { method: 'POST' })
      refreshResult.value = result
      if (result.status === 'success' || result.status === 'partial') await loadSummary()
      return result
    } catch (err) {
      refreshResult.value = err.status === 429 && err.data?.status === 'cooldown'
        ? { status: 'cooldown', retryAfter: err.data.retryAfter }
        : { status: 'error', message: err.message }
      return refreshResult.value
    } finally {
      refreshing.value = false
    }
  }

  const totals = computed(() => summary.value?.totals || {})
  const repos = computed(() => summary.value?.repos || [])
  const recentFailures = computed(() => summary.value?.recentFailures || [])

  return {
    summary, totals, repos, recentFailures,
    loading, error, refreshing, refreshResult,
    loadSummary, loadRepoDetail, refresh
  }
}
