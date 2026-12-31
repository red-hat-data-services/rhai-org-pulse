<template>
  <div class="wv-metric-card rounded-lg" :class="tone
    ? 'text-[color:var(--wv-solid-foreground)]'
    : 'bg-gray-50 text-gray-900 dark:bg-gray-900/45 dark:text-gray-100'"
    :style="tone ? { backgroundColor: tone } : undefined">
    <dt class="min-h-8 content-end text-xs font-semibold">
      {{ label }}
      <span v-if="percent" class="ml-0.5 inline-block font-normal tabular-nums">{{ percent }}</span>
    </dt>
    <dd class="mt-0.5 text-xl font-bold leading-tight tabular-nums">
      {{ value ?? '—' }}<span v-if="value == null" class="sr-only"> Count unavailable</span>
    </dd>
  </div>
</template>

<script setup>
import '../styles/metric-cards.css'

defineProps({
  label: { type: String, required: true },
  value: { type: String, default: null },
  tone: { type: String, default: '' },
  percent: { type: String, default: '' }
})
</script>
