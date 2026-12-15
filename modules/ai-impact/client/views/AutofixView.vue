<script setup>
import { ref, inject, watch, nextTick } from 'vue'
import { useAutofix } from '../composables/useAutofix.js'
import AutofixContent from '../components/AutofixContent.vue'
import AIImpactGuide from '../components/AIImpactGuide.vue'
import {
  buildAutofixTimeUrlPatch,
  hydrateAutofixTimeFromParams,
  syncAutofixUrlParams
} from '../utils/autofix-url-filters.js'

const moduleNav = inject('moduleNav', null)
const tracker = inject('usageTracker', null)
const timeWindow = ref('month')
const timeRestoreError = ref('')
let applyingTimeFromUrl = false

const { autofixData, loading, error, load } = useAutofix(timeWindow)

function applyTimeFromUrl() {
  applyingTimeFromUrl = true
  const hydrated = hydrateAutofixTimeFromParams(moduleNav?.params?.value || {})
  timeRestoreError.value = hydrated.error || ''
  timeWindow.value = hydrated.timeWindow
  nextTick(() => {
    applyingTimeFromUrl = false
  })
}

function syncTimeToUrl() {
  if (applyingTimeFromUrl || !moduleNav?.updateParams) return
  syncAutofixUrlParams(moduleNav, buildAutofixTimeUrlPatch(timeWindow.value))
}

applyTimeFromUrl()

watch(
  () => moduleNav?.params?.value,
  () => {
    if (applyingTimeFromUrl) return
    applyTimeFromUrl()
  },
  { deep: true }
)

watch(timeWindow, syncTimeToUrl)
</script>

<template>
  <div class="flex flex-col h-full overflow-hidden bg-gray-50 dark:bg-gray-900">
    <p
      v-if="timeRestoreError"
      class="mx-4 mt-2 text-sm text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-md px-3 py-2 shrink-0"
      role="alert"
    >
      {{ timeRestoreError }}
    </p>
    <AutofixContent
      :loading="loading"
      :error="error"
      :autofixData="autofixData"
      :timeWindow="timeWindow"
      @update:timeWindow="timeWindow = $event; tracker?.trackInteraction('ai-impact', 'autofix', 'filter', `timeWindow:${$event}`)"
      @retry="load"
    />

    <AIImpactGuide />
  </div>
</template>
