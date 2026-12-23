<script setup>
import { computed, inject, ref, watch } from 'vue'
import { ArrowLeftIcon, ExternalLinkIcon } from 'lucide-vue-next'
import { formatDate, laneLabel, lanes, loadRepo, outcome } from '../composables/useComponentBuildReleaseCheck.js'

const nav = inject('moduleNav', null)
const key = computed(() => nav?.params?.value?.repo || null)
const detail = ref(null)
const loading = ref(false)
const error = ref('')
const visibleLanes = computed(() => lanes.filter((lane) => lane.id !== 'full-l2' || detail.value?.coverage.includes(lane.id)))

watch(key, async (repo, _old, onCleanup) => {
  let active = true
  onCleanup(() => { active = false })
  detail.value = null
  loading.value = Boolean(repo)
  error.value = repo ? '' : 'No repository selected.'
  if (!repo) return
  try {
    const result = await loadRepo(repo)
    if (active) detail.value = result
  } catch (err) {
    if (active) error.value = err.status === 404 ? 'This repository is not tracked.' : (err.message || 'Could not load repository results.')
  } finally {
    if (active) loading.value = false
  }
}, { immediate: true })

function goBack() {
  nav?.navigateTo?.('component-build-release-check')
}
</script>

<template>
  <div class="mx-auto max-w-6xl space-y-5">
    <button type="button" class="inline-flex items-center gap-2 text-sm text-gray-600 hover:underline dark:text-gray-300" @click="goBack">
      <ArrowLeftIcon :size="16" /> Back to component build release checks
    </button>
    <p v-if="loading" role="status" class="text-sm text-gray-500">Loading repository results…</p>
    <p v-if="error" role="alert" class="rounded-lg bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">{{ error }}</p>

    <template v-if="detail">
      <header class="space-y-2">
        <div class="flex flex-wrap items-center gap-x-4 gap-y-1">
          <h1 class="text-xl font-semibold">{{ detail.repo }}</h1>
          <a :href="detail.repoUrl" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 text-sm text-primary-700 hover:underline dark:text-primary-300">Repository <ExternalLinkIcon :size="13" /></a>
        </div>
        <p class="text-sm text-gray-600 dark:text-gray-300">{{ detail.coverageNote || 'Only source-verified workflow jobs and steps are counted.' }}</p>
        <p class="text-xs text-gray-500 dark:text-gray-400">
          Latest PR run: {{ formatDate(detail.latestActivityAt) }} · Last synced: {{ formatDate(detail.lastSyncedAt) }}
        </p>
        <p v-if="detail.lastError" role="alert" class="rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">Showing the last successful snapshot. {{ detail.lastError.message }}</p>
      </header>
      <div class="grid gap-3" :class="visibleLanes.length === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2'">
        <section v-for="lane in visibleLanes" :key="lane.id" class="space-y-2 rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
          <h2 class="text-sm font-semibold">{{ lane.label }}</h2>
          <span class="inline-block rounded px-2 py-0.5 text-xs font-medium" :class="outcome(detail.lanes[lane.id].status).className">{{ outcome(detail.lanes[lane.id].status).label }}</span>
          <p v-if="detail.lanes[lane.id].trend.length" class="text-xs text-gray-500 dark:text-gray-400">
            {{ detail.lanes[lane.id].passed }} passed / {{ detail.lanes[lane.id].failed }} failed · Last conclusive: {{ formatDate(detail.lanes[lane.id].latestResultAt) }}
          </p>
          <p v-else class="text-xs text-gray-500 dark:text-gray-400">No matching evidence in this window.</p>
        </section>
      </div>
      <section v-for="workflow in detail.workflows" :key="workflow.id" class="rounded-xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800">
        <header class="space-y-2 border-b border-gray-200 p-4 dark:border-gray-700">
          <h2 class="font-semibold">{{ workflow.name }}</h2>
          <p class="text-xs text-gray-500 dark:text-gray-400">
            {{ workflow.path }}{{ workflow.reviewedRunId ? ' · verified on a PR revision, not the default branch' : ' · default branch definition' }}{{ workflow.active ? '' : ' · workflow disabled' }}
          </p>
          <div class="flex flex-wrap gap-4 text-xs text-primary-700 dark:text-primary-300">
            <a :href="workflow.definitionUrl" target="_blank" rel="noopener noreferrer" class="hover:underline">Reviewed definition ↗</a>
            <a :href="workflow.runsUrl" target="_blank" rel="noopener noreferrer" class="hover:underline">All workflow runs ↗</a>
          </div>
        </header>
        <p v-if="!workflow.runs.length" class="p-4 text-sm text-gray-500 dark:text-gray-400">No PR runs available.</p>
        <div class="divide-y divide-gray-100 dark:divide-gray-700">
          <details v-for="(run, index) in workflow.runs" :key="run.id" :open="index === 0" class="px-4 py-3">
            <summary class="cursor-pointer text-sm font-medium">
              Run {{ run.id }} · attempt {{ run.attempt }}
              <time :datetime="run.createdAt" class="mx-2 text-xs font-normal text-gray-500 dark:text-gray-400">{{ formatDate(run.createdAt) }}</time>
              <span v-for="lane in workflow.lanes" :key="lane" class="mr-1 inline-block rounded px-2 py-0.5 text-xs" :class="outcome(run.laneResults[lane]).className">
                {{ laneLabel(lane) }}: {{ outcome(run.laneResults[lane]).label }}
              </span>
            </summary>
            <div class="mt-3 space-y-3 border-l border-gray-200 pl-4 dark:border-gray-700">
              <div class="flex flex-wrap gap-3 text-xs text-gray-600 dark:text-gray-300">
                <a :href="run.url" target="_blank" rel="noopener noreferrer" class="text-primary-700 hover:underline dark:text-primary-300">GitHub attempt ↗</a>
                <a v-if="run.definitionUrl" :href="run.definitionUrl" target="_blank" rel="noopener noreferrer" class="text-primary-700 hover:underline dark:text-primary-300">PR revision workflow ↗</a>
                <span v-else>Workflow definition unavailable for this PR revision</span>
                <span>Workflow conclusion (context only): {{ run.workflowStatus }}</span>
              </div>
              <div v-for="job in run.jobs" :key="job.id" class="rounded-lg bg-gray-50 p-3 dark:bg-gray-900">
                <p class="mb-2 text-sm font-medium">
                  <a :href="job.url" target="_blank" rel="noopener noreferrer" class="text-primary-700 hover:underline dark:text-primary-300">{{ job.name }} ↗</a>
                  <span class="ml-2 text-xs font-normal text-gray-500 dark:text-gray-400">Job: {{ job.conclusion }}</span>
                </p>
                <ul class="space-y-1.5 text-sm">
                  <li v-for="step in job.steps" :key="`${step.lane}:${step.name}`" class="flex flex-wrap items-center gap-2">
                    <span class="rounded px-2 py-0.5 text-xs" :class="outcome(step.status).className">{{ outcome(step.status).label }}</span>
                    <a :href="step.url" target="_blank" rel="noopener noreferrer" class="hover:underline">{{ step.name }} ↗</a>
                    <span class="text-xs text-gray-500 dark:text-gray-400">{{ laneLabel(step.lane) }}</span>
                  </li>
                </ul>
              </div>
              <p v-if="!run.jobs.length" class="text-sm text-gray-500 dark:text-gray-400">No attributable job or step evidence for this attempt.</p>
              <p v-if="run.unmatched.length" class="text-xs text-gray-500 dark:text-gray-400">
                {{ run.unmatched.length }} expected check{{ run.unmatched.length === 1 ? '' : 's' }} had no unambiguous job match.
              </p>
              <details class="text-xs text-gray-500 dark:text-gray-400">
                <summary class="cursor-pointer">Artifacts ({{ run.artifacts.length }} shown of {{ run.artifactCount }}) · run-level metadata, not test results</summary>
                <ul v-if="run.artifacts.length" class="mt-2 space-y-1">
                  <li v-for="artifact in run.artifacts" :key="artifact.id">
                    <span v-if="artifact.expired">{{ artifact.name }} (expired)</span>
                    <a v-else :href="artifact.url" target="_blank" rel="noopener noreferrer" class="underline">{{ artifact.name }} ↗</a>
                    <code v-if="artifact.digest" :title="artifact.digest" class="ml-2">{{ artifact.digest.slice(0, 19) }}…</code>
                  </li>
                </ul>
                <p v-else class="mt-2">No artifact metadata published for this run.</p>
              </details>
            </div>
          </details>
        </div>
      </section>
    </template>
  </div>
</template>
