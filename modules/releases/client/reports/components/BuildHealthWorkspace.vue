<script setup>
import { computed } from 'vue'
import {
  CheckCircle2,
  XCircle,
  AlertTriangle,
  MinusCircle,
  ExternalLink,
  Clock,
  Server,
  Cpu,
  FileText,
  Info
} from 'lucide-vue-next'

const props = defineProps({
  run: { type: Object, default: null },
  stream: { type: Object, default: null },
  loading: { type: Boolean, default: false }
})

const resultConfig = computed(() => {
  if (!props.run) return null
  const result = props.run.run.result
  switch (result) {
    case 'SUCCESS': return {
      icon: CheckCircle2,
      label: 'Passed',
      bg: 'bg-green-50 dark:bg-green-900/20',
      text: 'text-green-700 dark:text-green-400',
      border: 'border-green-200 dark:border-green-800',
      iconColor: 'text-green-500 dark:text-green-400'
    }
    case 'FAILURE': return {
      icon: XCircle,
      label: 'Failed',
      bg: 'bg-red-50 dark:bg-red-900/20',
      text: 'text-red-700 dark:text-red-400',
      border: 'border-red-200 dark:border-red-800',
      iconColor: 'text-red-500 dark:text-red-400'
    }
    case 'UNSTABLE': return {
      icon: AlertTriangle,
      label: 'Unstable',
      bg: 'bg-amber-50 dark:bg-amber-900/20',
      text: 'text-amber-700 dark:text-amber-400',
      border: 'border-amber-200 dark:border-amber-800',
      iconColor: 'text-amber-500 dark:text-amber-400'
    }
    case 'ABORTED': return {
      icon: MinusCircle,
      label: 'Aborted',
      bg: 'bg-gray-50 dark:bg-gray-900/20',
      text: 'text-gray-700 dark:text-gray-400',
      border: 'border-gray-200 dark:border-gray-700',
      iconColor: 'text-gray-400 dark:text-gray-500'
    }
    default: return {
      icon: Clock,
      label: result || 'Unknown',
      bg: 'bg-gray-50 dark:bg-gray-900/20',
      text: 'text-gray-700 dark:text-gray-400',
      border: 'border-gray-200 dark:border-gray-700',
      iconColor: 'text-gray-400 dark:text-gray-500'
    }
  }
})

const formattedTimestamp = computed(() => {
  if (!props.run?.run?.completedAt) return null
  return new Date(props.run.run.completedAt).toLocaleString()
})

const formattedDuration = computed(() => {
  if (!props.run?.run?.durationMs) return null
  const ms = props.run.run.durationMs
  const mins = Math.floor(ms / 60000)
  const secs = Math.floor((ms % 60000) / 1000)
  if (mins === 0) return `${secs}s`
  return `${mins}m ${secs}s`
})

const environment = computed(() => {
  if (!props.run?.environment) return null
  const env = props.run.environment
  const parts = [env.name, env.platform, env.clusterType].filter(Boolean)
  return parts.length ? parts.join(' · ') : null
})

const testCounts = computed(() => {
  if (!props.run?.tests) return null
  const tests = props.run.tests
  if (tests.collectionState === 'unavailable' && !tests.counts) {
    return { state: 'unavailable' }
  }
  return {
    state: tests.collectionState || 'unknown',
    passed: tests.counts?.passed,
    failed: tests.counts?.failed,
    skipped: tests.counts?.skipped,
    suiteCount: tests.suiteCount
  }
})

function formatCount(value) {
  if (value === null || value === undefined) return '—'
  return value.toLocaleString()
}

const failedCases = computed(() => {
  if (!props.run?.tests?.failedCases?.length) return []
  return props.run.tests.failedCases
})

const agentAnalysis = computed(() => props.run?.agentAnalysis || null)

const releaseInfo = computed(() => {
  if (!props.run?.release) return null
  const r = props.run.release
  const parts = []
  if (r.product) parts.push(r.product)
  if (r.version) parts.push(`v${r.version}`)
  if (r.installedVersion && r.installedVersion !== r.version) parts.push(`(${r.installedVersion})`)
  return parts.length ? parts.join(' ') : null
})
</script>

<template>
  <div class="flex-1 min-w-0 space-y-4">
    <!-- No selection -->
    <div
      v-if="!run && !loading"
      class="flex items-center justify-center py-16 bg-white dark:bg-gray-800 rounded-lg shadow"
      role="status"
    >
      <p class="text-sm text-gray-500 dark:text-gray-400">Select a stream and run to view details</p>
    </div>

    <!-- Loading overlay for the workspace -->
    <div
      v-if="loading && !run"
      class="flex items-center justify-center py-16 bg-white dark:bg-gray-800 rounded-lg shadow"
      role="status"
      aria-label="Loading run details"
    >
      <div class="animate-spin rounded-full h-6 w-6 border-b-2 border-primary-600"></div>
      <span class="ml-2 text-sm text-gray-500 dark:text-gray-400">Loading…</span>
    </div>

    <template v-if="run">
      <!-- Run result header -->
      <div
        :class="[
          'rounded-lg border p-4 shadow-sm',
          resultConfig.bg,
          resultConfig.border
        ]"
        data-testid="run-result-header"
      >
        <div class="flex items-start gap-3 flex-wrap">
          <component
            :is="resultConfig.icon"
            class="h-6 w-6 shrink-0 mt-0.5"
            :class="resultConfig.iconColor"
            :aria-hidden="true"
          />
          <div class="flex-1 min-w-0">
            <div class="flex items-center gap-2 flex-wrap">
              <h3 :class="['text-lg font-semibold', resultConfig.text]">
                {{ resultConfig.label }}
              </h3>
              <span class="text-sm text-gray-600 dark:text-gray-400">
                {{ run.run.displayName || `Build #${run.jenkins.buildNumber}` }}
              </span>
            </div>
            <div class="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-gray-600 dark:text-gray-400">
              <span v-if="formattedTimestamp" class="inline-flex items-center gap-1">
                <Clock class="h-3.5 w-3.5" />
                {{ formattedTimestamp }}
              </span>
              <span v-if="formattedDuration" class="inline-flex items-center gap-1">
                Duration: {{ formattedDuration }}
              </span>
              <span v-if="environment" class="inline-flex items-center gap-1">
                <Server class="h-3.5 w-3.5" />
                {{ environment }}
              </span>
              <span v-if="run.environment?.architecture" class="inline-flex items-center gap-1">
                <Cpu class="h-3.5 w-3.5" />
                {{ run.environment.architecture }}
              </span>
            </div>
            <div v-if="releaseInfo" class="mt-1 text-sm text-gray-600 dark:text-gray-400">
              {{ releaseInfo }}
            </div>
          </div>
          <a
            v-if="run.jenkins?.buildUrl"
            :href="run.jenkins.buildUrl"
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-800 hover:bg-gray-50 dark:hover:bg-gray-700 shrink-0"
          >
            Jenkins
            <ExternalLink class="h-3 w-3" />
          </a>
        </div>
      </div>

      <!-- Test counts -->
      <div
        class="bg-white dark:bg-gray-800 rounded-lg shadow p-4"
        data-testid="test-counts"
      >
        <h4 class="text-sm font-medium text-gray-900 dark:text-white mb-3">Test Results</h4>
        <div v-if="testCounts?.state === 'unavailable'" class="flex items-center gap-2 text-sm text-gray-500 dark:text-gray-400">
          <Info class="h-4 w-4 shrink-0" />
          <span>Test results are not available for this run</span>
        </div>
        <div v-else-if="testCounts" class="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div>
            <div class="text-2xl font-bold tabular-nums" :class="testCounts.passed != null ? 'text-green-600 dark:text-green-400' : 'text-gray-400 dark:text-gray-500'">
              {{ formatCount(testCounts.passed) }}
            </div>
            <div class="text-xs text-gray-500 dark:text-gray-400">Passed</div>
          </div>
          <div>
            <div class="text-2xl font-bold tabular-nums" :class="testCounts.failed != null && testCounts.failed > 0 ? 'text-red-600 dark:text-red-400' : testCounts.failed != null ? 'text-gray-900 dark:text-white' : 'text-gray-400 dark:text-gray-500'">
              {{ formatCount(testCounts.failed) }}
            </div>
            <div class="text-xs text-gray-500 dark:text-gray-400">Failed</div>
          </div>
          <div>
            <div class="text-2xl font-bold tabular-nums" :class="testCounts.skipped != null ? 'text-gray-900 dark:text-white' : 'text-gray-400 dark:text-gray-500'">
              {{ formatCount(testCounts.skipped) }}
            </div>
            <div class="text-xs text-gray-500 dark:text-gray-400">Skipped</div>
          </div>
          <div v-if="testCounts.suiteCount != null">
            <div class="text-2xl font-bold tabular-nums text-gray-900 dark:text-white">
              {{ formatCount(testCounts.suiteCount) }}
            </div>
            <div class="text-xs text-gray-500 dark:text-gray-400">Suites</div>
          </div>
        </div>
        <p
          v-if="testCounts && testCounts.state !== 'unavailable' && testCounts.state !== 'complete'"
          class="mt-2 text-xs text-amber-600 dark:text-amber-400 flex items-center gap-1"
        >
          <AlertTriangle class="h-3 w-3" />
          Test collection: {{ testCounts.state }}
        </p>
      </div>

      <!-- Failed cases -->
      <div
        v-if="failedCases.length"
        class="bg-white dark:bg-gray-800 rounded-lg shadow overflow-hidden"
        data-testid="failed-cases"
      >
        <div class="p-4 border-b border-gray-200 dark:border-gray-700">
          <h4 class="text-sm font-medium text-gray-900 dark:text-white">
            Failed Tests
            <span class="ml-1 text-gray-500 dark:text-gray-400">({{ failedCases.length }})</span>
          </h4>
        </div>
        <ul class="divide-y divide-gray-100 dark:divide-gray-700/50">
          <li
            v-for="tc in failedCases"
            :key="`${tc.suite}::${tc.name}`"
            class="px-4 py-3"
          >
            <div class="text-sm font-medium text-gray-900 dark:text-white">{{ tc.name }}</div>
            <div class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">{{ tc.suite }}</div>
            <div class="mt-1 flex flex-wrap gap-1.5">
              <span
                v-if="tc.area"
                class="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-300"
              >{{ tc.area }}</span>
              <span
                v-if="tc.component"
                class="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300"
              >{{ tc.component }}</span>
              <span
                v-if="tc.ownership?.teamName"
                class="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-300"
              >{{ tc.ownership.teamName }}</span>
            </div>
          </li>
        </ul>
        <div
          v-if="run.tests?.failedCasesTruncated"
          class="px-4 py-2 bg-gray-50 dark:bg-gray-700/50 text-xs text-gray-500 dark:text-gray-400 flex items-center gap-1"
        >
          <Info class="h-3 w-3" />
          Additional failed tests not shown
        </div>
      </div>

      <!-- Agent analysis -->
      <div
        v-if="agentAnalysis"
        class="bg-white dark:bg-gray-800 rounded-lg shadow overflow-hidden"
        data-testid="agent-analysis"
      >
        <div class="p-4 border-b border-gray-200 dark:border-gray-700">
          <div class="flex items-center justify-between">
            <h4 class="text-sm font-medium text-gray-900 dark:text-white flex items-center gap-1.5">
              <FileText class="h-4 w-4 text-gray-400" />
              Agent Analysis
            </h4>
            <span class="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-medium bg-amber-100 text-amber-700 dark:bg-amber-900/20 dark:text-amber-400">
              {{ agentAnalysis.reviewStatus || 'unverified' }}
            </span>
          </div>
        </div>
        <div class="p-4">
          <p class="text-sm text-gray-700 dark:text-gray-300">{{ agentAnalysis.summary }}</p>
          <div v-if="agentAnalysis.findings?.length" class="mt-3 space-y-2">
            <div
              v-for="finding in agentAnalysis.findings"
              :key="finding.id"
              class="pl-3 border-l-2 border-gray-200 dark:border-gray-600"
            >
              <div class="text-sm font-medium text-gray-800 dark:text-gray-200">
                {{ finding.category || finding.id }}
              </div>
              <div v-if="finding.explanation" class="text-xs text-gray-600 dark:text-gray-400 mt-0.5">
                {{ finding.explanation }}
              </div>
              <div v-if="finding.suggestedTeam" class="text-xs text-gray-500 dark:text-gray-500 mt-0.5">
                Suggested team: {{ finding.suggestedTeam }}
              </div>
            </div>
          </div>
          <div v-if="agentAnalysis.url" class="mt-3">
            <a
              :href="agentAnalysis.url"
              target="_blank"
              rel="noopener noreferrer"
              class="inline-flex items-center gap-1 text-xs text-primary-600 dark:text-primary-400 hover:underline"
            >
              View full analysis
              <ExternalLink class="h-3 w-3" />
            </a>
          </div>
        </div>
      </div>
      <div
        v-else-if="run.run.result !== 'SUCCESS'"
        class="bg-white dark:bg-gray-800 rounded-lg shadow p-4"
      >
        <div class="flex items-center gap-2 text-sm text-gray-500 dark:text-gray-400">
          <Info class="h-4 w-4 shrink-0" />
          <span>No agent analysis available for this run</span>
        </div>
      </div>
    </template>
  </div>
</template>
