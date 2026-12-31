<template>
  <div v-if="issues.length" class="jira-ticket-table">
    <table :aria-label="label" class="w-full table-fixed text-left">
      <thead class="border-b border-gray-200 bg-gray-50 text-xs font-semibold text-gray-600 dark:border-gray-700 dark:bg-gray-900/30 dark:text-gray-300">
        <tr>
          <th scope="col" class="px-3 py-2 sm:px-4">Issue</th>
          <th scope="col" class="jira-status px-3 py-2">Jira status</th>
          <th scope="col" class="jira-assignee px-3 py-2">Assignee</th>
          <th scope="col" aria-sort="descending" class="jira-date px-3 py-2 text-right sm:px-4">
            <span class="inline-flex items-center justify-end gap-1">Jira Created <ArrowDownIcon :size="12" class="shrink-0" aria-hidden="true" /></span>
          </th>
        </tr>
      </thead>
      <tbody class="divide-y divide-gray-100 dark:divide-gray-700/60">
        <JiraIssueDetails v-for="issue in issues" :key="issue.id" :issue="issue" v-slot="{ status, assignee, loading: loadingDetails }">
          <tr class="hover:bg-gray-50/70 focus-within:bg-gray-50/70 dark:hover:bg-gray-900/25 dark:focus-within:bg-gray-900/25">
            <td class="align-top">
              <BugRow :bug="issue" compact :show-fbc="!preview" :preview="preview" @open-test="$emit('open-test', $event)">
                <template #secondary>
                  <p v-if="issue.issueSource" class="mt-1 text-xs text-gray-600 dark:text-gray-300 [overflow-wrap:anywhere]">
                    <span v-if="issue.jiraDetails?.priority">{{ issue.jiraDetails.priority }}<template v-if="issue.jiraDetails.components"> · </template></span>
                    <span v-if="issue.jiraDetails?.components">{{ issue.jiraDetails.components.join(', ') || 'No component' }}</span>
                  </p>
                  <dl class="jira-inline-details mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-0.5 text-xs [overflow-wrap:anywhere]">
                    <dt class="text-gray-500 dark:text-gray-400">Jira status</dt>
                    <dd class="font-medium text-gray-800 dark:text-gray-200">{{ loadingDetails ? 'Loading…' : status || 'Unavailable' }}</dd>
                    <dt class="text-gray-500 dark:text-gray-400">Assignee</dt>
                    <dd class="text-gray-800 dark:text-gray-200">{{ loadingDetails ? 'Loading…' : assignee }}</dd>
                    <dt class="text-gray-500 dark:text-gray-400">Created</dt>
                    <dd class="tabular-nums text-gray-800 dark:text-gray-200">
                      <time v-if="issue.jiraCreatedAt" :datetime="issue.jiraCreatedAt">{{ jiraDate.format(new Date(issue.jiraCreatedAt)) }}</time>
                      <span v-else aria-label="Jira creation date unavailable">Unavailable</span>
                    </dd>
                  </dl>
                </template>
                <template v-if="issue.issueSource" #runs>
                  <div class="mt-2 text-xs text-gray-600 dark:text-gray-300">
                    <button v-if="issue.linkedRuns?.length === 1" type="button"
                      class="break-all text-left font-medium text-blue-700 underline dark:text-blue-400"
                      @click="$emit('open-run', issue.linkedRuns[0])">Run ID: {{ issue.linkedRuns[0].invocation_id }}</button>
                    <details v-else-if="issue.linkedRuns?.length > 1">
                      <summary class="cursor-pointer text-blue-700 underline dark:text-blue-400">{{ issue.linkedRuns.length }} matching runs</summary>
                      <ul class="mt-1 space-y-1">
                        <li v-for="run in issue.linkedRuns" :key="run.execution_id">
                          <button type="button" class="break-all text-left text-blue-700 underline dark:text-blue-400"
                            @click="$emit('open-run', run)">Run ID: {{ run.invocation_id }}</button>
                        </li>
                      </ul>
                    </details>
                    <span v-else>{{ issue.runRecorded ? 'Run link unavailable' : issue.issueSource === 'unclassified' ? 'Run history unavailable' : 'No matching runs' }}</span>
                  </div>
                </template>
              </BugRow>
            </td>
            <td class="jira-status px-3 py-3 align-top text-sm [overflow-wrap:anywhere]">
              <span v-if="status" class="inline-block max-w-full rounded-md bg-gray-100 px-2 py-0.5 text-xs font-semibold text-gray-800 dark:bg-gray-700 dark:text-gray-100">{{ status }}</span>
              <span v-else class="text-xs text-gray-500 dark:text-gray-400">{{ loadingDetails ? 'Loading…' : 'Unavailable' }}</span>
            </td>
            <td class="jira-assignee px-3 py-3 align-top text-sm [overflow-wrap:anywhere]"
              :class="loadingDetails || assignee === 'Unavailable' ? 'text-gray-500 dark:text-gray-400' : 'text-gray-800 dark:text-gray-200'">
              {{ loadingDetails ? 'Loading…' : assignee }}
            </td>
            <td class="jira-date px-3 py-3 text-right align-top text-xs tabular-nums text-gray-600 dark:text-gray-300 sm:px-4">
              <time v-if="issue.jiraCreatedAt" :datetime="issue.jiraCreatedAt" :title="issue.jiraCreatedAt">{{ jiraDate.format(new Date(issue.jiraCreatedAt)) }}</time>
              <span v-else aria-label="Jira creation date unavailable">—</span>
            </td>
          </tr>
        </JiraIssueDetails>
      </tbody>
    </table>
  </div>
  <p v-else-if="!loading" class="px-6 py-10 text-center text-sm text-gray-500 dark:text-gray-400">No Jira issues match the current filters</p>
</template>

<script setup>
import { ArrowDown as ArrowDownIcon } from 'lucide-vue-next'
import BugRow from './BugRow.vue'
import JiraIssueDetails from './JiraIssueDetails.vue'

defineProps({
  issues: { type: Array, required: true },
  label: { type: String, required: true },
  loading: Boolean,
  preview: Boolean
})
defineEmits(['open-test', 'open-run'])

const jiraDate = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' })
</script>

<style scoped>
.jira-ticket-table {
  container-type: inline-size;
}
.jira-status,
.jira-assignee,
.jira-date {
  display: none;
}
@container (min-width: 46rem) {
  .jira-status {
    display: table-cell;
    width: 8.5rem;
  }
  .jira-assignee {
    display: table-cell;
    width: 11rem;
  }
  .jira-date {
    display: table-cell;
    width: 8rem;
  }
  .jira-inline-details {
    display: none;
  }
}
</style>
