<script setup>
import { computed } from 'vue'
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Code,
  ExternalLink,
  FileWarning,
  Info,
  XCircle
} from 'lucide-vue-next'

const props = defineProps({
  run: { type: Object, default: null }
})

const resultConfig = {
  SUCCESS: { label: 'Success', class: 'bg-green-100 text-green-800 dark:bg-green-900/20 dark:text-green-400', icon: CheckCircle2, iconClass: 'text-green-500' },
  UNSTABLE: { label: 'Unstable', class: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/20 dark:text-yellow-400', icon: AlertTriangle, iconClass: 'text-yellow-500' },
  FAILURE: { label: 'Failure', class: 'bg-red-100 text-red-800 dark:bg-red-900/20 dark:text-red-400', icon: XCircle, iconClass: 'text-red-500' },
  ABORTED: { label: 'Aborted', class: 'bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-300', icon: XCircle, iconClass: 'text-gray-500' }
}

const resultInfo = computed(() => {
  if (!props.run) return resultConfig.SUCCESS
  return resultConfig[props.run.run.result] || resultConfig.FAILURE
})

const testsAvailable = computed(() =>
  props.run?.tests?.collectionState === 'complete'
)

const testCounts = computed(() => props.run?.tests?.counts)

const failedCases = computed(() => props.run?.tests?.failedCases || [])

const hasAnalysis = computed(() => !!props.run?.agentAnalysis)

const analysisUnverified = computed(() =>
  props.run?.agentAnalysis?.reviewStatus === 'unverified'
)

const areaGroups = computed(() => {
  const cases = failedCases.value
  if (!cases.length) return []
  const map = new Map()
  for (const c of cases) {
    const area = c.area || 'Unassigned'
    if (!map.has(area)) map.set(area, [])
    map.get(area).push(c)
  }
  return Array.from(map, ([area, items]) => ({ area, cases: items }))
})

function formatDuration(ms) {
  if (!ms && ms !== 0) return 'N/A'
  const totalSeconds = Math.round(ms / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60)
    const remainingMinutes = minutes % 60
    return `${hours}h ${remainingMinutes}m`
  }
  return `${minutes}m ${seconds}s`
}

function formatTimestamp(iso) {
  if (!iso) return 'N/A'
  return new Date(iso).toLocaleString()
}
</script>

<template>
  <div v-if="!run" class="text-center py-12 text-gray-500 dark:text-gray-400">
    <Info class="mx-auto h-8 w-8 mb-2" />
    <p class="text-sm">Select a run to view details</p>
  </div>

  <div v-else class="space-y-4">
    <!-- Run summary header -->
    <div class="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-4">
      <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div class="flex items-center gap-3 min-w-0">
          <component :is="resultInfo.icon" class="h-5 w-5 flex-shrink-0" :class="resultInfo.iconClass" />
          <span
            :class="['inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium', resultInfo.class]"
            data-testid="run-result-badge"
          >
            {{ resultInfo.label }}
          </span>
          <span class="text-sm text-gray-900 dark:text-gray-100 truncate" data-testid="run-display-name">
            {{ run.run.displayName || run.runKey }}
          </span>
        </div>
        <a
          :href="run.jenkins.buildUrl"
          target="_blank"
          rel="noopener noreferrer"
          class="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-md border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-800 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors flex-shrink-0"
          data-testid="jenkins-link"
        >
          <ExternalLink class="h-3.5 w-3.5" />
          Jenkins
        </a>
      </div>

      <!-- Run metadata grid -->
      <dl class="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
        <div>
          <dt class="text-gray-500 dark:text-gray-400">Completed</dt>
          <dd class="mt-0.5 text-gray-900 dark:text-gray-100">{{ formatTimestamp(run.run.completedAt) }}</dd>
        </div>
        <div>
          <dt class="text-gray-500 dark:text-gray-400 flex items-center gap-1">
            <Clock class="h-3.5 w-3.5" />
            Duration
          </dt>
          <dd class="mt-0.5 text-gray-900 dark:text-gray-100">{{ formatDuration(run.run.durationMs) }}</dd>
        </div>
        <div>
          <dt class="text-gray-500 dark:text-gray-400">Environment</dt>
          <dd class="mt-0.5 text-gray-900 dark:text-gray-100">{{ run.environment.name || 'Unknown' }}</dd>
        </div>
        <div>
          <dt class="text-gray-500 dark:text-gray-400">Version</dt>
          <dd class="mt-0.5 text-gray-900 dark:text-gray-100">{{ run.release.installedVersion || run.release.version || 'N/A' }}</dd>
        </div>
      </dl>
    </div>

    <!-- Test counts -->
    <div class="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-4">
      <h4 class="text-sm font-medium text-gray-900 dark:text-gray-100 mb-3 flex items-center gap-2">
        <Code class="h-4 w-4" />
        Test Results
      </h4>

      <!-- Tests unavailable -->
      <div
        v-if="!testsAvailable"
        class="bg-gray-50 dark:bg-gray-700/50 rounded-md p-4 text-center"
        data-testid="tests-unavailable"
      >
        <FileWarning class="mx-auto h-6 w-6 text-gray-400 mb-2" />
        <p class="text-sm text-gray-600 dark:text-gray-400">Test results unavailable for this run</p>
        <p class="text-xs text-gray-500 dark:text-gray-500 mt-1">Test data was not collected or could not be retrieved</p>
      </div>

      <!-- Test counts available -->
      <template v-else>
        <div class="grid grid-cols-3 gap-3 text-center">
          <div class="bg-green-50 dark:bg-green-900/10 rounded-md p-3">
            <div class="text-lg font-semibold text-green-700 dark:text-green-400">{{ testCounts?.passed ?? '—' }}</div>
            <div class="text-xs text-green-600 dark:text-green-500">Passed</div>
          </div>
          <div class="bg-red-50 dark:bg-red-900/10 rounded-md p-3">
            <div class="text-lg font-semibold text-red-700 dark:text-red-400">{{ testCounts?.failed ?? '—' }}</div>
            <div class="text-xs text-red-600 dark:text-red-500">Failed</div>
          </div>
          <div class="bg-gray-50 dark:bg-gray-700/50 rounded-md p-3">
            <div class="text-lg font-semibold text-gray-700 dark:text-gray-300">{{ testCounts?.skipped ?? '—' }}</div>
            <div class="text-xs text-gray-500 dark:text-gray-500">Skipped</div>
          </div>
        </div>
      </template>
    </div>

    <!-- Failed cases drill-down -->
    <div
      v-if="testsAvailable && failedCases.length > 0"
      class="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-4"
      data-testid="failed-cases-section"
    >
      <h4 class="text-sm font-medium text-red-700 dark:text-red-400 mb-3 flex items-center gap-2">
        <AlertTriangle class="h-4 w-4" />
        Failed Cases ({{ failedCases.length }})
        <span v-if="run.tests.failedCasesTruncated" class="text-xs text-gray-500 dark:text-gray-400 font-normal">(truncated)</span>
      </h4>

      <div class="space-y-3">
        <div v-for="group in areaGroups" :key="group.area">
          <h5 class="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-1.5">
            {{ group.area }}
          </h5>
          <div class="space-y-1.5">
            <div
              v-for="testCase in group.cases"
              :key="`${testCase.suite}::${testCase.name}`"
              class="bg-red-50 dark:bg-red-900/10 border border-red-200 dark:border-red-800/40 rounded-md p-3"
              data-testid="failed-case-item"
            >
              <div class="flex items-start justify-between gap-2">
                <div class="min-w-0">
                  <p class="text-sm font-medium text-red-800 dark:text-red-200 break-words">{{ testCase.name }}</p>
                  <p class="text-xs text-red-600 dark:text-red-400 mt-0.5">Suite: {{ testCase.suite }}</p>
                  <div v-if="testCase.ownership" class="mt-1 flex items-center gap-2">
                    <span
                      class="inline-flex items-center px-1.5 py-0.5 rounded text-xs bg-blue-50 text-blue-700 dark:bg-blue-900/20 dark:text-blue-400"
                      data-testid="ownership-badge"
                    >
                      {{ testCase.ownership.teamName || testCase.ownership.teamId }}
                    </span>
                    <span v-if="testCase.ownership.source" class="text-xs text-gray-400">
                      via {{ testCase.ownership.source }}
                    </span>
                  </div>
                </div>
                <div v-if="testCase.component" class="flex-shrink-0">
                  <span class="text-xs text-gray-500 dark:text-gray-400">{{ testCase.component }}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- No failures (tests available but 0 failed) -->
    <div
      v-else-if="testsAvailable && failedCases.length === 0 && (testCounts?.failed === 0 || testCounts?.failed === null)"
      class="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-4"
    >
      <div class="text-center py-3">
        <CheckCircle2 class="mx-auto h-6 w-6 text-green-500 mb-2" />
        <p class="text-sm text-green-700 dark:text-green-400">No test failures</p>
      </div>
    </div>

    <!-- Agent analysis -->
    <div class="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-4">
      <h4 class="text-sm font-medium text-gray-900 dark:text-gray-100 mb-3 flex items-center gap-2">
        Agent Analysis
        <span
          v-if="hasAnalysis && analysisUnverified"
          class="inline-flex items-center px-1.5 py-0.5 rounded text-xs font-medium bg-yellow-100 text-yellow-800 dark:bg-yellow-900/20 dark:text-yellow-400"
          data-testid="unverified-badge"
        >
          Unverified
        </span>
      </h4>

      <!-- No analysis -->
      <div
        v-if="!hasAnalysis"
        class="bg-gray-50 dark:bg-gray-700/50 rounded-md p-4 text-center"
        data-testid="analysis-unavailable"
      >
        <Info class="mx-auto h-6 w-6 text-gray-400 mb-2" />
        <p class="text-sm text-gray-600 dark:text-gray-400">No agent analysis available for this run</p>
      </div>

      <!-- Analysis available -->
      <template v-else>
        <p class="text-sm text-gray-700 dark:text-gray-300 mb-3" data-testid="analysis-summary">
          {{ run.agentAnalysis.summary }}
        </p>

        <div v-if="run.agentAnalysis.findings?.length" class="space-y-2">
          <details
            v-for="finding in run.agentAnalysis.findings"
            :key="finding.id"
            class="border border-gray-200 dark:border-gray-600 rounded-md"
          >
            <summary
              class="px-3 py-2 text-sm font-medium text-gray-900 dark:text-gray-100 cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-700/50 rounded-md select-none"
              data-testid="finding-summary"
            >
              <span class="ml-1">{{ finding.id }}</span>
              <span v-if="finding.category" class="ml-2 text-xs text-gray-500 dark:text-gray-400">({{ finding.category }})</span>
              <span v-if="finding.suggestedTeam" class="ml-2 text-xs text-blue-600 dark:text-blue-400">→ {{ finding.suggestedTeam }}</span>
            </summary>
            <div class="px-3 py-2 border-t border-gray-200 dark:border-gray-600 text-sm">
              <p v-if="finding.explanation" class="text-gray-700 dark:text-gray-300 mb-2">{{ finding.explanation }}</p>
              <div v-if="finding.failedCases?.length" class="mt-2">
                <p class="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">Related failed cases:</p>
                <ul class="text-xs text-gray-600 dark:text-gray-400 space-y-0.5">
                  <li v-for="fc in finding.failedCases" :key="`${fc.suite}::${fc.name}`">
                    {{ fc.suite }} › {{ fc.name }}
                  </li>
                </ul>
              </div>
              <div v-if="finding.jiraIssue" class="mt-2 text-xs text-gray-500 dark:text-gray-400">
                Jira: {{ finding.jiraIssue }}
              </div>
            </div>
          </details>
        </div>

        <a
          v-if="run.agentAnalysis.url"
          :href="run.agentAnalysis.url"
          target="_blank"
          rel="noopener noreferrer"
          class="mt-3 inline-flex items-center gap-1 text-sm text-primary-600 dark:text-primary-400 hover:underline"
        >
          <ExternalLink class="h-3.5 w-3.5" />
          Full analysis report
        </a>
      </template>
    </div>
  </div>
</template>
