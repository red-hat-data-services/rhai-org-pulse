<template>
  <span class="sr-only" role="status">{{ announcement }}</span>
  <div v-if="visible" data-testid="workflow-load-progress"
    class="pointer-events-none space-y-2 rounded-lg border border-gray-200 bg-white px-4 py-3 shadow-md dark:border-gray-700 dark:bg-gray-800"
    :class="inline ? 'w-full max-w-xs' : 'fixed inset-x-4 bottom-4 z-20 sm:left-auto sm:w-80'">
    <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm text-gray-600 dark:text-gray-300">
      <span>{{ overdue ? 'Taking longer than estimated' : label }}</span>
      <span class="tabular-nums" data-testid="workflow-load-estimate">{{ timeLabel }}</span>
    </div>
    <div role="progressbar" :aria-label="label" :aria-valuetext="timeLabel"
      class="h-1.5 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
      <div aria-hidden="true" class="h-full rounded-full bg-primary-600 dark:bg-primary-400"
        :class="overdue ? 'indeterminate' : 'estimated'" :style="overdue ? undefined : { width: percent + '%' }" />
    </div>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { PROGRESS_THRESHOLD_MS } from '../composables/useWorkflowLoadProgress'

const props = defineProps({
  progress: { type: Object, required: true },
  label: { type: String, default: 'Loading Workflow Validation data…' },
  inline: { type: Boolean, default: false },
  loading: { type: Boolean, default: undefined }
})

const now = ref(0)
const startedAt = ref(null)
const requestDeadline = computed(() => Math.max(0, ...Array.from(props.progress.pending, request => request.expectedBy)))
const active = computed(() => props.loading ?? (requestDeadline.value > 0))
watch(active, (waiting, _, onCleanup) => {
  if (!waiting) return
  now.value = performance.now()
  const timer = setInterval(() => { now.value = performance.now() }, 100)
  onCleanup(() => clearInterval(timer))
}, { immediate: true })

const deadline = ref(0)
watch([active, requestDeadline], ([waiting, nextDeadline]) => {
  if (!waiting) {
    startedAt.value = null
    deadline.value = 0
  }
  // Inline results can stay busy while one request hands off to the next.
  else if (nextDeadline) {
    startedAt.value ??= props.progress.since.value ?? performance.now()
    deadline.value = nextDeadline
  }
}, { immediate: true })
const clockStart = computed(() => props.loading === undefined ? props.progress.since.value : startedAt.value)
const elapsed = computed(() => Math.max(0, now.value - (clockStart.value ?? now.value)))
const visible = computed(() => active.value && deadline.value > 0 && elapsed.value >= PROGRESS_THRESHOLD_MS)
const remaining = computed(() => Math.max(0, deadline.value - now.value))
const overdue = computed(() => remaining.value === 0)
const percent = computed(() => Math.min(95, (100 * elapsed.value) / (elapsed.value + remaining.value || 1)))
const timeLabel = computed(() => overdue.value
  ? `${Math.floor(elapsed.value / 1000)} s elapsed`
  : `About ${Math.max(1, Math.round(remaining.value / 1000))} s left`)
const announcement = ref('')
watch([visible, overdue, () => props.label], ([show, late, label]) => {
  announcement.value = show ? `${late ? 'Taking longer than estimated.' : label} ${timeLabel.value}` : ''
})
</script>

<style scoped>
.indeterminate { width: 35%; }

@media (prefers-reduced-motion: no-preference) {
  .estimated { transition: width 180ms linear; }
  .indeterminate { animation: workflow-loading 1.5s ease-in-out infinite; }
}

@keyframes workflow-loading {
  from { transform: translateX(-100%); }
  to { transform: translateX(286%); }
}
</style>
