<script setup>
import { ArrowUpRight, CircleAlert, CircleCheck, CircleX, Clock3, Info } from 'lucide-vue-next'

const props = defineProps({
  run: { type: Object, required: true }
})

defineEmits(['open'])

function resultLabel(result) {
  return ({ SUCCESS: 'Passed', UNSTABLE: 'Unstable', FAILURE: 'Failed', ABORTED: 'Aborted' })[result] || 'No build'
}

function resultIcon(result) {
  return ({ SUCCESS: CircleCheck, UNSTABLE: CircleAlert, FAILURE: CircleX, ABORTED: Clock3 })[result] || Info
}

function resultIconClass(result) {
  if (result === 'SUCCESS') return 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
  if (result === 'FAILURE') return 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300'
  if (result === 'UNSTABLE' || result === 'ABORTED') return 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'
  return 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300'
}

function resultTextClass(result) {
  if (result === 'SUCCESS') return 'text-emerald-700 dark:text-emerald-300'
  if (result === 'FAILURE') return 'text-red-700 dark:text-red-300'
  if (result === 'UNSTABLE' || result === 'ABORTED') return 'text-amber-700 dark:text-amber-300'
  return 'text-slate-500 dark:text-slate-400'
}

function formatDate(value) {
  if (!value) return 'Unknown time'
  return new Intl.DateTimeFormat(undefined, {
    year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
    timeZone: 'UTC', timeZoneName: 'short'
  }).format(new Date(value))
}
</script>

<template>
  <div class="flex items-center gap-2 py-2">
    <button
      type="button"
      class="-mx-2 flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 rounded-lg px-2 py-1 text-left text-xs transition hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 dark:hover:bg-slate-700/50"
      :aria-label="`Open details for build #${props.run.jenkins.buildNumber}`"
      @click="$emit('open', props.run)"
    >
      <span class="grid h-7 w-7 shrink-0 place-items-center rounded-full" :class="resultIconClass(props.run.run.result)">
        <component :is="resultIcon(props.run.run.result)" class="h-4 w-4" aria-hidden="true" />
      </span>
      <span class="font-bold text-slate-800 dark:text-slate-100">#{{ props.run.jenkins.buildNumber }}</span>
      <span class="font-semibold" :class="resultTextClass(props.run.run.result)">{{ resultLabel(props.run.run.result) }}</span>
      <span class="ml-auto text-slate-400 dark:text-slate-500">{{ formatDate(props.run.run.completedAt) }}</span>
      <span class="font-bold text-blue-700 dark:text-blue-300">Details</span>
    </button>
    <a
      :href="props.run.jenkins.buildUrl"
      target="_blank"
      rel="noopener noreferrer"
      class="grid h-7 w-7 shrink-0 place-items-center rounded-md text-slate-400 transition hover:bg-slate-100 hover:text-blue-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 dark:hover:bg-slate-700 dark:hover:text-blue-300"
      :aria-label="`Open build #${props.run.jenkins.buildNumber} in Jenkins`"
    >
      <ArrowUpRight class="h-4 w-4" aria-hidden="true" />
    </a>
  </div>
</template>
