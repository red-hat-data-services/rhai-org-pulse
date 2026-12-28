<template>
  <nav v-if="!multipleOnly || hasPrevious || hasNext" :aria-label="label"
    class="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
    <p aria-live="polite" class="text-sm text-gray-600 dark:text-gray-300">
      Showing {{ page.start }}–{{ page.end }} of {{ page.total }} {{ items }}
    </p>
    <div class="flex gap-3">
      <button type="button" aria-label="Previous page" :disabled="loading || !hasPrevious"
        :class="buttonClass" @click="$emit('previous', page.previousCursor)">Previous</button>
      <button type="button" aria-label="Next page" :disabled="loading || !hasNext"
        :class="buttonClass" @click="$emit('next', page.nextCursor)">Next</button>
    </div>
  </nav>
</template>

<script setup>
import { computed } from 'vue'

const props = defineProps({
  label: { type: String, required: true },
  items: { type: String, required: true },
  page: { type: Object, required: true },
  loading: Boolean,
  multipleOnly: Boolean
})

defineEmits(['previous', 'next'])

const hasPrevious = computed(() => props.page.previousCursor != null)
const hasNext = computed(() => props.page.nextCursor != null)
const buttonClass = 'rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-700 hover:bg-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500 disabled:opacity-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700'
</script>
