<script setup>
import { computed, inject, ref, watch } from 'vue'
import { ArrowLeftIcon, ExternalLinkIcon, GitBranchIcon, ShieldCheckIcon } from 'lucide-vue-next'
import { loadKubeLinterRepo, LANES, STATUS, SCANNING, UPLOAD, PANEL, CONTROL, LINK, MUTED, countLabel, formatDate, jobUrl, repoUrl, runUrl, workflowUrl } from '../composables/useKubeLinter.js'

const nav = inject('moduleNav', null)
const requestedLane = computed(() => nav?.params?.value?.lane === 'pull_request' ? 'pull_request' : 'push')
const repoKey = computed(() => nav?.params?.value?.repo)
const detail = ref(null)
const error = ref(null)
const loading = ref(false)
const lane = ref('push')
const selectedRuns = ref({})
const reload = ref(0)

watch([repoKey, reload], async ([key], _, onCleanup) => {
  let current = true
  onCleanup(() => { current = false })
  error.value = null
  detail.value = null
  selectedRuns.value = {}
  if (!key) { error.value = 'No repository selected.'; return }
  loading.value = true
  try {
    const data = await loadKubeLinterRepo(key)
    if (!current) return
    detail.value = data
    lane.value = data.lanes[requestedLane.value] ? requestedLane.value : (data.lanes.push ? 'push' : 'pull_request')
  } catch (err) {
    if (current) error.value = err.message || 'Could not load this repository.'
  } finally {
    if (current) loading.value = false
  }
}, { immediate: true })

const current = computed(() => detail.value?.lanes[lane.value])
const workflows = computed(() => (detail.value?.workflows || []).flatMap(workflow => {
  const data = workflow.lanes[lane.value]
  if (!data) return []
  const selected = data.history.find(run => run.id === selectedRuns.value[workflow.id]) || data.history[0]
  return [{ ...workflow, ...data, selected, latest: data.history[0] }]
}))

function switchLane(key) {
  lane.value = key
  selectedRuns.value = {}
}

function goBack() {
  nav?.navigateTo?.('kube-linter', { lane: lane.value })
}
</script>

<template>
  <section class="mx-auto max-w-6xl space-y-5" aria-label="Kube-linter repository detail">
    <button type="button" class="inline-flex items-center gap-1.5 text-sm" :class="LINK" @click="goBack"><ArrowLeftIcon :size="16" /> Back to Kube-linter</button>
    <p v-if="loading" role="status" class="p-6 text-sm" :class="MUTED">Loading repository evidence…</p>
    <p v-else-if="error" role="alert" class="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/20 dark:text-red-300">
      {{ error }} <button v-if="repoKey" type="button" class="underline" @click="reload++">Retry</button>
    </p>
    <template v-else-if="detail">
      <header>
        <p class="mb-1 text-xs font-semibold uppercase tracking-wide text-primary-700 dark:text-primary-300">Kube-linter / Repository</p>
        <div class="flex flex-wrap items-center gap-2">
          <h1 class="text-xl font-semibold sm:text-2xl">{{ detail.org }}/{{ detail.name }}</h1>
          <span v-if="current" class="rounded-full border px-2 py-0.5 text-xs font-semibold" :class="STATUS[current.status].badge">{{ STATUS[current.status].label }}</span>
        </div>
        <p class="mt-1 flex flex-wrap gap-3 text-sm" :class="MUTED">
          <span class="inline-flex items-center gap-1"><GitBranchIcon :size="14" /> Default branch: {{ detail.branch }}</span>
          <a :href="repoUrl(detail.org, detail.name)" class="inline-flex items-center gap-1" :class="LINK">GitHub <ExternalLinkIcon :size="13" /></a>
          <span v-if="detail.lastSyncedAt">Synced {{ formatDate(detail.lastSyncedAt) }}</span>
        </p>
      </header>
      <p v-if="detail.lastRefresh?.status === 'error'" role="status" class="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300">The latest refresh failed. Showing the last successful data.</p>
      <div class="flex flex-wrap items-center gap-2" role="group" aria-label="Repository run scope">
        <button v-for="(label, key) in LANES" :key="key" type="button" :aria-pressed="lane === key" :disabled="!detail.lanes[key]" :class="CONTROL" class="aria-pressed:border-primary-500 aria-pressed:ring-1 aria-pressed:ring-primary-500 disabled:opacity-40" @click="switchLane(key)">{{ label }}</button>
        <span class="text-xs" :class="MUTED">Up to {{ detail.historyLimit }} runs per workflow in {{ detail.historyDays }} days. A passing step does not establish zero findings or enforcement.</span>
      </div>
      <dl v-if="current" class="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div :class="PANEL" class="p-4"><dt class="text-xs font-semibold uppercase" :class="MUTED">Workflow history</dt><dd class="mt-1 text-lg font-semibold">{{ countLabel(current.workflowCount, 'workflow') }}</dd><dd class="text-xs" :class="MUTED">{{ countLabel(current.runCount, 'run') }} in this lane</dd></div>
        <div :class="PANEL" class="p-4"><dt class="text-xs font-semibold uppercase" :class="MUTED">Latest activity</dt><dd class="mt-1 text-sm font-semibold">{{ formatDate(current.latestActivity?.updatedAt) }}</dd><dd class="text-xs" :class="MUTED">{{ current.latestActivity ? STATUS[current.latestActivity.status].label : 'No runs' }}</dd></div>
        <div :class="PANEL" class="p-4"><dt class="text-xs font-semibold uppercase" :class="MUTED">Last lint result</dt><dd class="mt-1 text-sm font-semibold">{{ current.lastResult ? STATUS[current.lastResult.status].label : 'Unavailable' }}</dd><dd class="text-xs" :class="MUTED">{{ formatDate(current.lastResult?.updatedAt) }}</dd></div>
        <div :class="PANEL" class="p-4"><dt class="text-xs font-semibold uppercase" :class="MUTED">Confirmed SARIF evidence</dt><dd class="mt-1 text-lg font-semibold">{{ current.evidence.confirmed }} / {{ current.workflowCount }}</dd><dd class="text-xs" :class="MUTED">Workflows in this lane</dd></div>
      </dl>
      <p v-if="!workflows.length" :class="PANEL" class="p-6 text-sm">No tracked workflows in this lane.</p>
      <article v-for="workflow in workflows" :key="workflow.id" :class="PANEL">
        <header class="flex flex-wrap items-start justify-between gap-3 border-b border-gray-200 px-4 py-3 dark:border-gray-700">
          <div><h2 class="font-semibold">{{ workflow.name }}</h2><a :href="workflowUrl(detail.org, detail.name, detail.branch, workflow)" class="text-xs" :class="LINK">Workflow source</a></div>
          <span class="rounded-full border px-2 py-0.5 text-xs font-semibold" :class="STATUS[workflow.latest?.status || 'no-runs'].badge">{{ STATUS[workflow.latest?.status || 'no-runs'].label }}</span>
        </header>
        <div class="space-y-4 p-4">
          <div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs" :class="MUTED">
            <ShieldCheckIcon :size="15" /><span class="font-semibold">{{ SCANNING[workflow.codeScanning.status] }}</span>
            <span v-if="workflow.codeScanning.at">· {{ formatDate(workflow.codeScanning.at) }} · {{ workflow.codeScanning.ref }}</span>
            <a v-if="workflow.codeScanning.status !== 'no-upload-step'" :href="`${repoUrl(detail.org, detail.name)}/security/code-scanning`" :class="LINK">Code Scanning on GitHub</a>
          </div>
          <p v-if="!workflow.history.length" class="text-sm" :class="MUTED">No runs in this lane’s history window.</p>
          <template v-else>
            <div class="flex flex-wrap items-center gap-2" role="group" :aria-label="`${workflow.name} recent runs`">
              <span class="mr-1 text-xs" :class="MUTED">Oldest → newest</span>
              <button v-for="run in [...workflow.history].reverse()" :key="run.id" type="button" :aria-label="`Run ${run.number || run.id}: ${STATUS[run.status].label}`" :title="`${formatDate(run.at)} · ${STATUS[run.status].label}`" :aria-pressed="workflow.selected.id === run.id" class="grid size-7 place-items-center rounded-md border text-xs font-semibold aria-pressed:ring-2 aria-pressed:ring-primary-600 aria-pressed:ring-offset-1 dark:ring-offset-gray-900" :class="STATUS[run.status].badge" @click="selectedRuns[workflow.id] = run.id">{{ STATUS[run.status].mark }}</button>
            </div>
            <div class="rounded-lg border border-gray-200 dark:border-gray-700">
              <div class="flex flex-wrap items-start justify-between gap-2 bg-gray-50 px-3 py-2 dark:bg-gray-900/40">
                <div><p class="text-sm font-semibold">Run #{{ workflow.selected.number || workflow.selected.id }} · attempt {{ workflow.selected.attempt }} · {{ STATUS[workflow.selected.status].label }}</p>
                  <p class="text-xs" :class="MUTED">{{ formatDate(workflow.selected.at) }} · Workflow: {{ workflow.selected.conclusion || 'not completed' }}<span v-if="workflow.selected.branch"> · {{ workflow.selected.branch }}</span><span v-if="workflow.selected.sha"> · {{ workflow.selected.sha.slice(0, 8) }}</span></p>
                </div>
                <a :href="runUrl(detail.org, detail.name, workflow.selected)" class="inline-flex items-center gap-1 text-xs" :class="LINK">Actions run and logs <ExternalLinkIcon :size="12" /></a>
              </div>
              <p class="px-3 pt-2 text-xs" :class="MUTED">{{ UPLOAD[workflow.selected.evidence] }}</p>
              <p v-if="workflow.selected.unknownMatrixCoverage" class="px-3 pt-2 text-xs" :class="MUTED">The workflow definition does not list all matrix jobs. Showing observed results; complete coverage could not be verified.</p>
              <div v-if="workflow.selected.checks.length" class="overflow-x-auto px-3 py-2">
                <table class="w-full text-left text-xs">
                  <thead class="border-b border-gray-200 dark:border-gray-700" :class="MUTED"><tr><th scope="col" class="py-1.5 pr-2">Job</th><th scope="col" class="py-1.5 pr-2">Lint step</th><th scope="col" class="py-1.5">Step conclusion</th></tr></thead>
                  <tbody class="divide-y divide-gray-100 dark:divide-gray-700"><tr v-for="(check, index) in workflow.selected.checks" :key="index"><td class="py-1.5 pr-2"><a v-if="check.jobId" :href="jobUrl(detail.org, detail.name, workflow.selected, check)" :class="LINK">{{ check.job }}</a><span v-else>{{ check.job }}</span><span v-if="check.jobConclusion" class="block" :class="MUTED">Job: {{ check.jobConclusion }}</span></td><td class="py-1.5 pr-2">{{ check.step }}</td><td class="py-1.5" :class="MUTED">{{ check.jobId === null ? 'Job not observed' : check.conclusion || 'unavailable' }}</td></tr></tbody>
                </table>
              </div>
              <p v-else class="px-3 py-2 text-xs" :class="MUTED">{{ workflow.selected.status === 'pending' ? 'Lint step results are not collected until the run completes.' : 'No matching lint step results were observed. Check the linked Actions run.' }}</p>
            </div>
          </template>
        </div>
      </article>
    </template>
  </section>
</template>
