<script setup>
import { useBuildHealth } from './composables/useBuildHealth.js'
import BuildHealthRunDetail from './components/BuildHealthRunDetail.vue'
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Loader2,
  XCircle
} from 'lucide-vue-next'

const {
  streams,
  activeStreamRuns,
  selectedStreamKey,
  selectedRunKey,
  selectedRun,
  loading,
  error,
  selectStream,
  selectRun
} = useBuildHealth()

const resultIcons = { SUCCESS: CheckCircle2, UNSTABLE: AlertTriangle, FAILURE: XCircle, ABORTED: XCircle }
const resultColors = {
  SUCCESS: 'text-green-500',
  UNSTABLE: 'text-yellow-500',
  FAILURE: 'text-red-500',
  ABORTED: 'text-gray-400'
}

function formatRelativeTime(iso) {
  if (!iso) return ''
  const diff = Date.now() - new Date(iso).getTime()
  const minutes = Math.floor(diff / 60000)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  return `${days}d ago`
}

function handleRunKeydown(event, runKey) {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    selectRun(runKey)
  }
}

function handleStreamKeydown(event, key) {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    selectStream(key)
  }
}
</script>

<template>
  <div>
    <div class="mb-4">
      <h2 class="text-xl font-bold text-gray-900 dark:text-gray-100">E2E Build Health</h2>
      <p class="text-sm text-gray-500 dark:text-gray-400 mt-0.5">
        End-to-end test run results across streams and releases
      </p>
    </div>

    <!-- Loading -->
    <div v-if="loading" class="flex items-center justify-center py-12">
      <Loader2 class="h-6 w-6 animate-spin text-gray-400" />
      <span class="ml-2 text-sm text-gray-500 dark:text-gray-400">Loading build health data…</span>
    </div>

    <!-- Error -->
    <div v-else-if="error" class="rounded-md bg-red-50 dark:bg-red-900/20 p-4">
      <div class="flex items-start gap-3">
        <AlertTriangle class="h-5 w-5 text-red-400 flex-shrink-0 mt-0.5" />
        <div>
          <p class="text-sm font-medium text-red-800 dark:text-red-200">Failed to load build health data</p>
          <p class="text-sm text-red-700 dark:text-red-300 mt-1">{{ error }}</p>
        </div>
      </div>
    </div>

    <!-- Empty -->
    <div v-else-if="streams.length === 0" class="text-center py-12 text-gray-500 dark:text-gray-400">
      <p class="text-sm">No E2E build health runs found in the last 30 days.</p>
    </div>

    <!-- Main layout: sidebar + detail -->
    <div v-else class="flex flex-col lg:flex-row gap-4">
      <!-- Left sidebar: streams + run list -->
      <nav
        class="lg:w-72 xl:w-80 flex-shrink-0 bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 overflow-hidden"
        aria-label="Build health stream and run navigation"
      >
        <!-- Stream selector -->
        <div class="border-b border-gray-200 dark:border-gray-700">
          <div class="flex flex-wrap gap-1 p-2" role="tablist" aria-label="Reporting streams">
            <button
              v-for="stream in streams"
              :key="stream.key"
              role="tab"
              :aria-selected="selectedStreamKey === stream.key"
              :class="[
                'px-3 py-1.5 text-xs font-medium rounded-md transition-colors',
                selectedStreamKey === stream.key
                  ? 'bg-primary-600 text-white'
                  : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700'
              ]"
              @click="selectStream(stream.key)"
              @keydown="handleStreamKeydown($event, stream.key)"
              data-testid="stream-tab"
            >
              {{ stream.label }}
              <span class="ml-1 opacity-70">({{ stream.runs.length }})</span>
            </button>
          </div>
        </div>

        <!-- Run list -->
        <ul class="divide-y divide-gray-100 dark:divide-gray-700/50 max-h-[480px] overflow-y-auto" role="listbox" aria-label="Runs for selected stream">
          <li
            v-for="run in activeStreamRuns"
            :key="run.runKey"
            role="option"
            :aria-selected="selectedRunKey === run.runKey"
            tabindex="0"
            :class="[
              'flex items-center gap-2 px-3 py-2.5 cursor-pointer transition-colors text-sm',
              selectedRunKey === run.runKey
                ? 'bg-primary-50 dark:bg-primary-900/20 border-l-2 border-primary-600'
                : 'hover:bg-gray-50 dark:hover:bg-gray-700/50 border-l-2 border-transparent'
            ]"
            @click="selectRun(run.runKey)"
            @keydown="handleRunKeydown($event, run.runKey)"
            data-testid="run-list-item"
          >
            <component
              :is="resultIcons[run.run.result] || XCircle"
              class="h-4 w-4 flex-shrink-0"
              :class="resultColors[run.run.result] || 'text-gray-400'"
            />
            <div class="min-w-0 flex-1">
              <p class="text-gray-900 dark:text-gray-100 truncate text-xs font-medium">
                {{ run.run.displayName || `#${run.jenkins.buildNumber}` }}
              </p>
              <p class="text-xs text-gray-500 dark:text-gray-400">
                {{ formatRelativeTime(run.run.completedAt) }}
                <span v-if="run.environment.name"> · {{ run.environment.name }}</span>
              </p>
            </div>
            <ChevronRight
              v-if="selectedRunKey === run.runKey"
              class="h-3.5 w-3.5 text-primary-500 flex-shrink-0"
            />
          </li>
        </ul>
      </nav>

      <!-- Right: detail panel -->
      <div class="flex-1 min-w-0" data-testid="run-detail-panel">
        <BuildHealthRunDetail :run="selectedRun" />
      </div>
    </div>
  </div>
</template>
