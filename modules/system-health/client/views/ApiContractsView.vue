<script setup>
import { computed, inject, onMounted, ref } from 'vue'
import {
  CheckCircle2Icon,
  XCircleIcon,
  AlertTriangleIcon,
  GitBranchIcon,
  RefreshCwIcon,
  SearchIcon
} from 'lucide-vue-next'
import { useAuth } from '@shared/client/composables/useAuth'
import {
  useApiContracts,
  formatRelativeTime,
  formatDate,
  statusLabel,
  statusBadgeClass,
  kindLabel,
  kindChipClass
} from '../composables/useApiContracts.js'

const nav = inject('moduleNav', null)
const { isAdmin } = useAuth()
const {
  summary, totals, repos, recentFailures,
  loading, error, refreshing, refreshResult,
  loadSummary, refresh
} = useApiContracts()

const searchQuery = ref('')
const statusFilter = ref('')
const kindFilter = ref('')

const statusOptions = [
  { value: '', label: 'All statuses' },
  { value: 'pass', label: 'Passing' },
  { value: 'fail', label: 'Failing' },
  { value: 'pending', label: 'Pending' },
  { value: 'neutral', label: 'Neutral' },
  { value: 'no-runs', label: 'No runs' }
]

const kindOptions = [
  { value: '', label: 'All contract types' },
  { value: 'openapi', label: 'OpenAPI' },
  { value: 'crd', label: 'CRD' },
  { value: 'manifest', label: 'Manifest' },
  { value: 'consumer', label: 'Consumer' }
]

const filteredRepos = computed(() => {
  let list = repos.value
  if (searchQuery.value) {
    const query = searchQuery.value.toLowerCase()
    list = list.filter((repo) => repo.repo.toLowerCase().includes(query))
  }
  if (statusFilter.value) {
    list = list.filter((repo) => repo.status === statusFilter.value)
  }
  if (kindFilter.value) {
    list = list.filter((repo) => (repo.kinds || []).includes(kindFilter.value))
  }
  return list
})

const passPercent = computed(() => {
  const total = totals.value.repoCount || 0
  if (!total) return 0
  return Math.round(((totals.value.passingRepos || 0) / total) * 100)
})

onMounted(() => { loadSummary() })

function viewRepoDetail(repoId) {
  nav?.navigateTo?.('api-contract-detail', { repo: repoId })
}

function openFailure(failure) {
  if (failure.repoId) {
    nav?.navigateTo?.('api-contract-detail', { repo: failure.repoId })
  }
}
</script>

<template>
  <div class="max-w-6xl space-y-6">
    <div class="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
      <div>
        <h1 class="text-xl font-semibold text-gray-900 dark:text-gray-100">API contracts</h1>
        <p class="text-sm text-gray-500 dark:text-gray-400 mt-1 max-w-3xl">
          Compatibility check results for component repositories onboarded to
          <span class="font-medium text-gray-600 dark:text-gray-300">red-hat-data-services/api-contract-tests</span>.
          Provider checks compare OpenAPI documents, CRDs and manifests against a pinned baseline;
          consumer checks exercise the BFF contract. Breaking findings are counted separately from
          schema-validation notes.
        </p>
      </div>
      <div class="flex items-center gap-3 shrink-0">
        <p v-if="summary?.lastSyncedAt" class="text-xs text-gray-400 dark:text-gray-500">
          Updated {{ formatRelativeTime(summary.lastSyncedAt) }}
        </p>
        <button
          v-if="isAdmin"
          type="button"
          class="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-50"
          :disabled="refreshing"
          @click="refresh"
        >
          <RefreshCwIcon :size="14" :class="refreshing ? 'animate-spin' : ''" />
          {{ refreshing ? 'Refreshing…' : 'Refresh' }}
        </button>
      </div>
    </div>

    <div
      v-if="refreshResult && refreshResult.status !== 'success'"
      role="status"
      class="rounded-lg border border-amber-200 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/20 px-4 py-2 text-sm text-amber-800 dark:text-amber-200"
    >
      Refresh {{ refreshResult.status }}<span v-if="refreshResult.message">: {{ refreshResult.message }}</span>
      <span v-if="refreshResult.retryAfter"> — retry in {{ refreshResult.retryAfter }}s</span>
    </div>

    <div v-if="loading" class="grid grid-cols-2 lg:grid-cols-4 gap-4">
      <div v-for="i in 4" :key="i" class="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-100 dark:border-gray-700/60 p-5">
        <div class="animate-pulse">
          <div class="flex items-center gap-3 mb-3">
            <div class="h-8 w-8 bg-gray-200 dark:bg-gray-700 rounded-lg" />
            <div class="h-3.5 w-24 bg-gray-200 dark:bg-gray-700 rounded" />
          </div>
          <div class="h-7 w-20 bg-gray-200 dark:bg-gray-700 rounded mb-2" />
          <div class="h-2 w-full bg-gray-200 dark:bg-gray-700 rounded-full" />
        </div>
      </div>
    </div>

    <div v-else-if="error" class="bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 rounded-lg p-4 text-red-700 dark:text-red-400 text-sm">
      {{ error }}
      <button type="button" class="ml-2 underline" @click="loadSummary">Retry</button>
    </div>

    <template v-else-if="summary">
      <p
        v-if="summary.discovery?.cache === 'stale'"
        class="rounded-lg border border-amber-200 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/20 px-4 py-2 text-sm text-amber-800 dark:text-amber-200"
      >
        GitHub workflow discovery could not be completed. Showing the last known repository list.
      </p>
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div class="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-100 dark:border-gray-700/60 p-5">
          <div class="flex items-center gap-3 mb-2">
            <div class="h-8 w-8 rounded-lg bg-primary-50 dark:bg-primary-500/10 flex items-center justify-center">
              <GitBranchIcon :size="16" class="text-primary-600 dark:text-primary-400" />
            </div>
            <span class="text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">Repositories</span>
          </div>
          <p class="text-2xl font-semibold text-gray-900 dark:text-gray-100">{{ totals.repoCount || 0 }}</p>
          <p class="text-xs text-gray-400 dark:text-gray-500 mt-1">
            {{ totals.workflowCount || 0 }} contract workflows
          </p>
        </div>

        <div class="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-100 dark:border-gray-700/60 p-5">
          <div class="flex items-center gap-3 mb-2">
            <div class="h-8 w-8 rounded-lg bg-green-50 dark:bg-green-500/10 flex items-center justify-center">
              <CheckCircle2Icon :size="16" class="text-green-600 dark:text-green-400" />
            </div>
            <span class="text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">Passing</span>
          </div>
          <p class="text-2xl font-semibold text-gray-900 dark:text-gray-100">{{ totals.passingRepos || 0 }}</p>
          <div class="mt-2 h-1.5 w-full bg-gray-100 dark:bg-gray-700 rounded-full overflow-hidden">
            <div class="h-full bg-green-500 rounded-full" :style="{ width: passPercent + '%' }" />
          </div>
          <p class="text-xs text-gray-400 dark:text-gray-500 mt-1">{{ passPercent }}% of onboarded repos</p>
        </div>

        <div class="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-100 dark:border-gray-700/60 p-5">
          <div class="flex items-center gap-3 mb-2">
            <div class="h-8 w-8 rounded-lg bg-red-50 dark:bg-red-500/10 flex items-center justify-center">
              <XCircleIcon :size="16" class="text-red-600 dark:text-red-400" />
            </div>
            <span class="text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">Failing</span>
          </div>
          <p class="text-2xl font-semibold" :class="(totals.failingRepos || 0) > 0 ? 'text-red-600 dark:text-red-400' : 'text-gray-900 dark:text-gray-100'">
            {{ totals.failingRepos || 0 }}
          </p>
          <p class="text-xs text-gray-400 dark:text-gray-500 mt-1">
            {{ totals.pendingRepos || 0 }} pending · {{ totals.noRunRepos || 0 }} without runs
          </p>
        </div>

        <div class="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-100 dark:border-gray-700/60 p-5">
          <div class="flex items-center gap-3 mb-2">
            <div class="h-8 w-8 rounded-lg bg-amber-50 dark:bg-amber-500/10 flex items-center justify-center">
              <AlertTriangleIcon :size="16" class="text-amber-600 dark:text-amber-400" />
            </div>
            <span class="text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">Breaking findings</span>
          </div>
          <p class="text-2xl font-semibold" :class="(totals.breakingFindings || 0) > 0 ? 'text-red-600 dark:text-red-400' : 'text-gray-900 dark:text-gray-100'">
            {{ totals.breakingFindings || 0 }}
          </p>
          <p class="text-xs text-gray-400 dark:text-gray-500 mt-1">
            {{ totals.contractReports || 0 }} reports · {{ totals.validationFindings || 0 }} validation notes
          </p>
        </div>
      </div>

      <div v-if="recentFailures.length" class="rounded-xl border border-red-200 dark:border-red-500/30 bg-red-50/60 dark:bg-red-500/5 p-4">
        <h2 class="text-sm font-semibold text-red-800 dark:text-red-300 mb-2">Needs attention</h2>
        <ul class="space-y-1.5">
          <li v-for="failure in recentFailures" :key="failure.repo + failure.workflowName" class="text-sm">
            <button type="button" class="text-left hover:underline" @click="openFailure(failure)">
              <span class="font-medium text-red-900 dark:text-red-200">{{ failure.repo }}</span>
              <span class="text-red-700 dark:text-red-300"> — {{ failure.workflowName }}: {{ failure.reason }}</span>
              <a
                v-if="failure.run?.url"
                :href="failure.run.url"
                target="_blank"
                rel="noopener noreferrer"
                class="ml-1 text-xs text-red-600 dark:text-red-400 underline"
                @click.stop
              >run #{{ failure.run.number }}</a>
            </button>
          </li>
        </ul>
      </div>

      <div class="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700">
        <div class="flex flex-wrap gap-3 items-center px-4 py-3 border-b border-gray-200 dark:border-gray-700">
          <div class="relative">
            <SearchIcon :size="14" class="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 dark:text-gray-500" />
            <input
              v-model="searchQuery"
              type="text"
              placeholder="Search repositories..."
              class="bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 rounded-md pl-8 pr-3 py-1.5 text-sm text-gray-900 dark:text-gray-100 placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:border-primary-500 focus:ring-1 focus:ring-primary-500 w-56"
            />
          </div>
          <select
            v-model="statusFilter"
            class="bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 rounded-md px-3 py-1.5 text-sm text-gray-900 dark:text-gray-100 focus:outline-none focus:border-primary-500 focus:ring-1 focus:ring-primary-500"
          >
            <option v-for="option in statusOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
          </select>
          <select
            v-model="kindFilter"
            class="bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 rounded-md px-3 py-1.5 text-sm text-gray-900 dark:text-gray-100 focus:outline-none focus:border-primary-500 focus:ring-1 focus:ring-primary-500"
          >
            <option v-for="option in kindOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
          </select>
          <span class="ml-auto text-xs text-gray-400 dark:text-gray-500">
            {{ filteredRepos.length }} of {{ repos.length }} repos
          </span>
        </div>

        <div class="overflow-x-auto">
          <table class="w-full text-sm">
            <thead>
              <tr class="border-b border-gray-200 dark:border-gray-700">
                <th class="px-4 py-2.5 text-left text-gray-500 dark:text-gray-400 font-medium">Repository</th>
                <th class="px-3 py-2.5 text-left text-gray-500 dark:text-gray-400 font-medium">Status</th>
                <th class="px-3 py-2.5 text-center text-gray-500 dark:text-gray-400 font-medium">Checks</th>
                <th class="px-3 py-2.5 text-left text-gray-500 dark:text-gray-400 font-medium">Contracts</th>
                <th class="px-3 py-2.5 text-center text-gray-500 dark:text-gray-400 font-medium">Breaking</th>
                <th class="px-3 py-2.5 text-right text-gray-500 dark:text-gray-400 font-medium">Latest result</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="repo in filteredRepos"
                :key="repo.id"
                class="border-b border-gray-100 dark:border-gray-800 hover:bg-gray-50 dark:hover:bg-gray-800/50 cursor-pointer transition-colors"
                @click="viewRepoDetail(repo.id)"
              >
                <td class="px-4 py-2.5">
                  <div class="flex items-center gap-2">
                    <button type="button" class="text-left font-medium text-primary-700 hover:underline dark:text-primary-300" @click.stop="viewRepoDetail(repo.id)">{{ repo.name }}</button>
                    <span v-if="repo.stale" class="text-[10px] uppercase tracking-wide text-amber-600 dark:text-amber-400">cached</span>
                  </div>
                  <div class="text-xs text-gray-400 dark:text-gray-500">{{ repo.repo.split('/')[0] }}</div>
                </td>
                <td class="px-3 py-2.5">
                  <span class="inline-block px-2 py-0.5 rounded border text-xs font-medium" :class="statusBadgeClass(repo.status)">
                    {{ statusLabel(repo.status) }}
                  </span>
                </td>
                <td class="px-3 py-2.5 text-center">
                  <span :class="repo.failedChecks > 0 ? 'font-semibold text-red-600 dark:text-red-400' : 'text-gray-700 dark:text-gray-300'">
                    {{ repo.passedChecks }}/{{ repo.checkCount }}
                  </span>
                </td>
                <td class="px-3 py-2.5">
                  <div class="flex flex-wrap gap-1">
                    <span
                      v-for="kind in repo.kinds"
                      :key="kind"
                      class="inline-block px-1.5 py-0.5 rounded border text-[11px] font-medium"
                      :class="kindChipClass(kind)"
                    >{{ kindLabel(kind) }}</span>
                    <span v-if="!repo.kinds?.length" class="text-xs text-gray-400 dark:text-gray-500">—</span>
                  </div>
                </td>
                <td class="px-3 py-2.5 text-center">
                  <span :class="repo.breakingFindings > 0 ? 'font-semibold text-red-600 dark:text-red-400' : 'text-gray-700 dark:text-gray-300'">
                    {{ repo.breakingFindings }}
                  </span>
                </td>
                <td class="px-3 py-2.5 text-right text-gray-500 dark:text-gray-400 text-xs" :title="formatDate(repo.latestResultAt)">
                  {{ formatRelativeTime(repo.latestResultAt) }}
                </td>
              </tr>
              <tr v-if="filteredRepos.length === 0">
                <td colspan="6" class="px-4 py-8 text-center text-gray-400 dark:text-gray-500">No repositories match your filters.</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </template>

    <div v-if="!loading && !error && summary && repos.length === 0" class="text-center py-12">
      <GitBranchIcon class="h-12 w-12 mx-auto text-gray-300 dark:text-gray-600 mb-4" />
      <p class="text-gray-500 dark:text-gray-400">No API-contract workflows discovered yet.</p>
      <p class="text-xs text-gray-400 dark:text-gray-500 mt-1 max-w-md mx-auto">
        Repositories appear here once a GitHub Actions workflow references the shared
        api-contract-tests harness (provider reusable workflows or the consumer BFF tests).
      </p>
    </div>
  </div>
</template>
