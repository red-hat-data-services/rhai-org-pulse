<template>
  <component :is="href ? 'a' : 'span'" :href="href || undefined"
    :target="href ? '_blank' : undefined" :rel="href ? 'noopener noreferrer' : undefined"
    :aria-label="href ? `View ${label} in Jira (${formatted})` : undefined"
    :class="[href && linkClass, tint ? 'wv-tinted-background inline-block rounded-md px-2 py-0.5' : href && 'rounded']"
    :style="tint">{{ text }}</component>
</template>

<script setup>
import { computed } from 'vue'
import { safeExternalUrl } from '../utils/external-url'
import '../styles/workflow-colors.css'

const props = defineProps({
  value: { type: Number, default: null },
  url: { type: String, default: null },
  label: { type: String, required: true },
  suffix: { type: String, default: '' },
  tone: { type: String, default: '' }
})

const linkClass = 'text-blue-700 underline underline-offset-4 hover:text-blue-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500 dark:text-blue-400 dark:hover:text-blue-300'
const format = new Intl.NumberFormat()
const href = computed(() => props.value == null ? null : safeExternalUrl(props.url))
const tint = computed(() => props.tone && props.value != null
  ? { '--wv-tone': `var(--wv-${props.value === 0 ? 'unknown' : props.tone})` } : undefined)
const formatted = computed(() => props.value == null ? '—' : format.format(props.value))
const text = computed(() => props.suffix ? `${formatted.value} ${props.suffix}` : formatted.value)
</script>
