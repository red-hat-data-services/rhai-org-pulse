<template>
  <a v-if="href && value != null" :href="href" target="_blank" rel="noopener noreferrer"
    :aria-label="`View ${label} in Jira (${formatted})`"
    class="rounded text-blue-700 underline underline-offset-4 hover:text-blue-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500 dark:text-blue-400 dark:hover:text-blue-300">{{ text }}</a>
  <span v-else>{{ text }}</span>
</template>

<script setup>
import { computed } from 'vue'
import { safeExternalUrl } from '../utils/external-url'

const props = defineProps({
  value: { type: Number, default: null },
  url: { type: String, default: null },
  label: { type: String, required: true },
  suffix: { type: String, default: '' }
})

const format = new Intl.NumberFormat()
const href = computed(() => safeExternalUrl(props.url))
const formatted = computed(() => props.value == null ? '—' : format.format(props.value))
const text = computed(() => props.suffix ? `${formatted.value} ${props.suffix}` : formatted.value)
</script>
