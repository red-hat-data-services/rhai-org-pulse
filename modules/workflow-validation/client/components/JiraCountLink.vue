<template>
  <JiraSearchLink :url="value == null ? null : url"
    :aria-label="url?.jql ? `Show Jira query for ${label} (${formatted})` : `View ${label} in Jira (${formatted})`">{{ text }}</JiraSearchLink>
</template>

<script setup>
import { computed } from 'vue'
import JiraSearchLink from './JiraSearchLink.vue'

const props = defineProps({
  value: { type: Number, default: null },
  url: { type: [String, Object], default: null },
  label: { type: String, required: true },
  suffix: { type: String, default: '' }
})

const format = new Intl.NumberFormat()
const formatted = computed(() => props.value == null ? '—' : format.format(props.value))
const text = computed(() => props.suffix ? `${formatted.value} ${props.suffix}` : formatted.value)
</script>
