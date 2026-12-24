<template>
  <section aria-labelledby="open-priority-bugs-heading" class="mb-4 min-w-0 rounded-xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800">
    <div class="px-3 py-2 sm:px-4">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h3 id="open-priority-bugs-heading" class="font-semibold text-gray-900 dark:text-gray-100">Open Blocker and Critical bugs</h3>
        <button type="button" class="rounded border border-gray-200 px-2.5 py-1 text-sm dark:border-gray-600"
          :disabled="loading" @click="$emit('refresh')">Refresh<span class="sr-only"> high-priority Jira bugs</span></button>
      </div>
      <p v-if="loading" role="status" class="mt-1.5 text-sm text-gray-600 dark:text-gray-300">Loading high-priority Jira bugs…</p>
      <template v-else-if="hasCount">
        <div class="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-0.5" aria-live="polite">
          <p class="text-2xl font-bold leading-tight tracking-tight tabular-nums" :class="summary.total > 0 ? 'text-red-800 dark:text-red-300' : 'text-gray-900 dark:text-gray-100'">
            <JiraCountLink :value="summary.total" :url="summary.links?.total" label="open blocker and critical bugs" />
            <span v-if="summary.incomplete" class="text-sm font-medium">&nbsp;verified</span>
          </p>
          <p v-if="summary.blocker != null && summary.critical != null" class="text-sm tabular-nums text-gray-700 dark:text-gray-200">
            <JiraCountLink :value="summary.blocker" :url="summary.links?.blocker" label="open blocker bugs" suffix="Blocker" />
            · <JiraCountLink :value="summary.critical" :url="summary.links?.critical" label="open critical bugs" suffix="Critical" />
          </p>
        </div>
        <p v-if="summary.incomplete" role="status" class="mt-1.5 text-sm text-amber-800 dark:text-amber-200">Some linked Jira bugs could not be verified. Use Refresh to retry.</p>
        <p v-else-if="summary.total === 0" class="mt-1.5 text-sm text-gray-600 dark:text-gray-300">No open Blocker or Critical bugs match these filters.</p>
      </template>
      <p v-else role="status" class="mt-1.5 text-sm text-gray-600 dark:text-gray-300">Count unavailable. Use Refresh to retry.</p>
    </div>

    <ul v-if="issues.length" aria-label="Open high-priority Jira bugs" class="divide-y divide-gray-100 border-t border-gray-100 dark:divide-gray-700 dark:border-gray-700">
      <li v-for="issue in visibleIssues" :key="issue.key" class="grid min-w-0 gap-x-4 gap-y-2 px-4 py-3 text-sm sm:px-5 lg:grid-cols-[10rem_minmax(0,1fr)_minmax(0,10rem)_7rem]">
        <div class="flex flex-wrap items-baseline gap-x-2 gap-y-1 [overflow-wrap:anywhere]">
          <a v-if="issue.url" :href="issue.url" target="_blank" rel="noopener noreferrer"
            class="font-semibold text-primary-700 underline underline-offset-2 hover:text-primary-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-500 dark:text-primary-300">
            {{ issue.key }}<span class="sr-only"> (opens in a new tab)</span>
          </a>
          <span v-else class="font-semibold text-gray-900 dark:text-gray-100">{{ issue.key }}</span>
          <span class="text-xs font-semibold" :class="issue.priority === 'Blocker' ? 'text-rose-800 dark:text-rose-300' : 'text-red-700 dark:text-red-300'">{{ issue.priority }}</span>
          <span class="basis-full text-xs text-gray-600 dark:text-gray-300">Jira status: {{ issue.statusName || 'Unavailable' }}</span>
        </div>
        <dl class="grid min-w-0 grid-cols-2 gap-x-4 gap-y-2 lg:contents">
          <div class="col-span-full min-w-0 lg:col-span-1">
            <dt class="text-xs text-gray-600 dark:text-gray-300">{{ issue.workflows?.length ? 'Affected workflows' : 'Summary' }}</dt>
            <dd class="text-gray-900 [overflow-wrap:anywhere] dark:text-gray-100">{{ issue.workflowLabel }}</dd>
          </div>
          <div class="min-w-0">
            <dt class="text-xs text-gray-600 dark:text-gray-300">Assignee</dt>
            <dd class="text-gray-900 [overflow-wrap:anywhere] dark:text-gray-100">{{ issue.assignee }}</dd>
          </div>
          <div class="min-w-0">
            <dt class="text-xs text-gray-600 dark:text-gray-300">Age since filed</dt>
            <dd class="tabular-nums text-gray-900 dark:text-gray-100">
              <time v-if="issue.age" :datetime="issue.createdAt">{{ issue.age }}</time>
              <span v-else>Unavailable</span>
            </dd>
          </div>
        </dl>
      </li>
    </ul>
    <WorkflowPagination label="High-priority Jira issue pages" items="issues" :page="page" :loading="loading" multiple-only
      @previous="goToPage" @next="goToPage" />
  </section>
</template>

<script setup>
import { computed } from 'vue'
import JiraCountLink from './JiraCountLink.vue'
import WorkflowPagination from './WorkflowPagination.vue'
import { useListPagination } from '../composables/useWorkflowPagination'
import { safeExternalUrl } from '../utils/external-url'

const props = defineProps({ summary: { type: Object, default: null }, loading: { type: Boolean, default: false } })
defineEmits(['refresh'])
const formatter = new Intl.NumberFormat('en-US')
const formatCount = value => formatter.format(value)
const hasCount = computed(() => Number.isSafeInteger(props.summary?.total)
  && (props.summary.total > 0 || (props.summary.total === 0 && !props.summary.incomplete)))
const issues = computed(() => (props.summary?.issues ?? []).map(issue => ({
  ...issue,
  url: safeExternalUrl(issue.url),
  workflowLabel: issue.workflows?.join(', ') || issue.summary || 'Unavailable',
  age: filedAge(issue.createdAt),
})))
const { rows: visibleIssues, page, goTo: goToPage } = useListPagination(issues, [() => props.summary])

function filedAge(createdAt) {
  const elapsed = Date.now() - Date.parse(createdAt)
  if (!Number.isFinite(elapsed) || elapsed < 0) return null
  const days = Math.floor(elapsed / 86_400_000)
  if (days === 0) return 'Less than a day'
  return days === 1 ? '1 day' : `${formatCount(days)} days`
}
</script>
