<script setup>
import { computed, inject, onMounted, ref } from 'vue'
import { ActivityIcon, AlertCircleIcon, GitBranchIcon, GitPullRequestIcon, RefreshCwIcon, SearchIcon, ShieldCheckIcon } from 'lucide-vue-next'
import { useAuth } from '@shared/client/composables/useAuth'
import { useKubeLinter, LANES, STATUS, SCANNING, PANEL, CONTROL, LINK, MUTED, countLabel, formatDate, runUrl, jobUrl } from '../composables/useKubeLinter.js'

const nav = inject('moduleNav', null)
const { isAdmin } = useAuth()
const { summary, loading, error, refreshing, refreshResult, load, refresh } = useKubeLinter()
const lane = ref(nav?.params?.value?.lane === 'pull_request' ? 'pull_request' : 'push')
const search = ref('')
const statusFilter = ref('')
const evidenceFilter = ref('')
const sort = ref('status')
const active = computed(() => summary.value?.lanes[lane.value])
const rows = computed(() => {
  const query = search.value.trim().toLowerCase()
  return (active.value?.repos || []).filter(repo => (!statusFilter.value || repo.status === statusFilter.value) &&
    (!evidenceFilter.value || repo.evidence[evidenceFilter.value] > 0) &&
    `${summary.value.org}/${repo.name}`.toLowerCase().includes(query)).sort((a, b) => {
    if (sort.value === 'name') return a.name.localeCompare(b.name)
    if (sort.value === 'recent') return (Date.parse(b.latestActivity?.updatedAt) || 0) - (Date.parse(a.latestActivity?.updatedAt) || 0)
    return 0 // Keep the server's triage order.
  })
})
const cards = computed(() => active.value ? [
  { label: 'Tracked inventory', value: summary.value.inventory.repoCount, icon: GitBranchIcon, klass: 'text-primary-700 bg-primary-50 dark:bg-primary-900/30 dark:text-primary-300', hint: `${countLabel(summary.value.inventory.workflowCount, 'unique workflow')} across both lanes` },
  { label: 'Repos passing', value: `${active.value.statuses.succeeded} / ${active.value.repos.length}`, icon: ActivityIcon, klass: 'text-emerald-700 bg-emerald-50 dark:bg-emerald-900/30 dark:text-emerald-300', hint: `${countLabel(active.value.workflowCount, 'workflow')} · ${countLabel(active.value.runCount, 'recent run')} in this lane` },
  { label: 'Repos failing', value: `${active.value.statuses.failed} / ${active.value.repos.length}`, icon: AlertCircleIcon, klass: 'text-red-700 bg-red-50 dark:bg-red-900/30 dark:text-red-300', hint: `${active.value.statuses.pending} in flight · ${active.value.statuses.neutral} neutral · ${active.value.statuses.unavailable} unavailable · ${active.value.statuses['no-runs']} no runs` },
  { label: 'Confirmed SARIF evidence', value: `${active.value.evidence.confirmed} / ${active.value.workflowCount}`, icon: ShieldCheckIcon, klass: 'text-indigo-700 bg-indigo-50 dark:bg-indigo-900/30 dark:text-indigo-300', hint: `${active.value.uploaded} of ${countLabel(active.value.completed, 'latest completed run')} reported an upload` }
] : [])

function openRepo(key) {
  nav?.navigateTo?.('kube-linter-detail', { repo: key, lane: lane.value })
}

function switchLane(key) {
  lane.value = key
  statusFilter.value = ''
  evidenceFilter.value = ''
}

onMounted(load)
</script>

<template>
  <section class="mx-auto max-w-7xl space-y-5" aria-labelledby="kube-linter-title">
    <header class="flex flex-wrap items-start justify-between gap-3">
      <div>
        <p class="mb-1 text-xs font-semibold uppercase tracking-wide text-primary-700 dark:text-primary-300">System Health / L1 guardrail</p>
        <h1 id="kube-linter-title" class="text-2xl font-semibold text-gray-900 dark:text-gray-100">Kube-linter</h1>
        <p class="mt-1 max-w-3xl text-sm" :class="MUTED">
          Kubernetes manifest lint results across public {{ summary?.org || 'opendatahub-io' }} workflows. A passing step may still report findings; it does not establish enforcement.
          <a :class="LINK" href="https://github.com/red-hat-data-services/rhoai-guardrail-skills/tree/main/.agents/skills/rhai-kube-linter">Upstream guide</a>
        </p>
      </div>
      <div class="flex flex-wrap items-center gap-3">
        <p v-if="summary?.lastSyncedAt" class="text-xs" :class="MUTED">Synced {{ formatDate(summary.lastSyncedAt) }}</p>
        <button v-if="isAdmin" type="button" :disabled="loading || refreshing" :class="CONTROL" class="inline-flex items-center gap-2 disabled:opacity-50" @click="refresh">
          <RefreshCwIcon :size="14" :class="{ 'animate-spin': refreshing }" />{{ refreshing ? 'Refreshing…' : 'Refresh' }}
        </button>
      </div>
    </header>

    <p v-if="refreshResult?.status === 'cooldown'" role="status" class="text-sm" :class="MUTED">Try refreshing again in {{ refreshResult.retryAfter }} seconds.</p>
    <p v-else-if="refreshResult?.message && refreshResult.message !== summary?.lastRefresh?.message" role="status" class="text-sm" :class="MUTED">{{ refreshResult.message }}</p>
    <p v-if="summary?.lastRefresh?.status === 'error'" role="status" class="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
      {{ summary.lastRefresh.message }}. {{ summary.lastSyncedAt ? 'Showing the last successful data.' : 'No data has been collected yet.' }}
    </p>
    <p v-if="loading && !summary" role="status" class="p-6 text-sm" :class="MUTED">Loading kube-linter results…</p>
    <p v-if="error" role="alert" class="rounded-lg bg-red-50 p-3 text-sm text-red-800 dark:bg-red-900/20 dark:text-red-300">{{ error }} <button type="button" class="underline" @click="load">Retry</button></p>

    <template v-if="active">
      <div :class="PANEL" class="flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3">
        <div class="inline-flex flex-wrap gap-1 rounded-lg bg-gray-100 p-1 dark:bg-gray-900/50" role="group" aria-label="Run scope">
          <button v-for="(label, key) in LANES" :key="key" type="button" :aria-pressed="lane === key" class="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium" :class="lane === key ? 'bg-white text-gray-900 shadow-sm dark:bg-gray-700 dark:text-gray-100' : MUTED" @click="switchLane(key)">
            <component :is="key === 'push' ? GitBranchIcon : GitPullRequestIcon" :size="15" />{{ label }} <span class="text-xs" :class="MUTED">{{ summary.lanes[key].repos.length }}</span>
          </button>
        </div>
        <p class="text-xs" :class="MUTED">{{ lane === 'push' ? 'Push runs on each repository’s default branch.' : 'Pull request runs only, all targets visible to the workflow.' }} Up to {{ summary.historyLimit }} runs per workflow in {{ summary.historyDays }} days. Lanes are not combined.</p>
      </div>

      <div class="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Kube-linter overview metrics">
        <div v-for="card in cards" :key="card.label" :class="PANEL" class="flex flex-col gap-2 p-4 sm:p-5">
          <div class="flex items-center gap-2.5">
            <div class="grid size-8 shrink-0 place-items-center rounded-lg" :class="card.klass"><component :is="card.icon" :size="17" /></div>
            <h2 class="text-xs font-semibold uppercase tracking-wide" :class="MUTED">{{ card.label }}</h2>
          </div>
          <p class="text-2xl font-semibold tabular-nums text-gray-900 dark:text-gray-100">{{ card.value }}</p>
          <p class="text-xs" :class="MUTED">{{ card.hint }}</p>
        </div>
      </div>

      <div v-if="active.recentFailures.length" class="rounded-xl border border-red-200 bg-red-50/70 px-4 py-3 text-sm dark:border-red-900 dark:bg-red-950/20">
        <h2 class="mb-1.5 flex items-center gap-2 font-semibold text-red-900 dark:text-red-300"><AlertCircleIcon :size="16" /> Recent lint failures</h2>
        <p class="mb-2 text-xs" :class="MUTED">Latest observed failure per workflow, including recovered workflows. Open the failed job to see its diagnostic output.</p>
        <ul class="divide-y divide-red-200/70 dark:divide-red-900/70">
          <li v-for="failure in active.recentFailures" :key="failure.id" class="flex flex-wrap items-baseline gap-x-2 gap-y-1 py-2">
            <button type="button" :class="LINK" @click="openRepo(failure.key)">{{ failure.repo }}</button>
            <span class="text-gray-700 dark:text-gray-300">· {{ failure.workflow }}</span>
            <a v-if="failure.checks[0]" :href="jobUrl(summary.org, failure.repo, failure, failure.checks[0])" class="text-red-800 underline dark:text-red-300">{{ failure.checks[0].job }}</a>
            <span v-if="failure.checks.length > 1" class="text-xs" :class="MUTED">+ more failed steps</span>
            <a :href="runUrl(summary.org, failure.repo, failure)" class="ml-auto text-xs" :class="LINK">Run {{ failure.number ? `#${failure.number}` : 'logs' }} · {{ formatDate(failure.updatedAt) }}</a>
          </li>
        </ul>
      </div>

      <div v-if="active.repos.length" :class="PANEL">
        <div class="flex flex-wrap items-center gap-2 border-b border-gray-200 p-3 dark:border-gray-700">
          <label class="relative">
            <span class="sr-only">Search repositories</span><SearchIcon :size="14" class="pointer-events-none absolute left-2 top-2.5" :class="MUTED" />
            <input v-model="search" type="search" placeholder="Search repositories…" :class="CONTROL" class="pl-7" />
          </label>
          <select v-model="statusFilter" aria-label="Filter by lint status" :class="CONTROL"><option value="">All statuses</option><option v-for="(item, key) in STATUS" :key="key" :value="key">{{ item.label }}</option></select>
          <select v-model="evidenceFilter" aria-label="Filter by SARIF evidence" :class="CONTROL"><option value="">All evidence states</option><option v-for="(label, key) in SCANNING" :key="key" :value="key">{{ label }}</option></select>
          <select v-model="sort" aria-label="Sort repositories" :class="CONTROL"><option value="status">Needs attention</option><option value="recent">Latest activity</option><option value="name">Repository A–Z</option></select>
          <span class="ml-auto text-xs" :class="MUTED">{{ rows.length }} of {{ countLabel(active.repos.length, 'repository', 'repositories') }} in this lane</span>
        </div>
        <div class="overflow-x-auto">
          <table class="w-full text-left text-sm">
            <thead class="border-b border-gray-200 bg-gray-50/80 text-xs dark:border-gray-700 dark:bg-gray-900/40" :class="MUTED"><tr><th scope="col" class="px-4 py-3">Repository</th><th scope="col" class="px-3 py-3">Latest lint status</th><th scope="col" class="px-3 py-3">Workflows</th><th scope="col" class="px-3 py-3">SARIF evidence</th><th scope="col" class="px-3 py-3">Latest activity</th><th scope="col" class="px-3 py-3">Last lint result</th></tr></thead>
            <tbody class="divide-y divide-gray-100 dark:divide-gray-700">
              <tr v-for="repo in rows" :key="repo.key" class="hover:bg-gray-50 dark:hover:bg-gray-900/30">
                <th scope="row" class="px-4 py-3"><button type="button" :class="LINK" @click="openRepo(repo.key)">{{ repo.name }}</button><span class="mt-0.5 block text-xs font-normal" :class="MUTED">{{ summary.org }} · {{ repo.branch }}</span></th>
                <td class="px-3 py-3"><span class="whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-semibold" :class="STATUS[repo.status].badge">{{ STATUS[repo.status].label }}</span></td>
                <td class="px-3 py-3 tabular-nums">{{ repo.workflowCount }}<span class="block text-xs" :class="MUTED">{{ countLabel(repo.runCount, 'run') }}</span></td>
                <td class="px-3 py-3 text-xs">
                  <p v-if="repo.evidence.confirmed" class="font-medium text-indigo-700 dark:text-indigo-300">{{ repo.evidence.confirmed }} confirmed</p>
                  <p v-for="key in ['access-unavailable', 'query-unavailable', 'not-confirmed', 'no-upload-step'].filter(key => repo.evidence[key])" :key="key" :class="MUTED">{{ repo.evidence[key] }} · {{ SCANNING[key] }}</p>
                  <p v-if="repo.uploaded" :class="MUTED">{{ repo.uploaded }} latest {{ repo.uploaded === 1 ? 'upload' : 'uploads' }} reported</p>
                </td>
                <td class="whitespace-nowrap px-3 py-3 text-xs" :class="MUTED"><a v-if="repo.latestActivity" :href="runUrl(summary.org, repo.name, repo.latestActivity)" :class="LINK">{{ formatDate(repo.latestActivity.updatedAt) }}</a><span v-else>—</span></td>
                <td class="whitespace-nowrap px-3 py-3 text-xs" :class="MUTED"><template v-if="repo.lastResult"><span class="font-medium">{{ STATUS[repo.lastResult.status].label }}</span><span class="block">{{ formatDate(repo.lastResult.updatedAt) }}</span></template><span v-else>—</span></td>
              </tr>
              <tr v-if="!rows.length"><td colspan="6" class="p-8 text-center" :class="MUTED">No repositories match your filters.</td></tr>
            </tbody>
          </table>
        </div>
      </div>
      <div v-else :class="PANEL" class="p-10 text-center">
        <GitBranchIcon :size="26" :class="MUTED" class="mx-auto mb-3" />
        <p class="font-semibold">{{ !summary.lastSyncedAt ? 'No kube-linter data has been collected yet.' : 'No tracked workflows in this lane.' }}</p>
        <p class="mt-1 text-sm" :class="MUTED">{{ !summary.lastSyncedAt ? 'The dashboard fills after a successful GitHub refresh. Demo mode does not fetch live data.' : 'Switch scope to review evidence from the other run lane.' }}</p>
      </div>
      <p v-if="summary.discoveryAt" class="text-xs" :class="MUTED">Workflow inventory checked {{ formatDate(summary.discoveryAt) }}. A confirmed analysis is evidence for a workflow and lane, not verified attribution to its latest run.</p>
    </template>
  </section>
</template>
