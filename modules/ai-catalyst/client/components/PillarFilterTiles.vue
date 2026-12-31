<template>
  <div class="mb-6">
    <!-- Compact pillar filter below sm; pills take over from sm up -->
    <select
      class="sm:hidden w-full max-w-full min-w-0 px-3 py-2 text-sm border border-gray-200 dark:border-gray-600
             bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 rounded-lg
             focus:ring-2 focus:ring-primary-500 focus:border-primary-500 outline-none"
      aria-label="Strategy pillar"
      :value="selectedPillar ?? ''"
      @change="$emit('update:selectedPillar', $event.target.value || null)"
    >
      <option value="">All Pillars ({{ totalCount }})</option>
      <option v-for="pillar in pillars" :key="pillar.pillarKey" :value="pillar.pillarKey">
        {{ getPillarMeta(pillar).title }} ({{ entryCount(pillar.pillarKey) }})
      </option>
    </select>

    <div class="hidden sm:flex flex-wrap items-center gap-2">
      <button
        class="rounded-full border px-3 py-1.5 text-sm font-medium transition-colors min-w-0"
        :class="!selectedPillar
          ? 'border-primary-500 bg-primary-50 dark:bg-primary-900/20 text-primary-700 dark:text-primary-300'
          : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-600 dark:text-gray-400 hover:border-gray-300 dark:hover:border-gray-600'"
        :aria-pressed="!selectedPillar"
        @click="$emit('update:selectedPillar', null)"
      >
        All Pillars <span class="opacity-75 font-normal">({{ totalCount }})</span>
      </button>

      <button
        v-for="pillar in pillars"
        :key="pillar.pillarKey"
        class="rounded-full border px-3 py-1.5 text-sm font-medium transition-colors min-w-0 break-words text-left"
        :class="selectedPillar === pillar.pillarKey
          ? 'border-primary-500 bg-primary-50 dark:bg-primary-900/20'
          : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 hover:border-gray-300 dark:hover:border-gray-600'"
        :style="selectedPillar === pillar.pillarKey ? { borderColor: getPillarMeta(pillar).color } : undefined"
        :aria-pressed="selectedPillar === pillar.pillarKey"
        @click="$emit('update:selectedPillar', selectedPillar === pillar.pillarKey ? null : pillar.pillarKey)"
      >
        <span
          :class="selectedPillar === pillar.pillarKey
            ? 'text-primary-700 dark:text-primary-300'
            : 'text-gray-900 dark:text-gray-100'"
        >{{ getPillarMeta(pillar).title }}</span>
        <span
          class="ml-1.5 text-xs font-normal"
          :class="selectedPillar === pillar.pillarKey
            ? 'text-primary-600 dark:text-primary-400'
            : 'text-gray-500 dark:text-gray-400'"
        >{{ entryCount(pillar.pillarKey) }}</span>
      </button>
    </div>
  </div>
</template>

<script setup>
import { useCategories } from '../composables/useCategories.js'

const props = defineProps({
  pillars: { type: Array, required: true },
  selectedPillar: { type: String, default: null },
  entries: { type: Array, default: () => [] },
  totalCount: { type: Number, default: 0 },
})

defineEmits(['update:selectedPillar'])

const { getCategoryMeta } = useCategories()
function getPillarMeta(pillar) {
  return getCategoryMeta(pillar.pillarKey, [pillar])
}

function entryCount(pillarKey) {
  return props.entries.filter(e => e.strategyPillarKey === pillarKey).length
}
</script>
