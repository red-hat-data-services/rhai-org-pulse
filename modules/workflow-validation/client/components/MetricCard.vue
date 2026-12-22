<template>
  <div :title="title || undefined" class="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-100 dark:border-gray-700/60 px-5 py-4 text-center">
    <div class="text-2xl font-bold font-mono tracking-tight text-gray-900 dark:text-gray-100" :style="{ color }">
      {{ value }}
    </div>
    <div class="text-[0.7rem] uppercase tracking-wider text-gray-500 dark:text-gray-400 font-semibold mt-1">
      {{ label }}
    </div>
    <div v-if="sub" class="text-[0.7rem] text-gray-400 dark:text-gray-500 mt-0.5">{{ sub }}</div>
    <slot />
  </div>
</template>

<script setup>
import { computed } from 'vue'
import '../styles/workflow-colors.css'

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
