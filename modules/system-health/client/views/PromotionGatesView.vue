<script setup>
import { ref, computed, onMounted, inject, watch } from 'vue'
import { Line } from 'vue-chartjs'
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend,
  Filler
} from 'chart.js'
import { useChartTheme } from '../composables/useChartTheme.js'

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Title, Tooltip, Legend, Filler)
import PromotionGatesJobDetail from '../components/PromotionGatesJobDetail.vue'
import {
  usePromotionGates,
  repoUrl,
  statusLabel,
  statusBadgeClass,
  prNumberFromUrl,
  promotionAttemptPrs,
  promotionVerdict,
  repoKey,
  summarizePullRequests,
  isBlockingPr,
  prStatus
} from '../composables/usePromotionGates'
import { useJobDetail } from '../composables/useJobDetail'

const nav = inject('moduleNav', null)

// Early-gate test results and deployment health live in the separate
// deployment-health Org Pulse instance; keep the address here for one edit.
const DEPLOYMENT_HEALTH_URL =
  'https://team-tracker.apps.int.spoke.prod.us-west-2.aws.paas.redhat.com/#/system-health/test-execution?tab=gates&source=promotion-gate-tests'

const {
  loading,
  error,
  notFound,
  notConfigured,
  job,
  summary: trendSummary,
  summaryLoading,
  summaryError,
  attemptJobs,
  loadSummary,
  releaseBranches,
  loadLatest
} = usePromotionGates()

// The trends strip claims "live numbers from the latest run"; derive the
// stage strip from the latest job, not from whichever attempt was opened.
const { stages } = useJobDetail(job)

// --- Tabs ---

const TABS = [
  { id: 'latest', label: 'Latest job' },
  { id: 'branches', label: 'Release branches' },
  { id: 'trends', label: 'Trends' }
]

/** In-page attempt selection for environments without `moduleNav` (unit tests). */
const localTab = ref('latest')
const localAttempt = ref(null)

const attemptParam = computed(() => {
  const raw = nav && nav.params && nav.params.value ? nav.params.value.attempt : null
  const n = Number.parseInt(raw, 10)
  return Number.isInteger(n) && n > 0 && String(n) === String(raw ?? '').trim() ? n : null
})

/** Leader PR of the attempt being viewed, from the URL or in-page state. */
const attemptPr = computed(() => attemptParam.value ?? localAttempt.value)

const activeTab = computed(() => {
  const fromNav = nav && nav.params && nav.params.value ? nav.params.value.tab : null
  if (fromNav === 'attempt') return attemptPr.value ? 'attempt' : 'latest'
  if (fromNav === 'branches') return 'branches'
  if (fromNav === 'trends') return 'trends'
  if (fromNav === 'latest') return 'latest'
  if (!fromNav && localAttempt.value) return 'attempt'
  return localTab.value
})

/** True while the page shows the per-attempt detail view. */
const isAttemptView = computed(() => activeTab.value === 'attempt')

const visibleTabs = computed(() => {
  const tabs = [...TABS]
  if (activeTab.value === 'attempt' && attemptPr.value) {
    tabs.push({ id: 'attempt', label: `Attempt #${attemptPr.value}` })
  }
  return tabs
})

function selectTab(tab) {
  if (tab === 'attempt') return
  localAttempt.value = null
  localTab.value = tab
  if (nav && nav.updateParams) {
    nav.updateParams({ tab: tab === 'latest' ? undefined : tab, attempt: undefined })
  }
}

/** Open the attempt detail view for a historical leader PR. */
function openAttempt(pr) {
  if (nav && nav.updateParams) {
    nav.updateParams({ tab: 'attempt', attempt: pr })
    return
  }
  localAttempt.value = pr
}

// --- Trends ---

const TREND_PERIODS = [
  { days: 7, label: '7 days' },
  { days: 30, label: '30 days' },
  { days: 90, label: '90 days' }
]

const trendDays = ref(30)

const trendRuns = computed(() => (trendSummary.value && trendSummary.value.runs) || [])
/** The API returns day summaries newest first. Keep that order so the
 * failure-rate chart reads newest to oldest, left to right. */
const displayRuns = computed(() => trendRuns.value)

/** Convert a child-PR status to the class key used by the heatmap. */
function statusClass(status) {
  if (status === 'success') return null
  if (status === 'build-failure') return 'build_failure'
  if (status === 'merge-failure') return 'merge_failure'
  if (status === 'build-pending' || status === 'pending') return 'build_pending'
  return status || 'build_failure'
}

/** Build an attempt row from its own stored job document. */
function attemptFromJob(run, pr, job) {
  const stateJson = (job && job.state_json) || {}
  const pullRequests = stateJson['pull-requests'] || []
  const creatorOutcomes = stateJson['creator-outcomes'] || []
  const counts = summarizePullRequests(pullRequests)
  const failed = pullRequests.filter(isBlockingPr).length
  const pending = pullRequests.filter((item) => {
    const status = prStatus(item)
    return status === 'build-pending' || status === 'pending'
  }).length
  const classes = {}
  const repos = pullRequests.map((item) => {
    const itemClass = statusClass(prStatus(item))
    if (itemClass) classes[itemClass] = (classes[itemClass] || 0) + 1
    return { repo: item.repo, class: itemClass }
  })
  const links = {}
  for (const link of (job && job.failure_links) || []) {
    if (link && link.repo && link.jira_url) (links[repoKey(link.repo)] ||= []).push(link.jira_url)
  }
  const childPrUrls = {}
  for (const item of pullRequests) {
    if (item && item['pr-url']) childPrUrls[repoKey(item.repo)] = item['pr-url']
  }
  const verdict = promotionVerdict(job)
  return {
    ...run,
    pr_number: pr,
    state: (job && job.state) || run.state,
    components: pullRequests.length,
    passed: counts.ok,
    failed,
    pending,
    blocked: failed,
    classes,
    repos,
    creator_issues: creatorOutcomes.filter((item) => String(item.outcome || '').toLowerCase() !== 'success').length,
    all_passed: verdict === 'complete',
    gates_passed: verdict !== 'blocked',
    in_progress: verdict === 'progress',
    verdict,
    links,
    child_pr_urls: childPrUrls,
    attempts: 1,
    attempt_prs: [pr]
  }
}

/** Fallback while an attempt detail is loading or unavailable. */
function attemptFromSummary(run, pr, prs) {
  const isFinalAttempt = pr === prs[prs.length - 1]
  const links = {}
  for (const [repo, urls] of Object.entries(run.links || {})) {
    links[repoKey(repo)] = urls
  }
  return {
    ...run,
    pr_number: pr,
    all_passed: Boolean(run.all_passed) && (prs.length === 1 || isFinalAttempt),
    gates_passed: run.gates_passed !== false && (prs.length === 1 || isFinalAttempt),
    in_progress: isFinalAttempt && Boolean(run.pending),
    links,
    attempts: 1,
    attempt_prs: [pr]
  }
}

/** One row/column per leader PR, ordered newest attempt to oldest. */
const attemptRuns = computed(() =>
  trendRuns.value.flatMap((run) => {
    // Attempt PRs are supplied oldest first, so reverse them within each day.
    const originalPrs = promotionAttemptPrs(run)
    const orderedPrs = [...originalPrs].reverse()
    return orderedPrs.map((pr) => {
      const job = attemptJobs.value[pr]
      return job ? attemptFromJob(run, pr, job) : attemptFromSummary(run, pr, originalPrs)
    })
  })
)

function attemptOutcomeLabel(run) {
  if (run.all_passed) return 'promotion succeeded'
  if (run.in_progress) return 'promotion in progress'
  return 'promotion did not succeed'
}

function attemptSymbol(run) {
  if (run.all_passed) return '✓'
  if (run.in_progress) return '⟳'
  return '✕'
}

function attemptSymbolClass(run) {
  if (run.all_passed) return 'text-emerald-600 dark:text-emerald-400'
  if (run.in_progress) return 'text-amber-600 dark:text-amber-400'
  return 'text-red-600 dark:text-red-400'
}

/** Every repository represented by any attempt. The summary's component list
 * contains blocking-frequency rows and can omit clean components, so the table
 * rows are derived from the attempt data instead. */
const historyComponents = computed(() => {
  const byRepo = new Map()
  for (const run of attemptRuns.value) {
    for (const repo of run.repos || []) {
      if (!repo || !repo.repo) continue
      const key = repoKey(repo.repo)
      if (!byRepo.has(key)) byRepo.set(key, { repo: repo.repo, runs: 0, blocks: 0, top_class: null })
    }
  }
  return [...byRepo.values()]
})

const trendTotals = computed(
  () => (trendSummary.value && trendSummary.value.totals) || { runs: 0, runs_all_passed: 0, components: 0, passed: 0, failed: 0, blocked: 0, creator_issues: 0 }
)

const CLASS_BAR = {
  build_failure: 'bg-red-500',
  build_pending: 'bg-amber-400',
  merge_failure: 'bg-orange-400',
  creator_issue: 'bg-sky-400'
}

const CLASS_TINT = {
  build_failure: 'bg-red-50 text-red-800 dark:bg-red-900/30 dark:text-red-300',
  build_pending: 'bg-amber-50 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300',
  merge_failure: 'bg-orange-50 text-orange-800 dark:bg-orange-900/30 dark:text-orange-300',
  creator_issue: 'bg-sky-50 text-sky-800 dark:bg-sky-900/30 dark:text-sky-300'
}

const CLASS_LABEL = {
  build_failure: 'Build failure',
  build_pending: 'Build pending',
  merge_failure: 'Merge conflict',
  creator_issue: 'PR creation'
}

/** Plain-language reason behind the Promoted check mark. */
function promotedReason(run) {
  if (run.all_passed) {
    return 'Every component passed, no PR-creation failures, and all required gates succeeded'
  }
  if (run.in_progress) {
    return `Promotion in progress: ${run.state ? `state is ${run.state}` : 'the attempt is still being processed'}`
  }
  const reasons = []
  if (run.state && run.state !== 'MERGED') reasons.push(`state is ${run.state}`)
  if (run.failed) reasons.push(`${run.failed} component${run.failed === 1 ? '' : 's'} blocked`)
  if (run.pending) reasons.push(`${run.pending} still building`)
  if (run.creator_issues) {
    reasons.push(`${run.creator_issues} PR-creation failure${run.creator_issues === 1 ? '' : 's'}`)
  }
  if (run.gates_passed === false) reasons.push('a required promotion gate did not succeed')
  return reasons.length ? `Not promoted: ${reasons.join(', ')}` : 'Not promoted'
}

function pct(part, whole) {
  if (!whole) return 0
  return Math.round((part / whole) * 1000) / 10
}

const averageBlocksPerRun = computed(() => {
  const runs = trendTotals.value.runs
  if (!runs) return 0
  return Math.round((trendTotals.value.failed / runs) * 10) / 10
})

function selectPeriod(days) {
  trendDays.value = days
  loadSummary(days)
}

const summaryQuery = computed(() => `days=${trendDays.value}`)

function loadTrends() {
  if (!trendSummary.value) loadSummary(trendDays.value)
}

// Load the aggregate the first time the tab is opened.
watch(
  activeTab,
  (tab) => {
    if (tab === 'trends') loadTrends()
  },
  { immediate: true }
)


const { textColor: chartTextColor, gridColor: chartGridColor } = useChartTheme()

/** Owner filter for the failure-rate chart: '' plots all components. */
const chartRepoFilter = ref('')

const chartRepoOptions = computed(() =>
  historyComponents.value.map((row) => row.repo).sort((a, b) => a.localeCompare(b))
)

// A period switch can shrink the component list; drop a selection that no
// longer exists so the chart never plots a repo with no data.
watch(chartRepoOptions, (repos) => {
  if (chartRepoFilter.value && !repos.includes(chartRepoFilter.value)) {
    chartRepoFilter.value = ''
  }
})

/** One run, one repo: 100 when it blocked the batch, 0 when it passed,
 * null when it was absent or still building (no point plotted). */
function repoBlockedValue(run, repo) {
  const entry = (run.repos || []).find((item) => repoKey(item.repo) === repoKey(repo))
  if (!entry || entry.class === 'build_pending') return null
  return entry.class ? 100 : 0
}

/** Share of blocked components per run — the "how often does it fail" chart. */
const failureRateChart = computed(() => {
  const labels = displayRuns.value.map((run) => shortDate(run.date))
  const repo = chartRepoFilter.value
  if (repo) {
    return {
      labels,
      datasets: [
        {
          label: `Blocked — ${repo}`,
          data: displayRuns.value.map((run) => repoBlockedValue(run, repo)),
          borderColor: 'rgb(239, 68, 68)',
          backgroundColor: 'rgba(239, 68, 68, 0.15)',
          pointBackgroundColor: 'rgb(239, 68, 68)',
          borderWidth: 2,
          pointRadius: 3,
          fill: true,
          stepped: true,
          spanGaps: false
        }
      ]
    }
  }
  return {
    labels,
    datasets: [
      {
        label: 'Blocked components',
        data: displayRuns.value.map((run) => (run.components ? pct(run.failed, run.components) : null)),
        borderColor: 'rgb(239, 68, 68)',
        backgroundColor: 'rgba(239, 68, 68, 0.15)',
        pointBackgroundColor: 'rgb(239, 68, 68)',
        borderWidth: 2,
        pointRadius: 3,
        fill: true,
        tension: 0.3,
        spanGaps: true
      },
      {
        label: 'Fully promoted',
        data: displayRuns.value.map((run) => (run.all_passed ? 100 : 0)),
        borderColor: 'rgb(16, 185, 129)',
        backgroundColor: 'rgba(16, 185, 129, 0.15)',
        pointBackgroundColor: 'rgb(16, 185, 129)',
        borderWidth: 1,
        pointRadius: 2,
        stepped: true,
        fill: false,
        spanGaps: true
      }
    ]
  }
})

const failureRateOptions = computed(() => ({
  responsive: true,
  maintainAspectRatio: false,
  plugins: {
    legend: {
      display: true,
      position: 'bottom',
      labels: { color: chartTextColor.value, boxWidth: 10, boxHeight: 10, font: { size: 10 } }
    },
    tooltip: {
      callbacks: {
        label: (item) => {
          const run = displayRuns.value[item.dataIndex]
          if (chartRepoFilter.value) {
            return item.raw === 100
              ? `Blocked (${shortDate(run && run.date)})`
              : `Passed (${shortDate(run && run.date)})`
          }
          if (item.dataset.label === 'Fully promoted') {
            return run && run.all_passed
              ? `Fully promoted (${shortDate(run.date)})`
              : `Not fully promoted (${shortDate(run && run.date)})`
          }
          if (!run) return `${item.formattedValue}% blocked`
          const attempts = run.attempts > 1 ? ` · ${run.attempts} attempts` : ''
          const pending = run.pending ? `, ${run.pending} still building` : ''
          return `${item.formattedValue}% failed — ${run.failed} of ${run.components} (PR #${run.pr_number}${attempts}${pending})`
        }
      }
    }
  },
  scales: {
    x: {
      ticks: { color: chartTextColor.value, font: { size: 9 }, maxRotation: 0, maxTicksLimit: 12 },
      grid: { display: false }
    },
    y: {
      beginAtZero: true,
      max: 100,
      ticks: { color: chartTextColor.value, font: { size: 10 }, callback: (value) => `${value}%` },
      grid: { color: chartGridColor.value },
      title: chartRepoFilter.value
        ? { display: true, text: `Blocked vs passed — ${chartRepoFilter.value}`, color: chartTextColor.value, font: { size: 10 } }
        : { display: false }
    }
  }
}))

function shortDate(iso) {
  if (!iso) return '—'
  const [, month, day] = iso.split('-')
  return `${month}/${day}`
}

/**
 * Longer windows shrink each day to a single dot, so 30 or 90 days stay one
 * readable grid instead of a wall of labels.
 */
const compactHeatmap = computed(() => trendDays.value > 7)

/** Date spans for the header: every attempt of one day belongs to one group. */
const heatmapDateGroups = computed(() => {
  const groups = []
  for (const run of attemptRuns.value) {
    const key = run.date || ''
    const last = groups[groups.length - 1]
    if (last && last.key === key) last.count += 1
    else groups.push({ key, label: key ? shortDate(key) : '—', count: 1 })
  }
  return groups
})

/** Month spans for the compact header, one per consecutive month of runs. */
const heatmapMonths = computed(() => {
  const groups = []
  for (const run of attemptRuns.value) {
    const [year, month] = (run.date || '').split('-')
    if (!year || !month) continue
    const key = `${year}-${month}`
    const last = groups[groups.length - 1]
    if (last && last.key === key) last.count += 1
    else groups.push({ key, label: monthName(month), count: 1 })
  }
  return groups
})

function monthName(month) {
  return [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ][Number(month) - 1] || ''
}

const CLASS_SOFT = {
  build_failure: 'bg-red-300/80 dark:bg-red-800/90',
  build_pending: 'bg-amber-300/80 dark:bg-amber-800/90',
  merge_failure: 'bg-orange-300/80 dark:bg-orange-800/90',
  creator_issue: 'bg-sky-300/80 dark:bg-sky-800/90'
}

/** Soft fill for the compact grid: class, passed, or not in the run. */
function fillClass(cell) {
  if (!cell.seen) return 'bg-gray-300/80 dark:bg-gray-700/90'
  return cell.class ? CLASS_SOFT[cell.class] || 'bg-gray-200' : 'bg-emerald-300/80 dark:bg-emerald-800/90'
}

/**
 * Every component, one cell per run: the class that blocked it, a green cell
 * when it took part and passed, blank when it was not in that run.
 * Cells for a failed repo link to the Jira the GAP bot filed for it.
 */
const heatmapRows = computed(() => {
  const runs = attemptRuns.value
  const rows = historyComponents.value.map((row) => {
    const cells = runs.map((run) => {
      const entry = (run.repos || []).find((repo) => repoKey(repo.repo) === repoKey(row.repo))
      if (!entry) {
        return {
          pr: run.pr_number,
          class: null,
          prUrl: null,
          seen: false,
          label: '—',
          tint: 'bg-gray-50 text-gray-400 dark:bg-gray-700/40 dark:text-gray-500',
          title: `not in PR #${run.pr_number}`,
          link: null,
          key: ''
        }
      }
      if (!entry.class) {
        return {
          pr: run.pr_number,
          class: null,
          prUrl: (run.child_pr_urls || {})[repoKey(row.repo)] || null,
          seen: true,
          label: 'Passed',
          tint: 'bg-emerald-50 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300',
          title: `passed in PR #${run.pr_number}`,
          link: null,
          key: ''
        }
      }
      // Jira links exist only for repos that actually failed, not pending ones.
      // A repo can carry several tickets (one per scope); the first opens the
      // cell, the tooltip lists them all.
      const urls = entry.class !== 'build_pending' ? (run.links || {})[repoKey(row.repo)] || [] : []
      const link = urls[0] || null
      const keys = urls.map(jiraKeyFromUrl).filter(Boolean)
      let title = `${CLASS_LABEL[entry.class] || entry.class} in PR #${run.pr_number}`
      if (keys.length) title += ` · ${keys.join(', ')}`
      return {
        pr: run.pr_number,
        class: entry.class,
        prUrl: (run.child_pr_urls || {})[repoKey(row.repo)] || null,
        seen: true,
        label: CLASS_LABEL[entry.class] || entry.class,
        tint: CLASS_TINT[entry.class] || 'bg-gray-50 text-gray-700 dark:bg-gray-700/40 dark:text-gray-300',
        title,
        link,
        key: keys[0] || ''
      }
    })
    const seen = cells.filter((cell) => cell.seen).length
    const blocks = cells.filter((cell) => cell.class && cell.class !== 'build_pending').length
    return { repo: row.repo, blocks, seen, cells }
  })
  // The rows are chosen by block count, but shown alphabetically so an owner
  // can find their component by name instead of scanning a ranking.
  return rows.sort((a, b) => a.repo.localeCompare(b.repo))
})

/** Jira issue key from a browse URL, e.g. RHAI-123 from .../browse/RHAI-123. */
function jiraKeyFromUrl(url) {
  const key = String(url).split('?')[0].split('/').pop() || ''
  return /^[A-Z][A-Z0-9]*-\d+$/.test(key) ? key : ''
}

// --- Release branches ---

const branchRepoFilter = ref('')

const filteredReleaseBranches = computed(() => {
  const query = branchRepoFilter.value.trim().toLowerCase()
  if (!query) return releaseBranches.value
  return releaseBranches.value.filter((row) => row.repo.toLowerCase().includes(query))
})

onMounted(loadLatest)
</script>

<template>
  <div class="max-w-[1400px]">
    <!-- Title -->
    <div class="flex flex-wrap items-end justify-between gap-3 mb-4">
      <div>
        <h1 class="text-lg font-semibold text-gray-900 dark:text-gray-100">Promotion gates</h1>
        <p class="text-xs text-gray-500 dark:text-gray-400">
          Daily promotion from main to stable, one child PR per component repo.
        </p>
      </div>
      <div class="flex flex-wrap items-center gap-x-4 gap-y-1">
        <a
          :href="DEPLOYMENT_HEALTH_URL"
          target="_blank"
          rel="noopener noreferrer"
          class="text-xs font-medium text-primary-600 dark:text-primary-400 hover:underline"
        >RHOAI Deployment Health ↗</a>
        <a
          href="https://github.com/red-hat-data-services/gated-artifacts-promoter"
          target="_blank"
          rel="noopener noreferrer"
          class="text-xs font-medium text-primary-600 dark:text-primary-400 hover:underline"
        >gated-artifacts-promoter ↗</a>
      </div>
    </div>

    <!-- Loading -->
    <div v-if="!isAttemptView && loading" class="text-center py-12 text-sm text-gray-500 dark:text-gray-400">
      Loading promotion gates…
    </div>

    <!-- Friendly empty/error states -->
    <div
      v-else-if="!isAttemptView && notConfigured"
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
      v-else-if="!isAttemptView && notFound"
      class="rounded-lg bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 px-6 py-10 text-center"
    >
      <p class="text-sm font-medium text-gray-900 dark:text-white">
        No promotion gates data yet
      </p>
      <p class="mt-1 text-sm text-gray-500 dark:text-gray-400">
        The dashboard API has no collected job — the collector may not have run yet.
      </p>
    </div>
    <div v-else-if="!isAttemptView && error" class="text-center py-12 text-sm text-red-600 dark:text-red-400">
      {{ error }}
    </div>

    <template v-else>
      <!-- Tabs -->
      <div class="border-b border-gray-200 dark:border-gray-700 mb-4">
        <nav class="flex gap-5" role="tablist" aria-label="Promotion gates views">
          <button
            v-for="tab in visibleTabs"
            :key="tab.id"
            type="button"
            role="tab"
            :aria-selected="activeTab === tab.id"
            class="pb-2 text-sm font-medium border-b-2 whitespace-nowrap transition-colors"
            :class="activeTab === tab.id
              ? 'border-gray-900 dark:border-gray-100 text-gray-900 dark:text-gray-100'
              : 'border-transparent text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300'"
            @click="selectTab(tab.id)"
          >{{ tab.label }}</button>
        </nav>
      </div>

      <!-- Tab: Latest job -->
      <div
        v-show="activeTab === 'latest'"
        role="tabpanel"
        aria-label="Latest job"
        class="space-y-4"
      >
        <PromotionGatesJobDetail v-if="job" :job="job" />
      </div>

      <!-- Tab: Attempt detail -->
      <div
        v-show="activeTab === 'attempt'"
        role="tabpanel"
        :aria-label="`Attempt #${attemptPr || ''}`"
        class="space-y-4"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            class="inline-flex items-center gap-1.5 text-xs font-medium text-primary-600 dark:text-primary-400 hover:underline"
            @click="selectTab('trends')"
          >← Back to trends</button>
          <p class="text-xs text-gray-500 dark:text-gray-400">
            Viewing the attempt for leader PR
            <span class="font-semibold text-gray-900 dark:text-gray-100">#{{ attemptPr }}</span>
            — the same view as the latest job, pinned to this attempt.
          </p>
        </div>
        <PromotionGatesJobDetail v-if="attemptPr" :key="attemptPr" :prnumber="attemptPr" />
      </div>

      <!-- Tab: Release branches -->
      <div
        v-show="activeTab === 'branches'"
        role="tabpanel"
        aria-label="Release branches"
      >
        <div class="rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800">
          <div class="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div class="flex items-baseline gap-2">
              <h2 class="text-sm font-semibold text-gray-900 dark:text-gray-100">Release branches</h2>
              <span class="text-xs text-gray-500 dark:text-gray-400">{{ releaseBranches.length }} repositories</span>
            </div>
            <input
              v-model="branchRepoFilter"
              type="search"
              placeholder="Filter by repo"
              class="w-48 px-2.5 py-1 border border-gray-200 dark:border-gray-700 rounded-md bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 text-xs focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
          </div>
          <div class="overflow-x-auto border-t border-gray-100 dark:border-gray-700">
            <table class="min-w-full divide-y divide-gray-100 dark:divide-gray-700">
              <thead class="bg-gray-50 dark:bg-gray-700/50">
                <tr>
                  <th class="px-4 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-300">Repo</th>
                  <th class="px-4 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-300">Child PR</th>
                  <th class="px-4 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-300">PR state</th>
                  <th class="px-4 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-300">Compare</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-gray-100 dark:divide-gray-700">
                <tr
                  v-for="row in filteredReleaseBranches"
                  :key="row.repo"
                  class="hover:bg-gray-50 dark:hover:bg-gray-700/40"
                >
                  <td class="px-4 py-2 text-sm font-medium">
                    <a
                      :href="repoUrl(row.repo)"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="text-primary-600 dark:text-primary-400 hover:underline"
                    >{{ row.repo }}</a>
                  </td>
                  <td class="px-4 py-2 text-sm">
                    <a
                      v-if="row.prUrl"
                      :href="row.prUrl"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="text-primary-600 dark:text-primary-400 hover:underline"
                    >{{ prNumberFromUrl(row.prUrl) }}</a>
                    <span v-else class="text-xs text-gray-400 dark:text-gray-500">{{ row.reason || 'No child PR' }}</span>
                  </td>
                  <td class="px-4 py-2 text-sm">
                    <span
                      v-if="row.prStatus"
                      class="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium"
                      :class="statusBadgeClass(row.prStatus)"
                    >{{ statusLabel(row.prStatus) }}</span>
                    <span v-else class="text-xs text-gray-400 dark:text-gray-500">No child PR</span>
                  </td>
                  <td class="px-4 py-2 text-sm">
                    <a
                      :href="row.diffUrl"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="text-primary-600 dark:text-primary-400 hover:underline"
                    >{{ row.sourceBranch || 'main' }} → {{ row.targetBranch || 'stable' }}</a>
                  </td>
                </tr>
                <tr v-if="filteredReleaseBranches.length === 0">
                  <td colspan="4" class="px-4 py-8 text-center text-sm text-gray-500 dark:text-gray-400">
                    No repositories match the current filter.
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <p class="border-t border-gray-100 dark:border-gray-700 px-4 py-2 text-xs text-gray-500 dark:text-gray-400">
            Compare shows what is in main and not yet in stable.
          </p>
        </div>
      </div>

      <!-- Trends -->
      <div
        v-show="activeTab === 'trends'"
        role="tabpanel"
        aria-label="Trends"
        class="space-y-4"
      >
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-1.5">
            <button
              v-for="period in TREND_PERIODS"
              :key="period.days"
              type="button"
              class="rounded-md px-2 py-1 text-xs font-medium ring-1 ring-inset transition-colors"
              :class="trendDays === period.days
                ? 'bg-primary-600 text-white ring-primary-600'
                : 'bg-white text-gray-600 ring-gray-200 hover:bg-gray-50 dark:bg-gray-800 dark:text-gray-300 dark:ring-gray-700'"
              @click="selectPeriod(period.days)"
            >{{ period.label }}</button>
          </div>
          <div class="flex items-center gap-3 text-xs">
            <a
              :href="`/api/modules/system-health/promotion-gates/summary?${summaryQuery}&format=csv`"
              class="font-medium text-primary-600 dark:text-primary-400 hover:underline"
            >Export CSV ↓</a>
            <a
              :href="`/api/modules/system-health/promotion-gates/summary?${summaryQuery}`"
              target="_blank"
              rel="noopener noreferrer"
              class="font-medium text-primary-600 dark:text-primary-400 hover:underline"
            >JSON ↗</a>
          </div>
        </div>

        <p v-if="summaryLoading" class="py-8 text-center text-sm text-gray-500 dark:text-gray-400">Loading history…</p>
        <p v-else-if="summaryError" class="py-8 text-center text-sm text-red-600 dark:text-red-400">{{ summaryError }}</p>
        <p v-else-if="!trendRuns.length" class="py-8 text-center text-sm text-gray-500 dark:text-gray-400">
          No runs recorded in this period yet.
        </p>

        <template v-else>
          <div class="grid grid-cols-2 gap-3 lg:grid-cols-3">
            <div class="rounded-lg border border-gray-200 bg-white px-4 py-3 dark:border-gray-700 dark:bg-gray-800">
              <p class="text-xs text-gray-500 dark:text-gray-400">Promotion days</p>
              <p class="mt-1 text-2xl font-semibold text-gray-900 dark:text-gray-100">{{ trendTotals.runs }}</p>
              <p class="text-[11px] text-gray-500 dark:text-gray-400">{{ trendDays }} day window</p>
            </div>
            <div class="rounded-lg border border-gray-200 bg-white px-4 py-3 dark:border-gray-700 dark:bg-gray-800">
              <p class="text-xs text-gray-500 dark:text-gray-400">Failures per day</p>
              <p class="mt-1 text-2xl font-semibold text-gray-900 dark:text-gray-100">
                {{ averageBlocksPerRun }}
                <span class="text-sm font-normal text-gray-500 dark:text-gray-400">components</span>
              </p>
              <p class="text-[11px] text-gray-500 dark:text-gray-400">across {{ trendRuns.length }} days</p>
              <p v-if="trendTotals.creator_issues" class="text-[11px] text-orange-700 dark:text-orange-300">
                plus {{ trendTotals.creator_issues }} PR creation failure{{ trendTotals.creator_issues === 1 ? '' : 's' }}
              </p>
            </div>
            <div class="rounded-lg border border-gray-200 bg-white px-4 py-3 dark:border-gray-700 dark:bg-gray-800">
              <p class="text-xs text-gray-500 dark:text-gray-400">Fully promoted</p>
              <p class="mt-1 text-2xl font-semibold text-gray-900 dark:text-gray-100">
                {{ trendTotals.runs_all_passed }} of {{ trendTotals.runs }}
                <span class="text-sm font-normal text-gray-500 dark:text-gray-400">runs · {{ pct(trendTotals.runs_all_passed, trendTotals.runs) }}%</span>
              </p>
              <p v-if="!trendTotals.runs_all_passed" class="text-[11px] text-gray-500 dark:text-gray-400">no successful run yet</p>
            </div>
          </div>

          <section class="rounded-lg border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800">
            <div class="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 px-4 py-3 dark:border-gray-700">
              <div>
                <h2 class="text-sm font-semibold text-gray-900 dark:text-gray-100">How often does promotion fail?</h2>
                <p class="text-xs text-gray-500 dark:text-gray-400">
                  Share of each day's components whose build or merge failed, from the attempt that carried the batch.
                  Components still building are not counted as failures. 100% means nothing was promoted.
                </p>
              </div>
              <label class="flex items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400">
                Component
                <select
                  v-model="chartRepoFilter"
                  class="rounded-md border border-gray-200 bg-white px-2 py-1 text-xs text-gray-700 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300"
                  aria-label="Filter the chart by component"
                >
                  <option value="">All components</option>
                  <option v-for="repo in chartRepoOptions" :key="repo" :value="repo">{{ repo }}</option>
                </select>
              </label>
            </div>
            <div class="h-56 px-2 py-3">
              <Line :data="failureRateChart" :options="failureRateOptions" />
            </div>
          </section>

          <section class="rounded-lg border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800">
            <div class="flex flex-wrap items-baseline justify-between gap-2 border-b border-gray-100 px-4 py-3 dark:border-gray-700">
              <div>
                <h2 class="text-sm font-semibold text-gray-900 dark:text-gray-100">Promotion history</h2>
              </div>
              <div class="flex flex-wrap items-center gap-3 text-[11px] text-gray-500 dark:text-gray-400">
                <span class="inline-flex items-center gap-1"><span class="h-2 w-2 rounded-sm bg-red-500" />Build failure</span>
                <span class="inline-flex items-center gap-1"><span class="h-2 w-2 rounded-sm bg-amber-400" />Build pending</span>
                <span class="inline-flex items-center gap-1"><span class="h-2 w-2 rounded-sm bg-orange-400" />Merge conflict</span>
                <span class="inline-flex items-center gap-1"><span class="h-2 w-2 rounded-sm bg-emerald-400" />Passed</span>
                <span class="inline-flex items-center gap-1"><span class="h-2 w-2 rounded-sm bg-gray-200 dark:bg-gray-600" />Not in run</span>
              </div>
            </div>
            <div class="overflow-x-auto px-4 py-3">
              <table class="min-w-full border-separate border-spacing-0.5 text-xs">
                <thead>
                  <template v-if="compactHeatmap">
                    <tr>
                      <th rowspan="3" class="sticky left-0 bg-white px-2 py-1 text-left font-medium text-gray-500 dark:bg-gray-800 dark:text-gray-400">Repository</th>
                      <th
                        v-for="group in heatmapMonths"
                        :key="group.key"
                        :colspan="group.count"
                        class="border-b border-gray-100 px-1 py-1 text-center text-[11px] font-medium text-gray-500 dark:border-gray-700 dark:text-gray-400"
                      >{{ group.label }}</th>
                      <th rowspan="3" class="px-2 py-1 text-right font-medium text-gray-500 dark:text-gray-400">Failed</th>
                    </tr>
                    <tr>
                      <th
                        v-for="group in heatmapDateGroups"
                        :key="group.key"
                        :colspan="group.count"
                        class="border-b border-gray-100 px-1 py-1 text-center text-[10px] font-medium text-gray-500 dark:border-gray-700 dark:text-gray-400"
                      >{{ group.label }}</th>
                    </tr>
                    <tr>
                      <th
                        v-for="run in attemptRuns"
                        :key="run.pr_number"
                        class="min-w-[2rem] px-0.5 py-1 text-center text-[10px] font-normal text-gray-400 dark:text-gray-500"
                      ><button
                        type="button"
                        class="rounded px-0.5 hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-700/60 dark:hover:text-gray-200"
                        :title="`Leader PR #${run.pr_number} (${shortDate(run.date)}) — ${attemptOutcomeLabel(run)}`"
                        :aria-label="`Open attempt for leader PR #${run.pr_number} — ${attemptOutcomeLabel(run)}`"
                        @click="openAttempt(run.pr_number)"
                      ><span class="block">#{{ run.pr_number }}</span><span :class="attemptSymbolClass(run)">{{ attemptSymbol(run) }}</span></button></th>
                    </tr>
                  </template>
                  <template v-else>
                    <tr>
                      <th rowspan="2" class="sticky left-0 bg-white px-2 py-1 text-left font-medium text-gray-500 dark:bg-gray-800 dark:text-gray-400">Repository</th>
                      <th
                        v-for="group in heatmapDateGroups"
                        :key="group.key"
                        :colspan="group.count"
                        class="border-b border-gray-100 px-1 py-1 text-center text-[10px] font-medium text-gray-500 dark:border-gray-700 dark:text-gray-400"
                      >{{ group.label }}</th>
                      <th rowspan="2" class="px-2 py-1 text-right font-medium text-gray-500 dark:text-gray-400">Failed</th>
                    </tr>
                    <tr>
                      <th
                        v-for="run in attemptRuns"
                        :key="run.pr_number"
                        class="px-1 py-1 text-center font-medium text-gray-400 dark:text-gray-500"
                      ><button
                        type="button"
                        class="rounded px-1 hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-700/60 dark:hover:text-gray-200"
                        :title="`Leader PR #${run.pr_number} (${shortDate(run.date)}) — ${attemptOutcomeLabel(run)}`"
                        :aria-label="`Open attempt for leader PR #${run.pr_number} — ${attemptOutcomeLabel(run)}`"
                        @click="openAttempt(run.pr_number)"
                      ><span class="block">#{{ run.pr_number }}</span><span :class="attemptSymbolClass(run)">{{ attemptSymbol(run) }}</span></button></th>
                    </tr>
                  </template>
                </thead>
                <tbody>
                  <tr v-for="row in heatmapRows" :key="row.repo">
                    <td class="sticky left-0 max-w-[14rem] truncate bg-white px-2 py-1 dark:bg-gray-800">
                      <a
                        :href="repoUrl(row.repo)"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="text-primary-600 dark:text-primary-400 hover:underline"
                        :title="row.repo"
                      >{{ row.repo }}</a>
                    </td>
                    <td v-for="cell in row.cells" :key="`${row.repo}-${cell.pr}`" class="px-0.5 py-0.5">
                      <template v-if="compactHeatmap">
                        <a
                          v-if="cell.prUrl"
                          :href="cell.prUrl"
                          target="_blank"
                          rel="noopener noreferrer"
                          class="flex h-5 min-w-[1.1rem] items-center justify-center rounded hover:ring-1 hover:ring-gray-300 dark:hover:ring-gray-500"
                          :title="cell.title"
                          :aria-label="cell.title"
                        >
                          <span class="h-4 w-5 rounded" :class="fillClass(cell)" />
                        </a>
                        <div
                          v-else
                          role="img"
                          class="flex h-5 min-w-[1.1rem] items-center justify-center"
                          :title="cell.title"
                          :aria-label="cell.title"
                        >
                          <span class="h-4 w-5 rounded" :class="fillClass(cell)" />
                        </div>
                      </template>
                      <div
                        v-else
                        class="flex h-7 w-40 items-center justify-center gap-0.5 rounded px-0.5 text-[11px] font-medium"
                        :class="cell.tint"
                        :title="cell.title"
                        :aria-label="cell.title"
                      >
                        <span
                          v-if="cell.class"
                          class="h-1.5 w-1.5 shrink-0 rounded-full"
                          :class="CLASS_BAR[cell.class]"
                        />
                        <span class="min-w-0 truncate">{{ cell.label }}</span>
                        <a
                          v-if="cell.prUrl"
                          :href="cell.prUrl"
                          target="_blank"
                          rel="noopener noreferrer"
                          class="shrink-0 opacity-70 hover:opacity-100"
                          :title="`Open the child PR for ${row.repo}`"
                          :aria-label="`Open the child PR for ${row.repo}`"
                        >
                          <svg class="h-2.5 w-2.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true">
                            <path d="M7 17 17 7M9 7h8v8" stroke-linecap="round" stroke-linejoin="round" />
                          </svg>
                        </a>
                        <span v-if="cell.key" class="shrink-0 text-gray-400 dark:text-gray-500">-</span>
                        <a
                          v-if="cell.key"
                          :href="cell.link"
                          target="_blank"
                          rel="noopener noreferrer"
                          class="shrink-0 text-[10px] leading-none underline decoration-dotted underline-offset-2 hover:text-gray-900 dark:hover:text-gray-100"
                          :title="`Open ${cell.key} in Jira`"
                        >{{ cell.key }}</a>
                        <a
                          v-else-if="cell.link"
                          :href="cell.link"
                          target="_blank"
                          rel="noopener noreferrer"
                          class="shrink-0 opacity-70 hover:opacity-100"
                          title="Open the Jira ticket"
                        >
                          <svg class="h-2.5 w-2.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true">
                            <path d="M7 17 17 7M9 7h8v8" stroke-linecap="round" stroke-linejoin="round" />
                          </svg>
                        </a>
                      </div>
                    </td>
                    <td class="px-2 py-1 text-right text-gray-600 dark:text-gray-300">{{ row.blocks }}/{{ row.seen }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          <section class="rounded-lg border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800">
            <div class="border-b border-gray-100 px-4 py-3 dark:border-gray-700">
              <h2 class="text-sm font-semibold text-gray-900 dark:text-gray-100">How the gate works</h2>
              <p class="text-xs text-gray-500 dark:text-gray-400">Live numbers from the latest run, one batch for every component.</p>
            </div>
            <div class="flex flex-wrap items-stretch gap-1.5 px-4 py-3">
              <template v-for="(stage, index) in stages" :key="stage.key">
                <div class="min-w-[8.5rem] flex-1 rounded-md bg-gray-50 px-3 py-2 dark:bg-gray-700/40">
                  <p class="text-xs font-medium text-gray-500 dark:text-gray-400">{{ stage.label }}</p>
                  <p class="mt-0.5 text-sm font-semibold text-gray-900 dark:text-gray-100">{{ stage.value }}</p>
                </div>
                <span v-if="index < stages.length - 1" class="self-center text-xs text-gray-300 dark:text-gray-600" aria-hidden="true">→</span>
              </template>
            </div>
          </section>

          <section class="rounded-lg border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800">
            <div class="border-b border-gray-100 px-4 py-3 dark:border-gray-700">
              <h2 class="text-sm font-semibold text-gray-900 dark:text-gray-100">Run rollup</h2>
            </div>
            <div class="overflow-x-auto">
              <table class="min-w-full text-sm">
                <thead class="border-b border-gray-100 text-left text-xs uppercase tracking-wide text-gray-500 dark:border-gray-700 dark:text-gray-400">
                  <tr>
                    <th class="px-4 py-2">Date</th>
                    <th class="px-4 py-2">Leader PR</th>
                    <th class="px-4 py-2">State</th>
                    <th class="px-4 py-2">Promoted</th>
                    <th class="px-4 py-2">Release</th>
                    <th class="px-4 py-2">Components</th>
                    <th class="px-4 py-2">Passed</th>
                    <th class="px-4 py-2">Failed</th>
                    <th class="px-4 py-2">Pending</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-gray-100 dark:divide-gray-700">
                  <tr v-for="run in attemptRuns" :key="run.pr_number">
                    <td class="px-4 py-2 text-gray-500 dark:text-gray-400">{{ run.date }}</td>
                    <td class="px-4 py-2 whitespace-nowrap">
                      <button
                        type="button"
                        class="font-medium text-primary-600 dark:text-primary-400 hover:underline"
                        :title="`Open the attempt view for leader PR #${run.pr_number} — ${attemptOutcomeLabel(run)}`"
                        :aria-label="`Open attempt for leader PR #${run.pr_number} — ${attemptOutcomeLabel(run)}`"
                        @click="openAttempt(run.pr_number)"
                      >#{{ run.pr_number }}</button>
                      <a
                        :href="`https://github.com/red-hat-data-services/gated-artifacts-promoter/pull/${run.pr_number}`"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="ml-1.5 text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
                        :title="`Leader PR #${run.pr_number} on GitHub`"
                        :aria-label="`Leader PR #${run.pr_number} on GitHub`"
                      >↗</a>
                    </td>
                    <td class="px-4 py-2 text-gray-600 dark:text-gray-300">{{ run.state }}</td>
                    <td class="px-4 py-2">
                      <span v-if="run.all_passed" class="text-emerald-600 dark:text-emerald-400" :title="promotedReason(run)">✓</span>
                      <span v-else-if="run.in_progress" class="text-amber-600 dark:text-amber-400" :title="promotedReason(run)">⟳</span>
                      <span v-else class="text-gray-400 dark:text-gray-500" :title="promotedReason(run)">—</span>
                    </td>
                    <td class="px-4 py-2 text-gray-600 dark:text-gray-300">{{ run.release || '—' }}</td>
                    <td class="px-4 py-2 text-gray-600 dark:text-gray-300">
                      <span v-if="run.components">{{ run.components }}</span>
                      <span
                        v-else-if="run.creator_issues"
                        class="text-orange-700 dark:text-orange-300"
                        title="The batch never produced child PRs"
                      >creation failed</span>
                      <span v-else>—</span>
                    </td>
                    <td class="px-4 py-2 text-gray-600 dark:text-gray-300">{{ run.components ? run.passed : '—' }}</td>
                    <td class="px-4 py-2 text-gray-600 dark:text-gray-300">{{ run.components ? run.failed : '—' }}</td>
                    <td class="px-4 py-2 text-gray-600 dark:text-gray-300">{{ run.components ? run.pending : '—' }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        </template>
      </div>
    </template>
  </div>
</template>
