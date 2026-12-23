<script setup>
import { computed, inject, onMounted, ref } from 'vue'
import { AlertCircleIcon, BoxIcon, FlaskConicalIcon, GitBranchIcon, RefreshCwIcon, SearchIcon } from 'lucide-vue-next'
import { useAuth } from '@shared/client/composables/useAuth'
import { formatDate, laneLabel, lanes, loadSummary, outcome, statuses, triggerRefresh } from '../composables/useComponentBuildReleaseCheck.js'

const nav = inject('moduleNav', null)
const { isAdmin } = useAuth()
const summary = ref(null)
const loading = ref(true)
const error = ref('')
const refreshing = ref(false)
const refreshMessage = ref('')
const search = ref('')
const statusFilter = ref('')
const laneFilter = ref('')
const sort = ref('status')
const rank = Object.keys(statuses)
const PANEL = 'rounded-xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800'
const CONTROL = 'rounded-lg border border-gray-300 bg-transparent px-3 py-1.5 text-sm dark:border-gray-600'
const LINK = 'font-medium text-primary-700 hover:underline dark:text-primary-300'
const MUTED = 'text-gray-500 dark:text-gray-400'
const visibleLanes = computed(() => lanes.filter((lane) => lane.id !== 'full-l2' || summary.value?.totals.fullL2 > 0))

const cards = computed(() => {
  const totals = summary.value?.totals
  return [
    { label: 'Tracked repositories', value: totals?.repos, detail: `${totals?.workflows ?? 0} workflows`, icon: GitBranchIcon, color: 'text-primary-700 bg-primary-50 dark:bg-primary-900/30 dark:text-primary-300' },
    { label: 'Build / manifests', value: totals?.build, detail: 'Repositories with build or manifest checks', icon: BoxIcon, color: 'text-indigo-700 bg-indigo-50 dark:bg-indigo-900/30 dark:text-indigo-300' },
    { label: 'Deploy / reconcile', value: totals?.runtime, detail: 'Repositories with deployment or reconciliation checks', icon: FlaskConicalIcon, color: 'text-emerald-700 bg-emerald-50 dark:bg-emerald-900/30 dark:text-emerald-300' },
    { label: 'Repos failing', value: totals?.failing, detail: 'Repositories with a failing check in their latest results', icon: AlertCircleIcon, color: 'text-red-700 bg-red-50 dark:bg-red-900/30 dark:text-red-300' }
  ]
})
const repos = computed(() => {
  const query = search.value.trim().toLowerCase()
  const status = (repo) => laneFilter.value ? repo.lanes[laneFilter.value].status : repo.status
  return [...(summary.value?.repos || [])]
    .filter((repo) => (!query || repo.repo.toLowerCase().includes(query)) &&
      (!laneFilter.value || repo.coverage.includes(laneFilter.value)) && (!statusFilter.value || status(repo) === statusFilter.value))
    .sort((a, b) => {
      if (sort.value === 'name') return a.repo.localeCompare(b.repo)
      if (sort.value === 'recent') return (Date.parse(b.latestActivityAt) || 0) - (Date.parse(a.latestActivityAt) || 0)
      return rank.indexOf(status(a)) - rank.indexOf(status(b)) || a.repo.localeCompare(b.repo)
    })
})

function openRepo(key) {
  nav?.navigateTo?.('component-build-release-check-detail', { repo: key })
}

async function load() {
  error.value = ''
  try {
    summary.value = await loadSummary()
  } catch (err) {
    error.value = err.message || 'Could not load component build release checks.'
  } finally {
    loading.value = false
  }
}

async function refresh() {
  refreshing.value = true
  refreshMessage.value = ''
  try {
    const result = await triggerRefresh()
    refreshMessage.value = result.message || 'Refresh complete.'
  } catch (err) {
    refreshMessage.value = err.message || 'Refresh failed.'
  } finally {
    await load()
    refreshing.value = false
  }
}

onMounted(load)
</script>

<template>
  <section class="mx-auto max-w-7xl space-y-5" aria-labelledby="component-checks-title">
    <header class="flex flex-wrap items-start justify-between gap-4">
      <div>
        <p class="mb-1 text-xs font-semibold uppercase tracking-wide text-primary-700 dark:text-primary-300">System Health / L2 validation</p>
        <h1 id="component-checks-title" class="text-2xl font-semibold text-gray-900 dark:text-gray-100">Component build release checks</h1>
        <p class="mt-1 max-w-3xl text-sm" :class="MUTED">
          Pull request validation for Red Hat OpenShift AI (RHOAI) components. Build and manifest checks are shown separately from checks that exercise the deployed component.
        </p>
      </div>
      <div class="flex flex-wrap items-center gap-3">
        <p v-if="summary?.lastSyncedAt" class="text-xs" :class="MUTED">
          Synced <time :datetime="summary.lastSyncedAt">{{ formatDate(summary.lastSyncedAt) }}</time>
        </p>
        <button v-if="isAdmin" type="button" :disabled="loading || refreshing" :class="CONTROL"
          class="inline-flex items-center gap-2 disabled:opacity-50"
          @click="refresh">
          <RefreshCwIcon :size="14" :class="refreshing ? 'animate-spin' : ''" />
          {{ refreshing ? 'Refreshing…' : 'Refresh' }}
        </button>
      </div>
    </header>

    <p v-if="refreshMessage" role="status" class="text-sm text-gray-600 dark:text-gray-300">{{ refreshMessage }}</p>
    <p v-if="error" role="alert" class="rounded-lg bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">{{ error }}</p>
    <p v-if="loading" role="status" class="text-sm text-gray-600 dark:text-gray-300">Loading check results…</p>

    <template v-if="summary">
      <p v-if="summary.lastError" role="alert" class="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200">
        {{ summary.lastSyncedAt ? 'Showing the last successful snapshot.' : 'GitHub evidence could not be loaded.' }} {{ summary.lastError.message }}
      </p>
      <div class="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Component check overview metrics">
        <div v-for="card in cards" :key="card.label" :class="PANEL" class="flex flex-col gap-2 p-4 sm:p-5">
          <div class="flex items-center gap-2.5">
            <div class="grid size-8 shrink-0 place-items-center rounded-lg" :class="card.color"><component :is="card.icon" :size="17" /></div>
            <h2 class="text-xs font-semibold uppercase tracking-wide" :class="MUTED">{{ card.label }}</h2>
          </div>
          <p class="text-2xl font-semibold tabular-nums text-gray-900 dark:text-gray-100">{{ summary.lastSyncedAt ? card.value : '—' }}</p>
          <p class="text-xs" :class="MUTED">{{ card.detail }}</p>
        </div>
      </div>

      <section v-if="summary.recentFailures.length" aria-label="Recent failed checks" class="rounded-xl border border-red-200 bg-red-50/70 px-4 py-3 text-sm dark:border-red-900 dark:bg-red-950/20">
        <h2 class="mb-1.5 flex items-center gap-2 font-semibold text-red-900 dark:text-red-300"><AlertCircleIcon :size="16" /> Recent failed checks</h2>
        <p class="mb-2 text-xs" :class="MUTED">Open a failed check to see its GitHub Actions logs.</p>
        <ul class="divide-y divide-red-200/70 dark:divide-red-900/70">
          <li v-for="(failure, i) in summary.recentFailures" :key="i" class="flex flex-wrap items-baseline gap-x-2 gap-y-1 py-2">
            <button :class="LINK" type="button" @click="openRepo(failure.repoKey)">{{ failure.repo }}</button>
            <span class="text-xs" :class="MUTED">· {{ laneLabel(failure.lane) }}</span>
            <a :href="failure.url" target="_blank" rel="noopener noreferrer" class="text-red-800 underline dark:text-red-300">{{ failure.check }} ↗</a>
            <time :datetime="failure.date" class="ml-auto text-xs" :class="MUTED">{{ formatDate(failure.date) }}</time>
          </li>
        </ul>
      </section>

      <section v-if="summary.repos.length" aria-label="Repositories" :class="PANEL">
        <div class="flex flex-wrap items-center gap-2 border-b border-gray-200 p-3 dark:border-gray-700">
          <label class="relative">
            <span class="sr-only">Search repositories</span>
            <SearchIcon :size="14" class="pointer-events-none absolute left-2 top-2.5" :class="MUTED" />
            <input v-model="search" type="search" placeholder="Search repositories…" :class="CONTROL" class="pl-7" />
          </label>
          <select v-model="statusFilter" aria-label="Status" :class="CONTROL">
            <option value="">All statuses</option><option v-for="(item, id) in statuses" :key="id" :value="id">{{ item.label }}</option>
          </select>
          <select v-model="laneFilter" aria-label="Coverage" :class="CONTROL">
            <option value="">All coverage</option><option v-for="lane in visibleLanes" :key="lane.id" :value="lane.id">{{ lane.label }}</option>
          </select>
          <select v-model="sort" aria-label="Sort repositories" :class="CONTROL">
            <option value="status">Needs attention</option><option value="recent">Latest activity</option><option value="name">Repository A–Z</option>
          </select>
          <span class="ml-auto text-xs" :class="MUTED">{{ repos.length }} of {{ summary.repos.length }} repositories</span>
        </div>
        <div class="overflow-x-auto">
          <table class="w-full min-w-[760px] text-left text-sm">
            <thead class="border-b border-gray-200 bg-gray-50/80 text-xs dark:border-gray-700 dark:bg-gray-900/40" :class="MUTED">
              <tr><th scope="col" class="px-4 py-3">Repository</th><th v-for="lane in visibleLanes" :key="lane.id" scope="col" class="px-3 py-3">{{ lane.label }}</th><th scope="col" class="px-3 py-3">Latest PR run</th></tr>
            </thead>
            <tbody class="divide-y divide-gray-100 dark:divide-gray-700">
              <tr v-for="repo in repos" :key="repo.key" class="hover:bg-gray-50 dark:hover:bg-gray-900/30">
                <th scope="row" class="px-4 py-3">
                  <button type="button" :class="LINK" @click="openRepo(repo.key)">{{ repo.repo.split('/')[1] }}</button>
                  <span class="mt-0.5 block text-xs font-normal" :class="MUTED">{{ repo.repo.split('/')[0] }} · {{ repo.workflowCount }} workflow{{ repo.workflowCount === 1 ? '' : 's' }}{{ repo.prOnly ? ' · PR-only definition' : '' }}</span>
                </th>
                <td v-for="lane in visibleLanes" :key="lane.id" class="px-3 py-3 align-top">
                  <span class="whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold" :class="outcome(repo.lanes[lane.id].status).className">{{ outcome(repo.lanes[lane.id].status).label }}</span>
                  <template v-if="repo.lanes[lane.id].trend.length">
                    <div class="mt-1.5 flex gap-0.5" :aria-label="`${lane.label} recent runs, newest first`">
                      <a v-for="run in repo.lanes[lane.id].trend" :key="run.id" :href="run.url" target="_blank" rel="noopener noreferrer"
                        :title="`${outcome(run.status).label} · run ${run.id}`" class="h-2 w-2 rounded-sm" :class="outcome(run.status).dot">
                        <span class="sr-only">Run {{ run.id }}: {{ outcome(run.status).label }}</span>
                      </a>
                    </div>
                    <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">{{ repo.lanes[lane.id].passed }} passed / {{ repo.lanes[lane.id].failed }} failed</p>
                  </template>
                </td>
                <td class="whitespace-nowrap px-3 py-3 text-xs" :class="MUTED">{{ formatDate(repo.latestActivityAt) }}</td>
              </tr>
              <tr v-if="!repos.length"><td :colspan="visibleLanes.length + 2" class="p-8 text-center" :class="MUTED">No repositories match these filters.</td></tr>
            </tbody>
          </table>
        </div>
        <p v-if="summary.lastSyncedAt" class="border-t border-gray-200 px-4 py-3 text-xs dark:border-gray-700" :class="MUTED">
          Up to {{ summary.historyLimit }} recent PR runs per workflow, latest attempt only. The overall workflow status is not counted as a check result.
        </p>
      </section>
      <div v-else :class="PANEL" class="p-10 text-center">
        <GitBranchIcon :size="26" class="mx-auto mb-3" :class="MUTED" />
        <p class="font-semibold">{{ !summary.lastSyncedAt ? 'No GitHub Actions results have been synced yet.' : 'No tracked workflows found.' }}</p>
        <p v-if="!summary.lastSyncedAt" class="mt-1 text-sm" :class="MUTED">Repositories appear after a successful GitHub refresh.</p>
      </div>
    </template>
  </section>
</template>
