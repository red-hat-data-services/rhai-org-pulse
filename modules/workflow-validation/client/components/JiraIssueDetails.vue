<template>
  <span v-if="issue.bug_key" class="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-gray-600 dark:text-gray-400">
    <span v-if="loading">Loading Jira details…</span>
    <template v-else>
      <span>Jira status: {{ details?.status || 'Unavailable' }}</span>
      <span>Assignee: {{ details?.assignee === null ? 'Unassigned' : details?.assignee || 'Unavailable' }}</span>
    </template>
  </span>
</template>

<script setup>
import { inject, ref, shallowRef, watch } from 'vue'
import { JIRA_ISSUE_DETAILS } from '../composables/useJiraIssueDetails'

const props = defineProps({ issue: { type: Object, required: true } })
const load = inject(JIRA_ISSUE_DETAILS, null)
const details = shallowRef(null)
const loading = ref(false)

watch(() => props.issue, async (issue, _, onCleanup) => {
  details.value = issue.jiraDetails ?? null
  loading.value = Boolean(issue.bug_key && issue.jiraDetails === undefined && load)
  if (!loading.value) return
  let active = true
  onCleanup(() => { active = false })
  const result = await load(issue.bug_key)
  if (active) {
    details.value = result
    loading.value = false
  }
}, { immediate: true })
</script>
