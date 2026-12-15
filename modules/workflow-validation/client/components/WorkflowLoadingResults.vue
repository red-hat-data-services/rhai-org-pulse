<template>
  <div class="relative isolate min-w-0">
    <div ref="content" data-testid="workflow-results" :aria-busy="loading" :inert="loading"
      :class="{ 'results-loading blur-sm opacity-60': loading }">
      <div v-if="loading && placeholder" aria-hidden="true" class="space-y-4">
        <div class="grid grid-cols-2 gap-3 md:grid-cols-4">
          <div v-for="card in 4" :key="card" class="space-y-3 rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
            <div class="h-3 w-2/3 rounded bg-gray-200 dark:bg-gray-600" />
            <div class="h-5 w-1/3 rounded bg-gray-200 dark:bg-gray-600" />
          </div>
        </div>
        <div class="divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white dark:divide-gray-700 dark:border-gray-700 dark:bg-gray-800">
          <div v-for="row in 4" :key="row" class="grid grid-cols-3 gap-4 px-5 py-4">
            <div class="h-3 w-4/5 rounded bg-gray-200 dark:bg-gray-600" />
            <div class="h-3 w-1/2 rounded bg-gray-200 dark:bg-gray-600" />
            <div class="h-3 w-2/3 rounded bg-gray-200 dark:bg-gray-600" />
          </div>
        </div>
      </div>
      <slot v-else />
    </div>
    <div v-if="progress" class="pointer-events-none absolute inset-0 z-20">
      <div class="results-progress sticky top-16 grid place-items-center px-4">
        <WorkflowLoadProgress :progress="progress" :label="label" :loading="loading" inline />
      </div>
    </div>
  </div>
</template>

<script setup>
import { inject, nextTick, ref, watch } from 'vue'
import WorkflowLoadProgress from './WorkflowLoadProgress.vue'
import { WORKFLOW_LOAD_PROGRESS } from '../composables/useWorkflowLoadProgress'

const props = defineProps({
  label: { type: String, required: true },
  loading: { type: Boolean, required: true },
  placeholder: { type: Boolean, default: false }
})
const progress = inject(WORKFLOW_LOAD_PROGRESS, null)
const content = ref(null)
let focusedResult

watch(() => props.loading, async loading => {
  if (loading) {
    const focused = document.activeElement
    focusedResult = content.value?.contains(focused) ? focused : null
    return
  }
  const focused = focusedResult
  focusedResult = null
  if (!focused) return
  await nextTick()
  if (!props.loading && document.activeElement === document.body && content.value?.contains(focused)) {
    focused.focus({ preventScroll: true })
  }
})
</script>

<style scoped>
.results-loading { min-height: min(20rem, 55dvh); }
.results-progress { height: min(100%, 52dvh); }
</style>
