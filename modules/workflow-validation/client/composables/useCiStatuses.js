import { onBeforeUnmount, ref } from 'vue'
import { useWorkflowValidation } from './useWorkflowValidation'

const BATCH_SIZE = 10
// A batch can read the job and then its trace, with separate 4-second limits.
const BATCH_DEADLINE_MS = 9_000
const unknown = { state: 'unknown' }
const runKey = run => JSON.stringify([run.suite, run.invocationId])

export function useCiStatuses() {
  const { getCiStatuses } = useWorkflowValidation()
  const statuses = ref(new Map())
  let controller

  function clearCiStatuses() {
    controller?.abort()
    controller = undefined
    statuses.value = new Map()
  }

  async function loadCiStatuses(rows, refresh = false) {
    clearCiStatuses()
    const runs = rows.filter(row => row.ciStatusAvailable).map(({ suite, invocationId }) => ({ suite, invocationId }))
    if (!runs.length) return

    const request = new AbortController()
    controller = request
    for (let offset = 0; offset < runs.length; offset += BATCH_SIZE) {
      const batch = runs.slice(offset, offset + BATCH_SIZE)
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(BATCH_DEADLINE_MS)])
      const response = await getCiStatuses(batch, refresh, signal).catch(() => null)
      if (request.signal.aborted) return
      batch.forEach((run, index) => statuses.value.set(runKey(run), response?.statuses?.[index] ?? unknown))
    }
    controller = undefined
  }

  onBeforeUnmount(clearCiStatuses)
  return { ciStatusFor: run => run && statuses.value.get(runKey(run)), loadCiStatuses, clearCiStatuses }
}
