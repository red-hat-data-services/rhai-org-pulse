<template>
  <span v-if="badge" data-testid="run-status"
    class="inline-block max-w-full whitespace-normal rounded-full px-2.5 py-0.5 text-center text-xs font-semibold"
    :class="badge.classes">
    {{ badge.label }}
  </span>
</template>

<script setup>
import { computed } from 'vue'

const props = defineProps({ status: { type: String, default: '' } })
const states = new Map([
  ['waiting', { label: 'Waiting', classes: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300' }],
  ['running', { label: 'Running', classes: 'bg-blue-100 text-blue-900 dark:bg-blue-950 dark:text-blue-300' }],
  ['finished', { label: 'Completed', classes: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-300' }],
  ['interrupted', { label: 'Interrupted', classes: 'bg-orange-100 text-orange-900 dark:bg-orange-950 dark:text-orange-300' }],
  ['unknown', { label: 'Status unknown', classes: 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200' }]
])
const badge = computed(() => states.get(props.status))
</script>
