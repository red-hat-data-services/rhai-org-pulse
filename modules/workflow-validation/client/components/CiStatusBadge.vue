<template>
  <component :is="url ? 'a' : 'span'" v-if="status" :href="url || undefined"
    :target="url ? '_blank' : undefined" :rel="url ? 'noopener noreferrer' : undefined"
    data-testid="ci-status" title="GitLab job status"
    class="inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium text-white"
    :class="badge.color" @click.stop @keydown.enter.stop>
    {{ badge.label }}
  </component>
</template>

<script setup>
import { computed } from 'vue'
import { safeExternalUrl } from '../utils/external-url'

const props = defineProps({ status: { type: Object, default: null } })
const badges = new Map([
  ['running', { label: 'CI running', color: 'bg-blue-700' }],
  ['success', { label: 'CI passed', color: 'bg-emerald-700' }],
  ['failed', { label: 'CI failed', color: 'bg-red-700' }],
  ['canceled', { label: 'CI canceled', color: 'bg-gray-700' }]
])
const unknown = { label: 'Unknown', color: 'bg-gray-600' }
const badge = computed(() => badges.get(props.status?.state) ?? unknown)
const url = computed(() => safeExternalUrl(props.status?.url))
</script>
