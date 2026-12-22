import { apiRequest } from '@shared/client/services/api'
import { buildQuery } from './useWorkflowValidation'

const API = '/modules/workflow-validation/catalog'
const FILTERS = ['branch', 'version', 'days', 'search', 'suite', 'area', 'gate', 'gpu', 'changed', 'noPlan', 'state', 'compare', 'sort', 'direction', 'cursor']

export const CATALOG_PAGE_SIZE = 25
export const catalogControl = 'rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100'
export const catalogLink = 'font-medium text-blue-700 hover:underline dark:text-blue-400'

export function catalogFilters(params = {}) {
  return {
    ...Object.fromEntries(FILTERS.map(key => [key, params[key] || ''])),
    externalOnly: params.externalOnly === 'false' ? 'false' : 'true'
  }
}

export function catalogHref(route = 'catalog', params = {}) {
  return `#/workflow-validation/${route}${buildQuery(params, {})}`
}

export function catalogRequest(path, params = {}, signal) {
  return apiRequest(`${API}/${path}${buildQuery(params, {})}`, { signal })
}

export function catalogWorkflowPath(branch, id) {
  return `workflows/${encodeURIComponent(branch)}/${encodeURIComponent(id)}`
}
