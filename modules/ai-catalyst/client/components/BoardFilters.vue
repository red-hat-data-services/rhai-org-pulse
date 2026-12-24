<script setup>
import { computed } from 'vue'
import { useCategories } from '../composables/useCategories.js'

const emit = defineEmits(['update:selectedCategory', 'update:selectedStatus', 'update:selectedSource', 'update:selectedSort'])

const props = defineProps({
  pillars: { type: Array, default: () => [] },
  selectedCategory: { type: String, default: '' },
  selectedStatus: { type: String, default: '' },
  selectedSource: { type: String, default: '' },
  selectedSort: { type: String, default: 'impact' }
})

const { DECISION_STATUSES, SOURCE_LABELS, getPillarRegistry } = useCategories()

const categoryOptions = computed(() => getPillarRegistry(props.pillars))

const sortOptions = [
  { value: 'impact', label: 'Impact Score' },
  { value: 'stars', label: 'Stars' },
  { value: 'newest', label: 'Newest' }
]
</script>

<template>
  <div class="flex flex-wrap items-center gap-3">
    <!-- Category tabs -->
    <div class="flex flex-wrap items-center gap-1 bg-gray-100 dark:bg-gray-800 rounded-lg p-0.5">
      <button
        :class="[
          'px-3 py-1.5 text-xs font-medium rounded-md transition-colors',
          !selectedCategory ? 'bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 shadow-sm' : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200'
        ]"
        @click="emit('update:selectedCategory', '')"
      >
        All
      </button>
      <button
        v-for="pillar in categoryOptions"
        :key="pillar.pillarKey"
        :class="[
          'px-3 py-1.5 text-xs font-medium rounded-md transition-colors',
          selectedCategory === pillar.pillarKey ? 'bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 shadow-sm' : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200'
        ]"
        @click="emit('update:selectedCategory', pillar.pillarKey)"
      >
        {{ pillar.shortName }}
      </button>
    </div>

    <div class="flex flex-wrap items-center gap-2 min-w-0">
      <!-- Status filter -->
      <select
        :value="selectedStatus"
        aria-label="Status"
        class="text-xs bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-md px-2 py-1.5 text-gray-700 dark:text-gray-300 max-w-full"
        @change="emit('update:selectedStatus', $event.target.value)"
      >
        <option value="">All statuses</option>
        <option v-for="(meta, key) in DECISION_STATUSES" :key="key" :value="key">{{ meta.label }}</option>
      </select>

      <!-- Source filter -->
      <select
        :value="selectedSource"
        aria-label="Source"
        class="text-xs bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-md px-2 py-1.5 text-gray-700 dark:text-gray-300 max-w-full"
        @change="emit('update:selectedSource', $event.target.value)"
      >
        <option value="">All sources</option>
        <option v-for="(label, key) in SOURCE_LABELS" :key="key" :value="key">{{ label }}</option>
      </select>

      <!-- Sort -->
      <select
        :value="selectedSort"
        aria-label="Sort order"
        class="text-xs bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-md px-2 py-1.5 text-gray-700 dark:text-gray-300 max-w-full"
        @change="emit('update:selectedSort', $event.target.value)"
      >
        <option v-for="opt in sortOptions" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
      </select>
    </div>
  </div>
</template>
