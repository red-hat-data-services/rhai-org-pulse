<template>
  <component :is="url ? 'a' : 'span'" v-if="status" :href="url || undefined"
    :target="url ? '_blank' : undefined" :rel="url ? 'noopener noreferrer' : undefined"
    data-testid="ci-status" :title="url ? 'Open GitLab job in a new tab' : 'GitLab job status'"
    class="inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium text-white"
    :class="[badge.color, url && 'cursor-pointer underline underline-offset-2 hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-500']"
    @click.stop @keydown.enter.stop>
    {{ badge.label }}<ExternalLink v-if="url" :size="11" aria-hidden="true" />
  </component>
</template>

<script setup>
import { computed } from 'vue'
import { ExternalLink } from 'lucide-vue-next'
import { safeExternalUrl } from '../utils/external-url'

const props = defineProps({ status: { type: Object, default: null } })
const completed = { label: 'Completed', color: 'bg-emerald-700' }
const badges = new Map([
  ['running', { label: 'In progress', color: 'bg-blue-700' }],
  ['success', completed],
  ['completed', completed],
  ['failed', { label: 'Error', color: 'bg-red-700' }],
  ['canceled', { label: 'Canceled', color: 'bg-gray-700' }]
])
const unknown = { label: 'Unknown', color: 'bg-gray-600' }
const badge = computed(() => badges.get(props.status?.state) ?? unknown)
const url = computed(() => safeExternalUrl(props.status?.url))
</script>
