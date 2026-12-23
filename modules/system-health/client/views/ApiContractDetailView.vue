<script setup>
import { computed, inject, ref, watch } from 'vue'
import {
  ArrowLeftIcon,
  ExternalLinkIcon,
  CheckCircle2Icon,
  XCircleIcon,
  AlertTriangleIcon
} from 'lucide-vue-next'
import {
  useApiContracts,
  formatRelativeTime,
  formatDate,
  statusLabel,
  statusBadgeClass,
  kindLabel,
  kindChipClass,
  shortSha
} from '../composables/useApiContracts.js'

const nav = inject('moduleNav', null)
const { loadRepoDetail } = useApiContracts()

const detail = ref(null)
const loading = ref(false)
const error = ref(null)

const repoKey = computed(() => nav?.params?.value?.repo || null)

watch(repoKey, async (key, _previous, onCleanup) => {
  let active = true
  onCleanup(() => { active = false })
  detail.value = null
  loading.value = Boolean(key)
  error.value = null
  if (!key) return
  try {
    const data = await loadRepoDetail(key)
    if (active) detail.value = data
  } catch (err) {
    if (active) error.value = err.message || 'Failed to load API-contract results'
  } finally {
    if (active) loading.value = false
  }
}, { immediate: true })

const workflows = computed(() => detail.value?.workflows || [])

const checks = computed(() => workflows.value.flatMap((workflow) => workflow.checks || []))
const contractChecks = computed(() => checks.value.filter((check) => check.kind !== 'other'))
const passedChecks = computed(() => contractChecks.value.filter((check) => checkOutcome(check) === 'pass').length)
const failedChecks = computed(() => contractChecks.value.filter((check) => checkOutcome(check) === 'fail').length)

function checkOutcome(check) {
  if (!check) return 'no-runs'
  if (check.status !== 'completed') return 'pending'
  if (['neutral', 'skipped', 'cancelled', 'stale'].includes(check.conclusion)) return 'neutral'
  if (['action_required'].includes(check.conclusion)) return 'pending'
  if (check.conclusion !== 'success') return 'fail'
  if (check.report) return check.report.outcome
  return 'pass'
}

function outcomeIcon(outcome) {
  if (outcome === 'pass') return CheckCircle2Icon
  if (outcome === 'fail') return XCircleIcon
  if (outcome === 'pending') return AlertTriangleIcon
  return AlertTriangleIcon
}

function outcomeColor(outcome) {
  if (outcome === 'pass') return 'text-green-600 dark:text-green-400'
  if (outcome === 'fail') return 'text-red-600 dark:text-red-400'
  if (outcome === 'pending') return 'text-amber-600 dark:text-amber-400'
  return 'text-gray-400 dark:text-gray-500'
}

function runDotClass(outcome) {
  if (outcome === 'pass') return 'bg-green-500'
  if (outcome === 'fail') return 'bg-red-500'
  if (outcome === 'pending') return 'bg-amber-400'
  if (outcome === 'neutral') return 'bg-gray-400'
  return 'bg-gray-300 dark:bg-gray-600'
}

function duration(check) {
  if (!check.startedAt || !check.completedAt) return null
  const ms = new Date(check.completedAt) - new Date(check.startedAt)
  if (ms < 0) return null
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return seconds + 's'
  return Math.floor(seconds / 60) + 'm ' + (seconds % 60) + 's'
}

const expandedReports = ref(new Set())

function reportKey(workflow, report) {
  const artifactKey = report.artifactId ?? [report.artifact, report.contractId, report.scenarioId].join(':')
  return `${workflow.id}:${artifactKey}`
}

function toggleReport(workflow, report) {
  const key = reportKey(workflow, report)
  if (expandedReports.value.has(key)) {
    expandedReports.value.delete(key)
  } else {
    expandedReports.value.add(key)
  }
}

function goBack() {
  nav?.navigateTo?.('api-contracts')
}
</script>

<template>
  <div class="max-w-5xl">
    <button
      type="button"
      class="inline-flex items-center gap-1 text-sm text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300 mb-4 transition-colors"
      @click="goBack"
    >
      <ArrowLeftIcon :size="14" />
      Back to API contracts
    </button>

    <div v-if="loading" class="space-y-4">
      <div class="animate-pulse">
        <div class="h-7 w-64 bg-gray-200 dark:bg-gray-700 rounded mb-2" />
        <div class="h-4 w-40 bg-gray-200 dark:bg-gray-700 rounded" />
      </div>
      <div class="grid grid-cols-3 gap-4">
        <div v-for="i in 3" :key="i" class="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-4 animate-pulse">
          <div class="h-5 w-16 bg-gray-200 dark:bg-gray-700 rounded mb-1" />
          <div class="h-3 w-12 bg-gray-200 dark:bg-gray-700 rounded" />
        </div>
      </div>
    </div>

    <div v-else-if="error" class="bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 rounded-lg p-4 text-red-700 dark:text-red-400 text-sm">
      {{ error }}
    </div>

    <div v-else-if="detail" class="space-y-6">
      <div>
        <div class="flex items-center gap-3 flex-wrap">
          <h2 class="text-xl font-bold text-gray-900 dark:text-gray-100">{{ detail.repo }}</h2>
          <span class="inline-block px-2.5 py-0.5 rounded border text-xs font-semibold" :class="statusBadgeClass(detail.status)">
            {{ statusLabel(detail.status) }}
          </span>
          <a
            :href="detail.url"
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex items-center gap-1 text-xs text-gray-400 dark:text-gray-500 hover:text-primary-600 dark:hover:text-primary-400"
          >
            GitHub <ExternalLinkIcon :size="12" />
          </a>
        </div>
        <p class="text-sm text-gray-500 dark:text-gray-400 mt-1">
          Last result: {{ formatDate(detail.latestResultAt) }}
          <span v-if="detail.stale" class="ml-2 text-amber-600 dark:text-amber-400">
            Showing cached data — the latest fetch failed.
          </span>
        </p>
        <p v-if="detail.error" class="text-xs text-red-600 dark:text-red-400 mt-1">{{ detail.error }}</p>
      </div>

      <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div class="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-4">
          <p class="text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">Workflows</p>
          <p class="text-xl font-semibold text-gray-900 dark:text-gray-100 mt-1">{{ detail.workflowCount }}</p>
        </div>
        <div class="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-4">
          <p class="text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">Checks passed</p>
          <p class="text-xl font-semibold mt-1" :class="failedChecks > 0 ? 'text-red-600 dark:text-red-400' : 'text-gray-900 dark:text-gray-100'">
            {{ passedChecks }}/{{ contractChecks.length }}
          </p>
        </div>
        <div class="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-4">
          <p class="text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">Breaking findings</p>
          <p class="text-xl font-semibold mt-1" :class="detail.breakingFindings > 0 ? 'text-red-600 dark:text-red-400' : 'text-gray-900 dark:text-gray-100'">
            {{ detail.breakingFindings }}
          </p>
        </div>
        <div class="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-4">
          <p class="text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">Validation notes</p>
          <p class="text-xl font-semibold text-gray-900 dark:text-gray-100 mt-1">{{ detail.validationFindings }}</p>
        </div>
      </div>

      <div
        v-for="workflow in workflows"
        :key="workflow.id"
        class="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700"
      >
        <div class="px-4 py-3 border-b border-gray-200 dark:border-gray-700 flex flex-wrap items-center gap-3">
          <div class="min-w-0">
            <div class="flex items-center gap-2 flex-wrap">
              <h3 class="text-sm font-semibold text-gray-900 dark:text-gray-100">{{ workflow.name }}</h3>
              <span class="inline-block px-2 py-0.5 rounded border text-xs font-medium" :class="statusBadgeClass(workflow.status)">
                {{ statusLabel(workflow.status) }}
              </span>
              <span v-if="workflow.state !== 'active'" class="text-xs text-red-600 dark:text-red-400">workflow {{ workflow.state }}</span>
              <span v-if="workflow.stale" class="text-xs text-amber-600 dark:text-amber-400">cached</span>
            </div>
            <div class="flex items-center gap-2 text-xs text-gray-400 dark:text-gray-500 mt-0.5">
              <span class="font-mono">{{ workflow.path }}</span>
              <a
                v-if="workflow.url"
                :href="workflow.url"
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-0.5 hover:text-primary-600 dark:hover:text-primary-400"
              >workflow <ExternalLinkIcon :size="10" /></a>
            </div>
          </div>
          <div class="ml-auto text-right">
            <a
              v-if="workflow.latestResult?.url"
              :href="workflow.latestResult.url"
              target="_blank"
              rel="noopener noreferrer"
              class="text-xs text-primary-600 dark:text-primary-400 hover:underline"
            >
              run #{{ workflow.latestResult.number }} · {{ formatRelativeTime(workflow.latestResult.createdAt) }}
            </a>
            <p v-else class="text-xs text-gray-400 dark:text-gray-500">No completed runs</p>
          </div>
        </div>

        <div v-if="workflow.checks.length" class="overflow-x-auto border-b border-gray-100 dark:border-gray-800">
          <table class="w-full text-sm">
            <thead>
              <tr class="border-b border-gray-100 dark:border-gray-800">
                <th class="px-4 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400">Check</th>
                <th class="px-3 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400">Type</th>
                <th class="px-3 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400">Result</th>
                <th class="px-3 py-2 text-right text-xs font-medium text-gray-500 dark:text-gray-400">Duration</th>
                <th class="px-3 py-2 text-right text-xs font-medium text-gray-500 dark:text-gray-400">Logs</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="check in workflow.checks" :key="check.id + check.name" class="border-b border-gray-50 dark:border-gray-800/60 last:border-0">
                <td class="px-4 py-2 text-gray-800 dark:text-gray-200">{{ check.name }}</td>
                <td class="px-3 py-2">
                  <span class="inline-block px-1.5 py-0.5 rounded border text-[11px] font-medium" :class="kindChipClass(check.kind)">
                    {{ kindLabel(check.kind) }}
                  </span>
                </td>
                <td class="px-3 py-2">
                  <span class="inline-flex items-center gap-1 text-xs font-medium" :class="outcomeColor(checkOutcome(check))">
                    <component :is="outcomeIcon(checkOutcome(check))" :size="12" />
                    {{ statusLabel(checkOutcome(check)) }}
                  </span>
                </td>
                <td class="px-3 py-2 text-right text-xs text-gray-400 dark:text-gray-500">{{ duration(check) || '—' }}</td>
                <td class="px-3 py-2 text-right">
                  <a
                    v-if="check.url"
                    :href="check.url"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="text-xs text-primary-600 dark:text-primary-400 hover:underline"
                  >Open</a>
                  <span v-else class="text-xs text-gray-300 dark:text-gray-600">—</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div v-if="workflow.reports.length" class="px-4 py-3 space-y-2 border-b border-gray-100 dark:border-gray-800">
          <h4 class="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">Contract reports</h4>
          <div v-for="report in workflow.reports" :key="reportKey(workflow, report)" class="rounded-md border border-gray-200 dark:border-gray-700">
            <button
              type="button"
              class="w-full flex flex-wrap items-center gap-2 px-3 py-2 text-left hover:bg-gray-50 dark:hover:bg-gray-700/40"
              @click="toggleReport(workflow, report)"
            >
              <span class="inline-block px-1.5 py-0.5 rounded border text-[11px] font-medium" :class="kindChipClass(report.kind)">
                {{ kindLabel(report.kind) }}
              </span>
              <span class="text-sm font-medium text-gray-900 dark:text-gray-100">{{ report.contractId || report.artifact }}</span>
              <span class="inline-block px-2 py-0.5 rounded border text-[11px] font-medium" :class="statusBadgeClass(report.outcome)">
                {{ report.status }}
              </span>
              <span class="text-xs text-gray-500 dark:text-gray-400">
                {{ report.findingsCount }} breaking · {{ report.validationFindings }} validation
              </span>
              <span v-if="report.warningCount > 0" class="text-xs text-amber-600 dark:text-amber-400">
                {{ report.warningCount }} warnings
              </span>
              <span class="ml-auto text-xs text-gray-400 dark:text-gray-500">{{ expandedReports.has(reportKey(workflow, report)) ? 'Hide' : 'Details' }}</span>
            </button>

            <div v-if="expandedReports.has(reportKey(workflow, report))" class="px-3 pb-3 space-y-2">
              <div class="flex flex-wrap gap-3 text-xs text-gray-500 dark:text-gray-400">
                <span v-if="report.mode">Mode: {{ report.mode }}</span>
                <span v-if="report.matchPath">Path filter: {{ report.matchPath }}</span>
                <span v-if="report.manifestSet">Manifest set: {{ report.manifestSet }}</span>
                <span v-if="report.scenarioId">Scenario: {{ report.scenarioId }}</span>
                <span v-if="report.crdGlob">CRD glob: {{ report.crdGlob }}</span>
                <span v-if="report.artifactId">Artifact: {{ report.artifact }}</span>
              </div>

              <ul v-if="report.findings.length" class="space-y-1.5">
                <li v-for="(finding, index) in report.findings" :key="finding.id + index" class="rounded-md bg-red-50 dark:bg-red-500/5 border border-red-100 dark:border-red-500/20 px-3 py-2">
                  <div class="flex items-start gap-2">
                    <span class="mt-0.5 text-[10px] font-semibold uppercase text-red-700 dark:text-red-400 shrink-0">
                      {{ finding.severity || ('level ' + (finding.level ?? '—')) }}
                    </span>
                    <div class="min-w-0">
                      <p class="text-xs text-red-900 dark:text-red-200">{{ finding.text }}</p>
                      <p v-if="finding.comment" class="text-[11px] text-red-700/80 dark:text-red-300/80 mt-1">{{ finding.comment }}</p>
                      <p class="text-[11px] text-red-500/80 dark:text-red-400/70 mt-1 font-mono">
                        {{ finding.id }}
                        <span v-if="finding.path"> · {{ finding.path }}</span>
                        <span v-else-if="finding.section"> · {{ finding.section }}</span>
                        <span v-if="finding.baseline"> · baseline {{ shortSha(finding.baseline) }}</span>
                      </p>
                    </div>
                  </div>
                </li>
              </ul>
              <p v-if="report.findingsTruncated" class="text-xs text-gray-500 dark:text-gray-400">
                Showing the first {{ report.findings.length }} findings.
              </p>
              <p v-if="!report.findings.length" class="text-xs text-gray-500 dark:text-gray-400">
                No breaking findings recorded.
              </p>

              <div v-if="report.errors.length" class="rounded-md bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 px-3 py-2">
                <p class="text-[11px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">Report errors</p>
                <ul class="mt-1 space-y-1">
                  <li v-for="(item, index) in report.errors" :key="index" class="text-xs text-amber-800 dark:text-amber-200">{{ item }}</li>
                </ul>
              </div>

              <div v-if="report.baselines.length" class="text-[11px] text-gray-500 dark:text-gray-400">
                Baselines:
                <span v-for="(baseline, index) in report.baselines" :key="baseline.sha || index" class="font-mono">
                  {{ shortSha(baseline.sha || baseline.ref) }}
                  <span :class="baseline.compatible === false ? 'text-red-600 dark:text-red-400' : ''">
                    ({{ baseline.status || 'unknown' }})
                  </span><span v-if="index < report.baselines.length - 1">, </span>
                </span>
              </div>
            </div>
          </div>
        </div>

        <div v-if="workflow.history.length" class="px-4 py-3 flex flex-wrap items-center gap-2">
          <span class="text-xs text-gray-500 dark:text-gray-400 mr-1">Recent runs</span>
          <a
            v-for="run in workflow.history"
            :key="run.id"
            :href="run.url"
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex items-center gap-1 text-[11px] text-gray-500 dark:text-gray-400 hover:text-primary-600 dark:hover:text-primary-400"
            :title="`#${run.number} · ${run.conclusion || 'running'} · ${formatDate(run.createdAt)}`"
          >
            <span class="h-2.5 w-2.5 rounded-full" :class="runDotClass(run.outcome)" />
            #{{ run.number }}
          </a>
        </div>

        <div v-if="!workflow.checks.length && !workflow.reports.length && !workflow.history.length" class="px-4 py-6 text-center text-sm text-gray-400 dark:text-gray-500">
          This workflow has not run yet.
        </div>
      </div>
    </div>
  </div>
</template>
