import { onScopeDispose } from 'vue'
import { apiRequest } from '@shared/client/services/api'

export const JIRA_ISSUE_DETAILS = Symbol('workflow-validation-jira-issue-details')
const BATCH_SIZE = 50
const VALID_KEY = /^[A-Z][A-Z0-9_]*-\d+$/

/** Batch the issue rows rendered together and share any lookup already in flight. */
export function createJiraIssueDetailsLoader() {
  const controller = new AbortController()
  onScopeDispose(() => controller.abort())
  const pending = new Map()
  const queued = new Map()

  async function flush() {
    const requests = [...queued]
    queued.clear()
    for (let offset = 0; offset < requests.length; offset += BATCH_SIZE) {
      const batch = requests.slice(offset, offset + BATCH_SIZE)
      let issues = {}
      try {
        if (!controller.signal.aborted) {
          const query = new URLSearchParams({ keys: batch.map(([key]) => key).join(',') })
          const response = await apiRequest(`/modules/workflow-validation/bugs/details?${query}`, { signal: controller.signal })
          issues = response?.issues || {}
        }
      } catch { /* A Jira lookup failure leaves the report rows readable. */ }
      for (const [key, resolve] of batch) {
        pending.delete(key)
        resolve(issues[key] ?? null)
      }
    }
  }

  return function load(issueKey) {
    const key = typeof issueKey === 'string' ? issueKey.trim().toUpperCase() : ''
    if (key.length > 60 || !VALID_KEY.test(key)) return Promise.resolve(null)
    if (pending.has(key)) return pending.get(key)
    const promise = new Promise(resolve => queued.set(key, resolve))
    pending.set(key, promise)
    if (queued.size === 1) queueMicrotask(flush)
    return promise
  }
}
