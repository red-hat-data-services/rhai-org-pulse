<script setup>
import { onMounted, computed } from 'vue'
import { useBuildHealth } from '../composables/useBuildHealth.js'
import BuildHealthNavigator from './components/BuildHealthNavigator.vue'
import BuildHealthWorkspace from './components/BuildHealthWorkspace.vue'
import { AlertTriangle, RefreshCw } from 'lucide-vue-next'

const {
  streams,
  selectedStreamId,
  selectedRunKey,
  selectedStream,
  selectedRun,
  loading,
  error,
  updatedAt,
  isStale,
  loadStreams,
  selectStream,
  selectRun
} = useBuildHealth()

onMounted(() => {
  loadStreams()
})

const formattedUpdatedAt = computed(() => {
  if (!updatedAt.value) return null
  return new Date(updatedAt.value).toLocaleString()
})

function handleRefresh() {
  loadStreams(true)
}
</script>

<template>
  <div class="flex flex-col gap-4">
    <div class="flex items-center justify-between flex-wrap gap-2">
      <div>
        <h2 class="text-xl font-semibold text-gray-900 dark:text-white">E2E Build Health</h2>
        <p class="text-sm text-gray-500 dark:text-gray-400">
          Stream navigation and triage workspace
        </p>
      </div>
      <div class="flex items-center gap-3">
        <span
          v-if="isStale && updatedAt"
          class="inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-medium bg-amber-100 text-amber-800 dark:bg-amber-900/20 dark:text-amber-400"
          role="status"
        >
          <AlertTriangle class="h-3 w-3" />
          Data may be stale
        </span>
        <span v-if="formattedUpdatedAt" class="text-xs text-gray-400 dark:text-gray-500">
          Updated {{ formattedUpdatedAt }}
        </span>
        <button
          type="button"
          class="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-md border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-800 hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-50"
          :disabled="loading"
          @click="handleRefresh"
        >
          <RefreshCw class="h-3.5 w-3.5" :class="{ 'animate-spin': loading }" />
          Refresh
        </button>
      </div>
    </div>

    <!-- Loading (initial) -->
    <div
      v-if="loading && !streams.length"
      class="flex items-center justify-center py-16"
      role="status"
      aria-label="Loading build health data"
    >
      <div class="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600"></div>
      <span class="ml-3 text-gray-600 dark:text-gray-400">Loading build health data…</span>
    </div>

    <!-- Error -->
    <div
      v-else-if="error"
      class="rounded-md bg-red-50 dark:bg-red-900/20 p-4"
      role="alert"
    >
      <div class="flex gap-3">
        <AlertTriangle class="h-5 w-5 text-red-400 shrink-0 mt-0.5" />
        <div>
          <h3 class="text-sm font-medium text-red-800 dark:text-red-200">Failed to load build health data</h3>
          <p class="mt-1 text-sm text-red-700 dark:text-red-300">{{ error }}</p>
        </div>
      </div>
    </div>

    <!-- Empty -->
    <div
      v-else-if="!loading && streams.length === 0"
      class="text-center py-16 bg-white dark:bg-gray-800 rounded-lg shadow"
      role="status"
    >
      <AlertTriangle class="mx-auto h-10 w-10 text-gray-400" />
      <h3 class="mt-3 text-sm font-medium text-gray-900 dark:text-white">No build health data</h3>
      <p class="mt-1 text-sm text-gray-500 dark:text-gray-400">
        No E2E build runs have been published yet. Data arrives from the Jenkins pipeline.
      </p>
    </div>

    <!-- Main triage workspace -->
    <div
      v-else
      class="flex flex-col lg:flex-row gap-4"
    >
      <BuildHealthNavigator
        :streams="streams"
        :selected-stream-id="selectedStreamId"
        :selected-run-key="selectedRunKey"
        :selected-stream="selectedStream"
        @select-stream="selectStream"
        @select-run="selectRun"
      />
      <BuildHealthWorkspace
        :run="selectedRun"
        :stream="selectedStream"
        :loading="loading"
      />
    </div>
  </div>
</template>
