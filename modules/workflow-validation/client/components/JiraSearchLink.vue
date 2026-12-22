<template>
  <component :is="href ? (query ? 'button' : 'a') : 'span'" v-bind="$attrs"
    :type="query ? 'button' : undefined" :aria-haspopup="query ? 'dialog' : undefined"
    :href="linkHref" :target="linkHref ? '_blank' : undefined" :rel="linkHref ? 'noopener noreferrer' : undefined"
    :aria-label="href ? ariaLabel : undefined"
    :class="href && 'cursor-pointer rounded text-blue-700 underline underline-offset-4 hover:text-blue-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500 dark:text-blue-400 dark:hover:text-blue-300'"
    @click="openQuery"><slot /></component>
  <JiraQueryDialog v-if="dialogOpen && query" :search="query" @close="dialogOpen = false" />
</template>

<script setup>
import { computed, ref } from 'vue'
import JiraQueryDialog from './JiraQueryDialog.vue'
import { safeExternalUrl } from '../utils/external-url'

defineOptions({ inheritAttrs: false })
const props = defineProps({
  url: { type: [String, Object], default: null },
  ariaLabel: { type: String, default: undefined }
})
const dialogOpen = ref(false)
const href = computed(() => safeExternalUrl(typeof props.url === 'string' ? props.url : props.url?.url))
const query = computed(() => href.value && props.url?.jql ? { url: href.value, jql: props.url.jql } : null)
const linkHref = computed(() => !query.value && href.value ? href.value : undefined)

function openQuery() {
  if (query.value) dialogOpen.value = true
}
</script>
