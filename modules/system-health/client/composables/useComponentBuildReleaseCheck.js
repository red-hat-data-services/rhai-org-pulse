import { apiRequest } from '@shared/client/services/api'

export const lanes = [
  { id: 'build', label: 'Build / manifests' },
  { id: 'runtime', label: 'Deploy / reconcile' },
  { id: 'full-l2', label: 'Full L2 tests' }
]

export const statuses = {
  failed: { label: 'Failed', className: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300', dot: 'bg-red-500' },
  pending: { label: 'Pending', className: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300', dot: 'bg-amber-500' },
  unavailable: { label: 'Unavailable', className: 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300', dot: 'bg-gray-300 dark:bg-gray-600' },
  passed: { label: 'Passed', className: 'bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300', dot: 'bg-green-500' },
  skipped: { label: 'Skipped', className: 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300', dot: 'bg-gray-500' }
}

export const formatDate = (date) => date ? new Date(date).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—'
export const laneLabel = (id) => lanes.find((lane) => lane.id === id)?.label || id
export const outcome = (id) => statuses[id] || statuses.unavailable

const endpoint = '/modules/system-health/component-build-release-check'
export const loadSummary = () => apiRequest(`${endpoint}/summary`)
export const loadRepo = (repo) => apiRequest(`${endpoint}/repos/${encodeURIComponent(repo)}`)
export const triggerRefresh = () => apiRequest(`${endpoint}/refresh`, { method: 'POST' })
