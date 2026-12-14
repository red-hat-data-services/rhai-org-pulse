<script setup>
import { computed, onMounted } from 'vue'
import {
  usePromotionGates,
  isPrProblem,
  isBlockingPr,
  prProblemReason,
  repoUrl,
  prNumberFromUrl,
  lower,
  statusLabel,
  statusBadgeClass
} from '../composables/usePromotionGates'
import { useJobDetail, MAX_COMPONENT_LINES } from '../composables/useJobDetail'

const props = defineProps({
  /** Leader PR number of a historical attempt; `null` renders the latest job. */
  prnumber: { type: Number, default: null },
  /**
   * Latest-mode data owned by the parent, so the latest job is fetched once.
   * When omitted the component fetches `prnumber` itself and renders its own
   * friendly states (used by the attempt view from the trends tab).
   */
  job: { type: Object, default: null }
})

const internal = usePromotionGates({ pr: props.prnumber })
// The props are documented as "null renders the latest job"; honour that
// even when neither prop is passed.
if (!props.job) {
  onMounted(internal.loadLatest)
}

const resolvedJob = computed(() => props.job || internal.job.value)
const loading = computed(() => !props.job && internal.loading.value)
const error = computed(() => (props.job ? null : internal.error.value))
const notFound = computed(() => !props.job && internal.notFound.value)
const notConfigured = computed(() => !props.job && internal.notConfigured.value)

const detail = useJobDetail(resolvedJob)
const {
  issues,
  summary,
  verdictKey,
  earlyGateFailed,
  earlyBuild,
  stages,
  firstProblemIndex,
  gateHint,
  earlyGateDetail,
  problemPullRequests,
  blockingPullRequests,
  passingPullRequests,
  problemSummary,
  failureEntries,
  testFailures
} = detail

const TEST_STATUS_BADGES = {
  NotReady: { label: 'Not ready', class: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300' },
  Unknown: { label: 'Unknown', class: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300' }
}

function testStatusBadge(status) {
  return TEST_STATUS_BADGES[status] || null
}

// --- Formatting ---

function formatDateTime(value) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
}

function formatDate(value) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

function stateBadgeClass(state) {
  const s = lower(state)
  if (s === 'merged') return 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300'
  if (s === 'open') return 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300'
  return 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-300'
}

// --- Hero ---

const VERDICTS = {
  blocked: {
    label: 'Promotion blocked',
    card: 'border-red-200 bg-red-50/60 dark:border-red-900/70 dark:bg-red-950/20',
    dot: 'bg-red-500'
  },
  progress: {
    label: 'Promotion in progress',
    card: 'border-amber-200 bg-amber-50/60 dark:border-amber-900/70 dark:bg-amber-950/20',
    dot: 'bg-amber-500'
  },
  complete: {
    label: 'Promotion complete',
    card: 'border-green-200 bg-green-50/60 dark:border-green-900/70 dark:bg-green-950/20',
    dot: 'bg-green-500'
  },
  empty: {
    label: 'No data',
    card: 'border-gray-200 bg-gray-50 dark:border-gray-700 dark:bg-gray-800',
    dot: 'bg-gray-400'
  },
  closed: {
    label: 'Promotion closed',
    card: 'border-gray-200 bg-gray-50 dark:border-gray-700 dark:bg-gray-800',
    dot: 'bg-gray-400'
  }
}

const verdict = computed(() => VERDICTS[verdictKey.value] || VERDICTS.empty)

const chips = computed(() => [
  {
    key: 'ok',
    label: `${summary.value.ok} ok`,
    count: summary.value.ok,
    dot: 'bg-green-500',
    text: 'text-green-700 dark:text-green-300'
  },
  {
    key: 'blocked',
    label: `${summary.value.failing} blocked`,
    count: summary.value.failing,
    dot: 'bg-red-500',
    text: 'text-red-700 dark:text-red-300'
  },
  {
    key: 'pending',
    label: `${summary.value.pending} pending`,
    count: summary.value.pending,
    dot: 'bg-amber-500',
    text: 'text-amber-700 dark:text-amber-300'
  }
])

const barSegments = computed(() => {
  const total = summary.value.total
  if (!total) return []
  return [
    { key: 'ok', width: (summary.value.ok / total) * 100, class: 'bg-green-500' },
    { key: 'blocked', width: (summary.value.failing / total) * 100, class: 'bg-red-500' },
    { key: 'pending', width: (summary.value.pending / total) * 100, class: 'bg-amber-400' }
  ].filter((segment) => segment.width > 0)
})

// --- Stage strip ---

function stageDotClass(state) {
  if (state === 'failed') return 'bg-red-500'
  if (state === 'pending') return 'bg-amber-500'
  if (state === 'ok') return 'bg-green-500'
  return 'bg-gray-300 dark:bg-gray-600'
}

function stageHighlightClass(index, state) {
  if (index !== firstProblemIndex.value) return ''
  if (state === 'failed') return 'bg-red-50 ring-1 ring-inset ring-red-200 dark:bg-red-900/20 dark:ring-red-900'
  if (state === 'pending') return 'bg-amber-50 ring-1 ring-inset ring-amber-200 dark:bg-amber-900/20 dark:ring-amber-900'
  return ''
}
</script>

<template>
  <!-- Internal fetch states (attempt view); the latest tab renders under the
       parent's own loading and error gates. -->
  <p v-if="loading" class="py-12 text-center text-sm text-gray-500 dark:text-gray-400">
    Loading promotion gates…
  </p>
  <div
    v-else-if="notConfigured"
    class="rounded-lg bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 px-6 py-10 text-center"
  >
    <p class="text-sm font-medium text-gray-900 dark:text-white">
      Dashboard API not configured
    </p>
    <p class="mt-1 text-sm text-gray-500 dark:text-gray-400">
      Set the dashboard API address in this page's settings to load promotion gates data.
    </p>
  </div>
  <div
    v-else-if="notFound"
    class="rounded-lg bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 px-6 py-10 text-center"
  >
    <p class="text-sm font-medium text-gray-900 dark:text-white">
      {{ prnumber ? `Attempt #${prnumber} is not in the dashboard data` : 'No promotion gates data yet' }}
    </p>
    <p class="mt-1 text-sm text-gray-500 dark:text-gray-400">
      {{ prnumber ? 'The attempt may predate collection, or its record was never stored.' : 'The dashboard API has no collected job — the collector may not have run yet.' }}
    </p>
  </div>
  <div v-else-if="error" class="text-center py-12 text-sm text-red-600 dark:text-red-400">
    {{ error }}
  </div>

  <div v-else-if="resolvedJob" class="space-y-4">
    <!-- Hero: the answer -->
    <section class="rounded-lg border px-5 py-5 sm:px-6" :class="verdict.card">
      <div class="flex flex-wrap items-start justify-between gap-4">
        <div class="min-w-0">
          <h2 class="flex items-center gap-2.5 text-2xl font-semibold tracking-tight text-gray-900 dark:text-gray-50">
            <span class="h-2.5 w-2.5 shrink-0 rounded-full" :class="verdict.dot" />
            {{ verdict.label }}
          </h2>
          <div class="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-sm text-gray-600 dark:text-gray-300">
            <span>{{ formatDate(resolvedJob.created_at) }}</span>
            <span class="text-gray-300 dark:text-gray-600">·</span>
            <a
              v-if="resolvedJob.source_url"
              :href="resolvedJob.source_url"
              target="_blank"
              rel="noopener noreferrer"
              class="inline-flex items-center gap-1.5 rounded-full border border-primary-200 bg-primary-50 px-3 py-1 text-xs font-semibold text-primary-700 shadow-sm hover:bg-primary-100 hover:border-primary-300 dark:border-primary-400/30 dark:bg-primary-400/10 dark:text-primary-300 dark:hover:bg-primary-400/20"
            >Leader PR #{{ resolvedJob.pr_number }} <span aria-hidden="true">↗</span></a>
            <template v-else>
              <span class="font-semibold text-gray-900 dark:text-gray-100">Leader PR #{{ resolvedJob.pr_number }}</span>
            </template>
            <span
              class="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium"
              :class="stateBadgeClass(resolvedJob.state)"
            >{{ resolvedJob.state }}</span>
            <span
              v-if="resolvedJob.is_test"
              class="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-300"
            >Test run</span>
          </div>
          <p v-if="resolvedJob.source_url" class="mt-1.5 text-xs text-gray-500 dark:text-gray-400">
            For more information, check the leader PR.
          </p>
        </div>
        <template v-if="earlyGateFailed">
          <a
            v-if="earlyBuild.pipeline_url"
            :href="earlyBuild.pipeline_url"
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex items-center gap-1.5 rounded-full bg-red-100 px-3 py-1 text-xs font-medium text-red-800 hover:bg-red-200 dark:bg-red-900/40 dark:text-red-300 dark:hover:bg-red-900/60"
          >
            <span class="h-1.5 w-1.5 rounded-full bg-red-500" />
            Early gate build failed ↗
          </a>
          <span
            v-else
            class="inline-flex items-center gap-1.5 rounded-full bg-red-100 px-3 py-1 text-xs font-medium text-red-800 dark:bg-red-900/40 dark:text-red-300"
          >
            <span class="h-1.5 w-1.5 rounded-full bg-red-500" />
            Early gate build failed
          </span>
        </template>
      </div>

      <!-- Progress -->
      <div class="mt-5">
        <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-2">
          <p class="text-sm font-medium text-gray-900 dark:text-gray-100">
            {{ summary.ok }} of {{ summary.total }} components passed
          </p>
          <div class="flex items-center gap-1.5">
            <span
              v-for="chip in chips"
              :key="chip.key"
              class="inline-flex items-center gap-1.5 rounded-full bg-white px-2 py-0.5 text-xs font-medium ring-1 ring-inset ring-gray-200 dark:bg-gray-800 dark:ring-gray-700"
              :class="[chip.text, chip.count === 0 ? 'opacity-50' : '']"
            >
              <span class="h-1.5 w-1.5 rounded-full" :class="chip.dot" />
              {{ chip.label }}
            </span>
          </div>
        </div>
        <div class="mt-2 flex h-1.5 w-full overflow-hidden rounded-full bg-gray-200/80 dark:bg-gray-700">
          <div
            v-for="segment in barSegments"
            :key="segment.key"
            class="h-full"
            :class="segment.class"
            :style="{ width: `${segment.width}%` }"
          />
        </div>
        <p class="mt-2 text-xs text-gray-500 dark:text-gray-400">
          Every component is promoted together, only once all builds and gates pass — a
          single failing build blocks the whole batch.
        </p>
      </div>
    </section>

    <!-- Stage strip -->
    <section class="rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 px-4 py-3">
      <div class="flex items-stretch gap-1.5 overflow-x-auto">
        <template v-for="(stage, index) in stages" :key="stage.key">
          <div
            class="min-w-[8.5rem] flex-1 rounded-md px-3 py-2"
            :class="stageHighlightClass(index, stage.state)"
          >
            <div class="flex items-center gap-1.5">
              <span class="h-1.5 w-1.5 shrink-0 rounded-full" :class="stageDotClass(stage.state)" />
              <span class="truncate text-xs font-medium text-gray-500 dark:text-gray-400">{{ stage.label }}</span>
              <span
                v-if="gateHint(stage.gateId)"
                class="shrink-0 text-[10px] uppercase tracking-wide text-gray-400 dark:text-gray-500"
              >{{ gateHint(stage.gateId) }}</span>
            </div>
            <div class="mt-0.5 truncate text-sm font-semibold text-gray-900 dark:text-gray-100">
              <a
                v-if="stage.url"
                :href="stage.url"
                target="_blank"
                rel="noopener noreferrer"
                class="hover:underline"
              >{{ stage.value }}</a>
              <template v-else>{{ stage.value }}</template>
            </div>
          </div>
          <span
            v-if="index < stages.length - 1"
            class="self-center text-xs text-gray-300 dark:text-gray-600"
            aria-hidden="true"
          >→</span>
        </template>
      </div>

      <p
        v-if="earlyGateDetail.branch || earlyGateDetail.updated || earlyGateDetail.links.length"
        class="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-gray-100 dark:border-gray-700 pt-2 text-xs text-gray-500 dark:text-gray-400"
      >
        <span class="font-medium text-gray-600 dark:text-gray-300">Early gate</span>
        <template v-if="earlyGateDetail.branch">
          <span class="text-gray-300 dark:text-gray-600">·</span>
          <span>branch <code class="text-[11px]">{{ earlyGateDetail.branch }}</code></span>
        </template>
        <template v-if="earlyGateDetail.updated">
          <span class="text-gray-300 dark:text-gray-600">·</span>
          <span>updated {{ formatDateTime(earlyGateDetail.updated) }}</span>
        </template>
        <template v-for="link in earlyGateDetail.links" :key="link.key">
          <span class="text-gray-300 dark:text-gray-600">·</span>
          <a
            :href="link.url"
            target="_blank"
            rel="noopener noreferrer"
            class="text-primary-600 dark:text-primary-400 hover:underline"
          >{{ link.label }}</a>
        </template>
      </p>
    </section>

    <!-- Blocking components -->
    <section v-if="problemPullRequests.length > 0" class="rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800">
      <div class="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 dark:border-gray-700 px-4 py-3">
        <div class="flex items-center gap-2">
          <h2 class="text-sm font-semibold text-gray-900 dark:text-gray-100">Blocking components</h2>
          <span class="inline-flex items-center rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-800 dark:bg-red-900/40 dark:text-red-300">
            {{ problemPullRequests.length }}
          </span>
        </div>
      </div>

      <ul class="divide-y divide-gray-100 dark:divide-gray-700">
        <li
          v-for="pr in blockingPullRequests"
          :key="pr.repo"
          class="px-4 py-2 hover:bg-gray-50 dark:hover:bg-gray-700/40"
        >
          <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span
              class="h-1.5 w-1.5 shrink-0 rounded-full"
              :class="isBlockingPr(pr) ? 'bg-red-500' : isPrProblem(pr) ? 'bg-amber-500' : 'bg-green-500'"
            />
            <a
              :href="repoUrl(pr.repo)"
              target="_blank"
              rel="noopener noreferrer"
              class="w-56 shrink-0 truncate text-sm font-medium text-primary-600 dark:text-primary-400 hover:underline"
              :title="pr.repo"
            >{{ pr.repo }}</a>
            <span
              class="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium"
              :class="statusBadgeClass(pr['pr-status'])"
            >{{ statusLabel(pr['pr-status']) }}</span>
            <span
              class="min-w-0 flex-1 truncate text-xs text-gray-500 dark:text-gray-400"
              :title="isPrProblem(pr) ? prProblemReason(pr) : ''"
            >
              <template v-if="isPrProblem(pr)">{{ problemSummary(pr) }}</template>
              <template v-else>Ready to merge</template>
            </span>
            <a
              v-if="pr['pr-url']"
              :href="pr['pr-url']"
              target="_blank"
              rel="noopener noreferrer"
              class="shrink-0 whitespace-nowrap text-xs text-primary-600 dark:text-primary-400 hover:underline"
            >{{ prNumberFromUrl(pr['pr-url']) }}</a>
          </div>
          <div
            v-if="failureEntries(pr).length"
            class="mt-1 space-y-0.5 pl-[1.15rem] text-xs text-gray-500 dark:text-gray-400"
          >
            <div
              v-for="entry in failureEntries(pr).slice(0, MAX_COMPONENT_LINES)"
              :key="entry.key"
              class="flex flex-wrap items-baseline gap-x-2"
            >
              <a
                v-if="entry.jira"
                :href="entry.jira.url"
                target="_blank"
                rel="noopener noreferrer"
                class="group relative inline-flex items-center rounded-md bg-blue-50 px-1.5 py-0.5 font-medium text-blue-700 ring-1 ring-inset ring-blue-200 hover:bg-blue-100 dark:bg-blue-900/30 dark:text-blue-300 dark:ring-blue-800 dark:hover:bg-blue-900/50"
              >
                {{ entry.jira.key }}
                <span
                  v-if="entry.jira.label"
                  role="tooltip"
                  class="pointer-events-none absolute bottom-full left-0 z-20 mb-1 hidden max-w-[22rem] truncate rounded bg-gray-900 px-2 py-1 text-[11px] font-normal text-white shadow-lg group-hover:block dark:bg-gray-700"
                >{{ entry.jira.label }}</span>
              </a>
              <a
                v-if="entry.url"
                :href="entry.url"
                target="_blank"
                rel="noopener noreferrer"
                class="max-w-[22rem] truncate text-primary-600 dark:text-primary-400 hover:underline"
                :title="entry.component"
              >{{ entry.component }}</a>
              <span v-else class="max-w-[22rem] truncate text-gray-600 dark:text-gray-300" :title="entry.component">{{ entry.component }}</span>
              <span class="text-gray-300 dark:text-gray-600">·</span>
              <span
                class="truncate"
                :class="entry.state === 'recovered' ? 'text-green-700 dark:text-green-400' : 'text-gray-600 dark:text-gray-300'"
              >{{ entry.reason }}</span>
            </div>
            <div
              v-if="failureEntries(pr).length > MAX_COMPONENT_LINES"
              class="text-gray-400 dark:text-gray-500"
              :title="failureEntries(pr).slice(MAX_COMPONENT_LINES).map((entry) => entry.component).join(', ')"
            >+{{ failureEntries(pr).length - MAX_COMPONENT_LINES }} more blocked components</div>
          </div>
        </li>
      </ul>
    </section>

    <!-- Nothing blocking: one quiet line instead of a section -->
    <p
      v-else-if="summary.total > 0"
      class="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50/60 px-4 py-3 text-sm text-green-800 dark:border-green-900/70 dark:bg-green-950/20 dark:text-green-300"
    >
      <span class="h-1.5 w-1.5 rounded-full bg-green-500" />
      All {{ summary.total }} components passed.
    </p>

    <!-- Early gate test failures: business components, separate from
         the build-failure table above; both can be up at once. -->
    <section
      v-if="testFailures && (testFailures.components.length || testFailures.reason || testFailures.logLinks.length || testFailures.jiraIssues.length)"
      class="rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800"
    >
      <div class="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 dark:border-gray-700 px-4 py-3">
        <div class="flex items-center gap-2">
          <h2 class="text-sm font-semibold text-gray-900 dark:text-gray-100">Test failures</h2>
          <span
            v-if="testFailures.components.length"
            class="inline-flex items-center rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-800 dark:bg-red-900/40 dark:text-red-300"
          >
            {{ testFailures.components.length }}
          </span>
        </div>
        <span
          class="max-w-[34rem] truncate text-xs text-gray-500 dark:text-gray-400"
          :title="testFailures.reason || ''"
        >Early gate test failures — showing business components, not build images.</span>
      </div>

      <ul
        v-if="testFailures.components.length"
        class="divide-y divide-gray-100 dark:divide-gray-700"
      >
        <li
          v-for="component in testFailures.components"
          :key="component.name"
          class="px-4 py-2 hover:bg-gray-50 dark:hover:bg-gray-700/40"
        >
          <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span class="h-1.5 w-1.5 shrink-0 rounded-full bg-red-500" />
            <span
              class="w-56 shrink-0 truncate text-sm font-medium text-gray-900 dark:text-gray-100"
              :title="component.name"
            >{{ component.name }}</span>
            <a
              v-if="component.jira_url"
              :href="component.jira_url"
              target="_blank"
              rel="noopener noreferrer"
              class="inline-flex items-center rounded-md bg-blue-50 px-1.5 py-0.5 text-xs font-medium text-blue-700 ring-1 ring-inset ring-blue-200 hover:bg-blue-100 dark:bg-blue-900/30 dark:text-blue-300 dark:ring-blue-800 dark:hover:bg-blue-900/50"
            >{{ component.jira }}</a>
            <span
              v-if="testStatusBadge(component.status)"
              class="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium"
              :class="testStatusBadge(component.status).class"
            >{{ testStatusBadge(component.status).label }}</span>
            <span class="min-w-0 flex-1" />
          </div>
        </li>
      </ul>

      <p
        v-if="testFailures.reason || testFailures.logLinks.length || testFailures.jiraIssues.length"
        class="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-gray-100 dark:border-gray-700 px-4 py-2 text-xs text-gray-500 dark:text-gray-400"
      >
        <template v-if="testFailures.reason">
          <span class="font-medium text-gray-600 dark:text-gray-300">Reason</span>
          <span class="min-w-0 flex-1 truncate" :title="testFailures.reason">{{ testFailures.reason }}</span>
        </template>
        <template v-for="issue in testFailures.jiraIssues" :key="issue.url">
          <span class="text-gray-300 dark:text-gray-600">·</span>
          <a
            :href="issue.url"
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex items-center rounded-md bg-blue-50 px-1.5 py-0.5 font-medium text-blue-700 ring-1 ring-inset ring-blue-200 hover:bg-blue-100 dark:bg-blue-900/30 dark:text-blue-300 dark:ring-blue-800 dark:hover:bg-blue-900/50"
          >{{ issue.key }}</a>
        </template>
        <template v-for="link in testFailures.logLinks" :key="link.url">
          <span class="text-gray-300 dark:text-gray-600">·</span>
          <a
            :href="link.url"
            target="_blank"
            rel="noopener noreferrer"
            class="text-primary-600 dark:text-primary-400 hover:underline"
          >{{ link.label }}</a>
        </template>
      </p>
    </section>

    <!-- Succeeded components -->
    <section
      v-if="passingPullRequests.length > 0"
      class="rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800"
    >
      <div class="flex items-center gap-2 border-b border-gray-100 dark:border-gray-700 px-4 py-3">
        <h2 class="text-sm font-semibold text-gray-900 dark:text-gray-100">Succeeded components</h2>
        <span class="inline-flex items-center rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-800 dark:bg-green-900/40 dark:text-green-300">
          {{ passingPullRequests.length }}
        </span>
      </div>
      <ul class="divide-y divide-gray-100 dark:divide-gray-700">
        <li
          v-for="pr in passingPullRequests"
          :key="pr.repo"
          class="px-4 py-2 hover:bg-gray-50 dark:hover:bg-gray-700/40"
        >
          <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span class="h-1.5 w-1.5 shrink-0 rounded-full bg-green-500" />
            <a
              :href="repoUrl(pr.repo)"
              target="_blank"
              rel="noopener noreferrer"
              class="w-56 shrink-0 truncate text-sm font-medium text-primary-600 dark:text-primary-400 hover:underline"
              :title="pr.repo"
            >{{ pr.repo }}</a>
            <span
              class="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium"
              :class="statusBadgeClass(pr['pr-status'])"
            >{{ statusLabel(pr['pr-status']) }}</span>
            <span class="min-w-0 flex-1 truncate text-xs text-gray-500 dark:text-gray-400">Ready to merge</span>
            <a
              v-if="pr['pr-url']"
              :href="pr['pr-url']"
              target="_blank"
              rel="noopener noreferrer"
              class="shrink-0 whitespace-nowrap text-xs text-primary-600 dark:text-primary-400 hover:underline"
            >{{ prNumberFromUrl(pr['pr-url']) }}</a>
          </div>
        </li>
      </ul>
    </section>

    <!-- PR creation / auto-merge issues: only when something went wrong -->
    <section
      v-if="issues.length > 0"
      class="rounded-lg border border-amber-200 bg-amber-50/60 dark:border-amber-900/70 dark:bg-amber-950/20"
    >
      <div class="flex items-center gap-2 border-b border-amber-200/70 dark:border-amber-900/70 px-4 py-3">
        <h2 class="text-sm font-semibold text-amber-900 dark:text-amber-200">PR creation and auto-merge issues</h2>
        <span class="inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-900/50 dark:text-amber-200">
          {{ issues.length }}
        </span>
      </div>
      <ul class="divide-y divide-amber-200/60 dark:divide-amber-900/60">
        <li
          v-for="issue in issues"
          :key="issue.repo"
          class="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5"
        >
          <a
            :href="repoUrl(issue.repo)"
            target="_blank"
            rel="noopener noreferrer"
            class="truncate text-sm font-medium text-primary-600 dark:text-primary-400 hover:underline"
          >{{ issue.repo }}</a>
          <span class="min-w-0 flex-1 truncate text-xs text-gray-600 dark:text-gray-300" :title="issue.reason">{{ issue.reason }}</span>
          <span class="flex shrink-0 items-center gap-x-3 whitespace-nowrap text-xs">
            <a
              v-if="issue['pr-url']"
              :href="issue['pr-url']"
              target="_blank"
              rel="noopener noreferrer"
              class="text-primary-600 dark:text-primary-400 hover:underline"
            >PR</a>
            <a
              v-if="issue['workflow-url']"
              :href="issue['workflow-url']"
              target="_blank"
              rel="noopener noreferrer"
              class="text-primary-600 dark:text-primary-400 hover:underline"
            >Workflow</a>
          </span>
        </li>
      </ul>
    </section>

    <!-- Muted footer -->
    <footer class="flex flex-wrap items-center gap-x-2 gap-y-1 pt-1 text-xs text-gray-400 dark:text-gray-500">
      <span v-if="resolvedJob.synced_at">Data synced {{ formatDateTime(resolvedJob.synced_at) }}</span>
      <span v-if="resolvedJob.synced_at" class="text-gray-300 dark:text-gray-600">·</span>
      <span>Trigger <code class="text-[11px]">{{ resolvedJob.trigger_id }}</code></span>
    </footer>
  </div>
</template>
