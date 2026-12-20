import { ref, computed } from 'vue'
import { apiRequest } from '@shared/client/services/api.js'

const BASE = '/modules/product-builds/nightly-pipelines'

export function useNightlyPipelines() {
  const runs = ref([])
  const schedules = ref([])
  const scheduleId = ref(null)
  const schedule = computed(() => schedules.value.find(s => s.id === scheduleId.value))
  const pipelines = computed(() => runs.value.filter(p => p.schedule_id === scheduleId.value))
  const jobs = ref(null)
  const selectedPipelineId = ref(null)
  const loading = ref(false)
  const jobsLoading = ref(false)
  const error = ref(null)
  const packages = ref({})
  const packagesLoading = ref(new Set())
  const rca = ref(null)
  const rcaLoading = ref(false)

  async function loadPipelines(limit = 14) {
    loading.value = true
    error.value = null
    try {
      const data = await apiRequest(`${BASE}?limit=${limit}`)
      runs.value = data.pipelines || []
      schedules.value = data.schedules || [data.schedule || {}]
      scheduleId.value = data.schedules ? data.schedule_id : undefined
    } catch (e) {
      error.value = e.message
      runs.value = []
    } finally {
      loading.value = false
    }
  }

  async function loadPipelineJobs(pipelineId) {
    jobsLoading.value = true
    error.value = null
    selectedPipelineId.value = pipelineId
    jobs.value = null
    rca.value = null
    packages.value = {}
    packagesLoading.value = new Set()
    try {
      const result = await apiRequest(`${BASE}/${pipelineId}/jobs`)
      if (pipelineId === selectedPipelineId.value) jobs.value = result
    } catch (e) {
      if (pipelineId !== selectedPipelineId.value) return
      error.value = e.message
      jobs.value = null
    } finally {
      if (pipelineId === selectedPipelineId.value) jobsLoading.value = false
    }
  }

  async function loadRca(pipelineId) {
    rca.value = null
    rcaLoading.value = true
    try {
      const result = await apiRequest(`${BASE}/${pipelineId}/rca`)
      if (pipelineId === selectedPipelineId.value) rca.value = result
    } catch {
      if (pipelineId === selectedPipelineId.value) rca.value = null
    } finally {
      if (pipelineId === selectedPipelineId.value) rcaLoading.value = false
    }
  }

  async function loadCollectionPackages(pipelineId, collection) {
    if (packages.value[collection] || packagesLoading.value.has(collection)) return
    packagesLoading.value = new Set([...packagesLoading.value, collection])
    try {
      const data = await apiRequest(`${BASE}/${pipelineId}/packages?collection=${encodeURIComponent(collection)}`)
      if (pipelineId !== selectedPipelineId.value) return
      packages.value = { ...packages.value, [collection]: data }
    } catch (e) {
      if (pipelineId !== selectedPipelineId.value) return
      packages.value = { ...packages.value, [collection]: { error: e.message } }
    } finally {
      if (pipelineId === selectedPipelineId.value) {
        const next = new Set(packagesLoading.value)
        next.delete(collection)
        packagesLoading.value = next
      }
    }
  }

  const latestPipeline = computed(() => pipelines.value[0] || null)

  const successRate = computed(() => {
    if (!pipelines.value.length) return 0
    const passed = pipelines.value.filter(p => p.status === 'success').length
    return Math.round((passed / pipelines.value.length) * 100)
  })

  const currentStreak = computed(() => {
    if (!pipelines.value.length) return { status: null, count: 0 }
    const first = pipelines.value[0].status
    let count = 0
    for (const p of pipelines.value) {
      if (p.status !== first) break
      count++
    }
    return { status: first, count }
  })

  const lastSuccess = computed(() => {
    return pipelines.value.find(p => p.status === 'success') || null
  })

  return {
    pipelines,
    schedule,
    schedules,
    scheduleId,
    jobs,
    selectedPipelineId,
    loading,
    jobsLoading,
    error,
    packages,
    packagesLoading,
    rca,
    rcaLoading,
    loadPipelines,
    loadPipelineJobs,
    loadRca,
    loadCollectionPackages,
    latestPipeline,
    successRate,
    currentStreak,
    lastSuccess,
  }
}