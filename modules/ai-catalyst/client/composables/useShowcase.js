import { ref } from 'vue'
import { apiRequest } from '@shared/client/services/api.js'

const MODULE_API = '/modules/ai-catalyst/showcase'

// Shared catalog state. Detail state lives in ShowcaseDetailView so each mount
// owns its request and a stale detail can never outlive its view.
const entries = ref([])
const pillars = ref([])
const meta = ref({ fetchedAt: null, totalEntries: 0 })
const loading = ref(false)
const error = ref(null)
let listRequestId = 0

async function loadEntries() {
  const requestId = ++listRequestId
  loading.value = true
  error.value = null
  try {
    const data = await apiRequest(`${MODULE_API}/entries`)
    if (requestId !== listRequestId) return
    entries.value = data.entries || []
    pillars.value = data.pillars || []
    meta.value = { fetchedAt: data.fetchedAt, totalEntries: data.totalEntries }
  } catch (e) {
    if (requestId !== listRequestId) return
    error.value = e.message
  } finally {
    if (requestId === listRequestId) loading.value = false
  }
}

export function useShowcase() {
  return {
    entries,
    pillars,
    meta,
    loading,
    error,
    loadEntries,
  }
}

export function _resetForTesting() {
  entries.value = []
  pillars.value = []
  meta.value = { fetchedAt: null, totalEntries: 0 }
  loading.value = false
  error.value = null
  listRequestId = 0
}
