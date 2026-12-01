import { ref, computed } from 'vue'
import { apiRequest } from '@shared/client/services/api'

const STALE_THRESHOLD_MS = 24 * 60 * 60 * 1000

const streams = ref([])
const selectedStreamId = ref(null)
const selectedRunKey = ref(null)
const loading = ref(false)
const error = ref(null)
const updatedAt = ref(null)
let hasFetched = false

async function loadStreams(force = false) {
  if (hasFetched && !force) return
  loading.value = true
  error.value = null
  try {
    const data = await apiRequest('/modules/releases/build-health/runs')
    streams.value = data.streams || []
    updatedAt.value = data.updatedAt || null

    if (!selectedStreamId.value && streams.value.length > 0) {
      selectStream(streams.value[0].id)
    }
    hasFetched = true
  } catch (e) {
    error.value = e.message || 'Failed to load build health data'
    hasFetched = false
  } finally {
    loading.value = false
  }
}

function selectStream(streamId) {
  selectedStreamId.value = streamId
  const stream = streams.value.find(s => s.id === streamId)
  selectedRunKey.value = stream?.runs?.[0]?.runKey || null
}

function selectRun(runKey) {
  selectedRunKey.value = runKey
}

const selectedStream = computed(() =>
  streams.value.find(s => s.id === selectedStreamId.value) || null
)

const selectedRun = computed(() => {
  if (!selectedStream.value || !selectedRunKey.value) return null
  return selectedStream.value.runs.find(r => r.runKey === selectedRunKey.value) || null
})

const latestRunForStream = computed(() =>
  selectedStream.value?.runs?.[0] || null
)

const isStale = computed(() => {
  if (!updatedAt.value) return false
  return Date.now() - Date.parse(updatedAt.value) > STALE_THRESHOLD_MS
})

export function useBuildHealth() {
  return {
    streams,
    selectedStreamId,
    selectedRunKey,
    loading,
    error,
    updatedAt,
    selectedStream,
    selectedRun,
    latestRunForStream,
    isStale,
    loadStreams,
    selectStream,
    selectRun
  }
}
