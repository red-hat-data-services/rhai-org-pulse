<template>
  <div
    class="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-100 dark:border-gray-700/60
           hover:shadow-md hover:border-gray-200 dark:hover:border-gray-600 transition-all duration-200 cursor-pointer overflow-hidden
           focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2 dark:focus:ring-offset-gray-900"
    role="button"
    tabindex="0"
    :aria-label="`Open ${entry.title} details`"
    @click="$emit('click')"
    @keydown.enter.prevent="$emit('click')"
    @keydown.space.prevent="$emit('click')"
  >
    <!-- Real poster only; no decorative placeholder panel, no derived fetches -->
    <img
      v-if="posterImage"
      :src="posterImage"
      :alt="`Poster for ${entry.title}`"
      class="w-full aspect-video object-contain bg-gray-100 dark:bg-gray-700"
      loading="lazy"
      @error="imgError = true"
    />

    <div class="p-4">
      <div class="flex items-start justify-between gap-2">
        <h3 class="text-base font-semibold text-gray-900 dark:text-gray-100 min-w-0 break-words">
          {{ entry.title }}
        </h3>
        <span
          v-if="featured"
          class="inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-yellow-400 text-yellow-900 shrink-0"
        >
          Featured
        </span>
      </div>
      <p
        v-if="entry.publishedAt && publishedLabel"
        class="text-xs text-gray-500 dark:text-gray-400 mt-1"
      >Published {{ publishedLabel }}</p>
      <p class="text-sm text-gray-600 dark:text-gray-400 line-clamp-3 mt-1 mb-3 break-words">
        {{ entry.shortSummary }}
      </p>

      <div class="flex flex-wrap gap-1.5">
        <PillBadge v-if="pillarTitle" :label="pillarTitle" :color="pillar?.color" variant="strategy" />
        <PillBadge v-if="lineageLabel" :label="lineageLabel" variant="lineage" />
        <PillBadge
          v-if="entry.customerNeedTags && entry.customerNeedTags[0]"
          :label="entry.customerNeedTags[0]"
          variant="need"
        />
        <PillBadge
          v-if="entry.capabilityTags && entry.capabilityTags[0]"
          :label="entry.capabilityTags[0]"
          variant="capability"
        />
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue'
import PillBadge from './PillBadge.vue'
import { safeHttpUrl, formatPublishedDate } from '../url-guards.js'

const props = defineProps({
  entry: { type: Object, required: true },
  pillarTitle: { type: String, default: '' },
  pillar: { type: Object, default: null },
  featured: { type: Boolean, default: false },
})

defineEmits(['click'])

const lineageLabels = {
  'pure-open-source': 'Open Source',
  'openshift-oriented': 'OpenShift',
  both: 'Open Source + OpenShift',
}

const lineageLabel = computed(() => lineageLabels[props.entry.lineage] || '')

const imgError = ref(false)

const posterImage = computed(() => (imgError.value ? null : safeHttpUrl(props.entry.posterImageUrl)))
const publishedLabel = computed(() => formatPublishedDate(props.entry.publishedAt))
</script>
