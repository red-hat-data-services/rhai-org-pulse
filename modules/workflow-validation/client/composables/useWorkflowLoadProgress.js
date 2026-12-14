import { hasInjectionContext, inject, ref, shallowReactive } from 'vue'

export const WORKFLOW_LOAD_PROGRESS = Symbol('workflowLoadProgress')
export const PROGRESS_THRESHOLD_MS = 300
const INITIAL_ESTIMATE_MS = 5500
const SAMPLE_LIMIT = 5
const durationsByOperation = new Map()

function estimateFor(operation) {
  const samples = durationsByOperation.get(operation)
  if (!samples?.length) return INITIAL_ESTIMATE_MS
  const sorted = [...samples].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

/** Track foreground requests for one view and learn from completed waits. */
export function createWorkflowLoadProgress() {
  const pending = shallowReactive(new Set())
  const since = ref(null)

  async function track(operation, load, signal) {
    if (signal?.aborted) return load()
    const startedAt = performance.now()
    const request = { expectedBy: startedAt + estimateFor(operation) }
    if (!pending.size) since.value = startedAt
    pending.add(request)

    function finish() {
      if (pending.delete(request) && !pending.size) since.value = null
    }

    signal?.addEventListener('abort', finish, { once: true })
    try {
      const value = await load()
      const elapsed = performance.now() - startedAt
      if (!signal?.aborted && elapsed >= PROGRESS_THRESHOLD_MS) {
        const samples = durationsByOperation.get(operation) || []
        durationsByOperation.set(operation, [...samples.slice(1 - SAMPLE_LIMIT), elapsed])
      }
      return value
    } finally {
      signal?.removeEventListener('abort', finish)
      finish()
    }
  }

  return { pending, since, track }
}

export function useTrackedWorkflowLoad() {
  const progress = hasInjectionContext() ? inject(WORKFLOW_LOAD_PROGRESS, null) : null
  return progress?.track || ((_operation, load) => load())
}
