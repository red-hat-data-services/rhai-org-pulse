<script setup>
import { computed } from 'vue'

const props = defineProps({
  versions: { type: Array, required: true },
  selectedVersion: { type: String, default: '' }
})
const emit = defineEmits(['select'])

function tone(item) {
  const result = item.latestBuild?.result
  if (result === 'FAILURE' || result === 'UNSTABLE') return 'fail'
  if (result === 'ABORTED') return 'attention'
  if (result === 'SUCCESS') return 'pass'
  return 'unknown'
}

function status(item) {
  return ({ SUCCESS: 'Passed', FAILURE: 'Failed', UNSTABLE: 'Unstable', ABORTED: 'Aborted' })[item.latestBuild?.result] || 'Unknown'
}

function statusClass(item) {
  return ({ fail: 'text-red-700 dark:text-red-300', attention: 'text-amber-700 dark:text-amber-300', pass: 'text-emerald-700 dark:text-emerald-300', unknown: 'text-slate-500 dark:text-slate-400' })[tone(item)]
}

function dotClass(item) {
  return ({ fail: 'bg-red-500', attention: 'bg-amber-500', pass: 'bg-emerald-500', unknown: 'bg-slate-400' })[tone(item)]
}

function cardClass(item) {
  return ({
    fail: 'bg-red-100 dark:bg-red-900/50',
    attention: 'bg-amber-50 dark:bg-amber-900/30',
    pass: 'bg-emerald-100 dark:bg-emerald-900/50',
    unknown: 'bg-slate-50 dark:bg-slate-900/30'
  })[tone(item)]
}

function borderClass(item) {
  return ({
    fail: 'border-red-300 dark:border-red-700',
    attention: 'border-amber-300 dark:border-amber-700',
    pass: 'border-emerald-300 dark:border-emerald-700',
    unknown: 'border-slate-200 dark:border-slate-600'
  })[tone(item)]
}

function label(item) {
  if (item.version === 'stream:odh-nightly') return item.label || 'ODH nightly'
  if (item.version === 'unversioned') return item.label || 'Unknown release'
  return `RHOAI ${item.label || item.version}`
}

function completed(item) {
  const timestamp = Date.parse(item.latestBuild?.completedAt)
  if (!Number.isFinite(timestamp)) return 'Completion time unavailable'
  return new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC', timeZoneName: 'short' }).format(new Date(timestamp))
}

const counts = computed(() => ({
  fail: props.versions.filter(item => item.latestBuild?.result === 'FAILURE').length,
  unstable: props.versions.filter(item => item.latestBuild?.result === 'UNSTABLE').length,
  aborted: props.versions.filter(item => item.latestBuild?.result === 'ABORTED').length,
  pass: props.versions.filter(item => tone(item) === 'pass').length,
  unknown: props.versions.filter(item => tone(item) === 'unknown').length
}))
</script>

<template>
  <section aria-label="Latest builds across streams" class="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-slate-800">
    <div class="flex flex-wrap items-start justify-between gap-2">
      <div>
        <h3 class="text-base font-bold">Latest builds across streams</h3>
        <p class="mt-1 text-xs text-slate-500 dark:text-slate-400">Select a stream to view its latest reported build. Times are UTC; refresh the page for updates.</p>
      </div>
      <p class="text-xs font-bold"><span class="text-red-600 dark:text-red-300">{{ counts.fail }} failed</span><span class="text-slate-400"> · </span><span class="text-red-600 dark:text-red-300">{{ counts.unstable }} unstable</span><span class="text-slate-400"> · </span><span class="text-amber-700 dark:text-amber-300">{{ counts.aborted }} aborted</span><span class="text-slate-400"> · </span><span class="text-emerald-700 dark:text-emerald-300">{{ counts.pass }} passed</span><span v-if="counts.unknown" class="text-slate-500 dark:text-slate-400"> · {{ counts.unknown }} unknown</span></p>
    </div>
    <div class="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
      <button v-for="item in versions" :key="item.version" type="button" :aria-pressed="selectedVersion === item.version" class="min-w-0 rounded-lg border p-3 text-left transition hover:border-blue-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600" :class="[selectedVersion === item.version ? 'border-blue-500 ring-1 ring-blue-500' : borderClass(item), cardClass(item)]" @click="emit('select', item.version)">
        <span class="flex flex-wrap items-center gap-2"><span class="h-2.5 w-2.5 shrink-0 rounded-full" :class="dotClass(item)" aria-hidden="true"></span><span class="min-w-0 break-words text-xs font-bold">{{ label(item) }}</span><span v-if="item.unsupported && item.version !== 'stream:odh-nightly' && item.version !== 'unversioned'" class="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 dark:bg-slate-700 dark:text-slate-200">Unsupported</span></span>
        <span class="mt-2 block text-sm font-bold" :class="statusClass(item)">{{ status(item) }}<span v-if="item.latestBuild?.buildNumber != null" class="ml-1 text-xs font-semibold text-slate-500 dark:text-slate-400">#{{ item.latestBuild.buildNumber }}</span></span>
        <span class="mt-1 block text-[10px] text-slate-500 dark:text-slate-400">{{ completed(item) }}</span>
      </button>
    </div>
  </section>
</template>
