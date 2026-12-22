<template>
  <span
    class="inline-block px-2.5 py-0.5 rounded-full text-[0.7rem] font-semibold uppercase tracking-wide whitespace-nowrap"
    :class="tone ? 'wv-tinted-badge' : cls"
    :style="tone && { '--wv-tone': `var(--wv-${tone})` }"
  >{{ display }}</span>
</template>

<script setup>
import { computed } from 'vue'
import '../styles/workflow-colors.css'

const props = defineProps({
  value: { type: String, default: '' }
})

const KEY = computed(() => String(props.value || '').toUpperCase())

const display = computed(() => {
  if (!props.value) return 'Unknown'
  return String(props.value).replace(/_/g, ' ')
})

// Palette echoing the reference validation report (pass green / fail red /
// category-specific hues), adapted for light + dark.
const SHARED_TONES = {
  PASS: 'pass', FAIL: 'fail', ERROR: 'error', SKIP: 'skip', PRODUCT_BUG: 'fail',
  FILED: 'new', EXISTING: 'existing', MATCH: 'existing', NONE: 'unknown',
  HIGH: 'pass', MEDIUM: 'skip', LOW: 'unknown'
}
const tone = computed(() => SHARED_TONES[KEY.value])
const MAP = {
  // bug categories
  UX_DEFECT: 'bg-fuchsia-100 text-fuchsia-800 dark:bg-fuchsia-900/40 dark:text-fuchsia-300',
  ENVIRONMENT: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
  SPEC_DEFECT: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/40 dark:text-yellow-300',
  AUTOMATION_BUG: 'bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-300',
  CREDENTIAL_EXPOSURE: 'bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-300',
  // bug actions
  SPEC_FIX: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-300',
  // confidence
}

const cls = computed(() => MAP[KEY.value] || 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300')
</script>
