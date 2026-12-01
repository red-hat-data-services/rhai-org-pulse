import { ref, computed, onMounted } from 'vue'
import { apiRequest } from '@shared/client/services/api'

export function useBuildHealth() {
  const allRuns = ref([])
  const loading = ref(false)
  const error = ref(null)
  const selectedStreamKey = ref(null)
  const selectedRunKey = ref(null)

  const streams = computed(() => {
    const groups = new Map()

    for (const run of allRuns.value) {
      const stream = run.reporting?.stream
      let key, label
      if (stream === 'odh-nightly') {
        key = 'odh-nightly'
        label = 'ODH Nightly'
      } else {
        const version = run.release?.version
        if (!version) continue
        key = `release-${version}`
        label = `RHOAI ${version}`
      }

      if (!groups.has(key)) {
        groups.set(key, { key, label, runs: [] })
      }
      groups.get(key).runs.push(run)
    }

    const result = Array.from(groups.values())
    result.sort((a, b) => {
      if (a.key === 'odh-nightly') return -1
      if (b.key === 'odh-nightly') return 1
      return b.key.localeCompare(a.key)
    })
    return result
  })

  const activeStreamRuns = computed(() => {
    const stream = streams.value.find(s => s.key === selectedStreamKey.value)
    return stream ? stream.runs : []
  })

  const selectedRun = computed(() => {
    if (!selectedRunKey.value) return null
    return allRuns.value.find(r => r.runKey === selectedRunKey.value) || null
  })

  function selectStream(key) {
    selectedStreamKey.value = key
    const stream = streams.value.find(s => s.key === key)
    selectedRunKey.value = stream?.runs[0]?.runKey || null
  }

  function selectRun(runKey) {
    selectedRunKey.value = runKey
  }

  async function fetchRuns() {
    loading.value = true
    error.value = null
    try {
      const data = await apiRequest('/modules/releases/build-health/runs')
      allRuns.value = data.runs || []

      if (!selectedStreamKey.value && streams.value.length > 0) {
        selectStream(streams.value[0].key)
      }
    } catch (err) {
      error.value = err.message || 'Failed to load build health data'
      allRuns.value = []
    } finally {
      loading.value = false
    }
  }

  onMounted(fetchRuns)

  return {
    allRuns,
    streams,
    activeStreamRuns,
    selectedStreamKey,
    selectedRunKey,
    selectedRun,
    loading,
    error,
    selectStream,
    selectRun,
    fetchRuns
  }
}
