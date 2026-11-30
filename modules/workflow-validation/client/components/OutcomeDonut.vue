<template>
  <div role="img" :aria-label="label || description" class="relative mx-auto max-w-full" :class="large ? 'size-36' : 'size-28'">
    <span aria-hidden="true" class="absolute inset-0 rounded-full" :style="{ background: segments }" />
    <span aria-hidden="true" class="absolute inset-[12%] grid place-items-center rounded-full bg-white text-center font-semibold tabular-nums text-gray-900 dark:bg-gray-800 dark:text-gray-100"
      :class="large ? 'text-lg' : 'text-xs'">
      {{ passRate }} passed
    </span>
  </div>
</template>

<script setup>
import { computed } from 'vue'

const props = defineProps({
  outcomes: { type: Array, required: true },
  unit: { type: String, required: true },
  passRate: { type: String, required: true },
  label: { type: String, default: '' },
  large: Boolean,
})

const count = new Intl.NumberFormat('en-US')
const description = computed(() => `${props.outcomes.map(outcome => `${count.format(outcome.count)} ${outcome.label.toLowerCase()}`).join(', ')} ${props.unit}`)
const segments = computed(() => {
  const total = props.outcomes.reduce((sum, outcome) => sum + outcome.count, 0)
  let end = 0
  const stops = props.outcomes.filter(outcome => outcome.count > 0).map(outcome => {
    const start = end
    end += outcome.count
    return `${outcome.color} ${start / total * 100}% ${end / total * 100}%`
  })
  return `conic-gradient(${stops.join(', ')})`
})
</script>
