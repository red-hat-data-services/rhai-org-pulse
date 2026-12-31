<template>
  <div :title="title || undefined" class="wv-metric-card rounded-lg border border-gray-100 bg-white shadow-sm dark:border-gray-700/60 dark:bg-gray-800">
    <div class="text-xl font-bold leading-5 tabular-nums text-gray-900 dark:text-gray-100" :style="{ color }">
      {{ value }}
    </div>
    <div class="mt-1 text-xs font-semibold text-gray-500 dark:text-gray-400">
      {{ label }}
    </div>
    <div v-if="sub" class="text-[0.7rem] text-gray-400 dark:text-gray-500 mt-0.5">{{ sub }}</div>
    <slot />
  </div>
</template>

<script setup>
import { computed } from 'vue'
import '../styles/workflow-colors.css'
import '../styles/metric-cards.css'

const props = defineProps({
  value: { type: [String, Number], default: '—' },
  label: { type: String, required: true },
  sub: { type: String, default: '' },
  title: { type: String, default: '' },
  tone: { type: String, default: 'neutral' } // neutral | green | red | teal | amber
})

const colors = { green: 'pass', red: 'fail', teal: 'existing', amber: 'skip', blue: 'new' }
const color = computed(() => colors[props.tone] ? `var(--wv-${colors[props.tone]})` : undefined)
</script>
