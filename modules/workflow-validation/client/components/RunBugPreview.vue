<template>
  <Teleport to="body">
    <dialog ref="dialog" :aria-labelledby="titleId" @cancel.prevent="$emit('close')"
      class="m-auto max-h-[calc(100dvh_-_2rem)] w-[calc(100%_-_2rem)] max-w-5xl overflow-y-auto rounded-xl border border-gray-200 bg-white text-gray-900 shadow-xl backdrop:bg-black/55 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100">
      <header class="sticky top-0 z-10 flex flex-wrap items-start justify-between gap-3 border-b border-gray-200 bg-white px-5 py-4 dark:border-gray-700 dark:bg-gray-800">
        <div class="min-w-0">
          <h2 :id="titleId" class="text-lg font-semibold">{{ preview.title }}</h2>
          <p class="mt-1 text-sm text-gray-600 [overflow-wrap:anywhere] dark:text-gray-300">{{ preview.scope }}</p>
          <p class="mt-1 text-xs text-gray-600 dark:text-gray-300">{{ countLabel }}</p>
        </div>
        <div class="flex items-center gap-3 text-sm">
          <JiraSearchLink v-if="preview.search" :url="preview.search" class="rounded-lg border border-gray-200 px-3 py-1.5 dark:border-gray-600">
            View in Jira
          </JiraSearchLink>
          <button type="button" autofocus aria-label="Close issue preview"
            class="cursor-pointer rounded p-1.5 text-gray-600 hover:bg-gray-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500 dark:text-gray-300 dark:hover:bg-gray-700"
            @click="$emit('close')"><X :size="18" aria-hidden="true" /></button>
        </div>
      </header>
      <p v-if="preview.incomplete" class="border-b border-gray-200 px-5 py-2 text-xs text-gray-600 dark:border-gray-700 dark:text-gray-300">
        This preview shows the issues verified in the Runs results.
      </p>
      <p v-if="loading" role="status" class="px-5 py-6 text-sm text-gray-600 dark:text-gray-300">Loading Jira details…</p>
      <template v-else>
        <JiraIssueTable :issues="rows" :label="preview.title" preview />
        <WorkflowPagination label="Issue preview pages" items="issues" :page="page" multiple-only
          @previous="goTo" @next="goTo" />
      </template>
    </dialog>
  </Teleport>
</template>

<script setup>
import { computed, onMounted, ref, useId } from 'vue'
import { X } from 'lucide-vue-next'
import JiraIssueTable from './JiraIssueTable.vue'
import JiraSearchLink from './JiraSearchLink.vue'
import WorkflowPagination from './WorkflowPagination.vue'
import { createJiraIssueDetailsLoader } from '../composables/useJiraIssueDetails'
import { useListPagination } from '../composables/useWorkflowPagination'
import { safeExternalUrl } from '../utils/external-url'

const { preview } = defineProps({ preview: { type: Object, required: true } })
defineEmits(['close'])

const dialog = ref(null)
const titleId = useId()
const loading = ref(true)
const issues = ref([])
const { rows, page, goTo } = useListPagination(issues)
const lookup = createJiraIssueDetailsLoader()
const number = new Intl.NumberFormat('en-US')
const countLabel = computed(() => {
  const distinct = preview.tickets.length
  const label = `${number.format(distinct)} unique Jira ${distinct === 1 ? 'issue' : 'issues'}`
  if (preview.occurrences == null) return label
  return `${number.format(preview.occurrences)} ${preview.occurrences === 1 ? 'occurrence' : 'occurrences'} across ${label}`
})

onMounted(async () => {
  dialog.value.showModal()
  const jira = safeExternalUrl(typeof preview.search === 'string' ? preview.search : preview.search?.url)
  const results = await Promise.all(preview.tickets.map(async ticket => {
    const details = await lookup(ticket.recordedKey || ticket.key)
    return {
      id: ticket.key,
      bug_key: ticket.key,
      jira_url: jira ? new URL(`/browse/${encodeURIComponent(ticket.key)}`, jira).href : null,
      error_summary: details?.summary || 'Summary unavailable',
      jiraDetails: details,
      jiraCreatedAt: Number.isFinite(Date.parse(details?.created)) ? details.created : null
    }
  }))
  issues.value = results.sort((a, b) => (Date.parse(b.jiraCreatedAt) || 0) - (Date.parse(a.jiraCreatedAt) || 0)
    || a.bug_key.localeCompare(b.bug_key, 'en', { numeric: true }))
  loading.value = false
})
</script>
