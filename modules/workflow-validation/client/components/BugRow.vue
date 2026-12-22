<template>
  <div v-if="isVisibleFinding(bug)" class="px-6 py-4 border-l-4" :class="accent">
    <div class="flex items-start gap-3 flex-wrap">
      <a
        v-if="safeExternalUrl(bug.jira_url)"
        :href="safeExternalUrl(bug.jira_url)"
        target="_blank"
        rel="noopener"
        class="font-mono font-semibold text-sm text-blue-600 dark:text-blue-400 hover:underline shrink-0"
      >{{ bug.bug_key }}</a>
      <span v-else-if="bug.bug_key" class="shrink-0 font-mono text-sm font-semibold text-gray-700 dark:text-gray-200">{{ bug.bug_key }}</span>
      <span v-if="bug.occurrenceCount > 1" class="text-xs text-gray-500 dark:text-gray-400">{{ bug.occurrenceCount }} occurrences</span>
      <span
        class="wv-tinted-badge inline-block px-2.5 py-0.5 rounded-full text-[0.68rem] font-semibold"
        :style="{ '--wv-tone': `var(--wv-${issueOutcome.tone})` }"
        :title="issueOutcome.detail"
      >{{ issueOutcome.label }}</span>

      <p class="flex-1 min-w-0 break-words text-sm text-gray-700 dark:text-gray-300 sm:min-w-[200px]">{{ bug.error_summary || '—' }}</p>
    </div>
    <div class="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-xs text-gray-500 dark:text-gray-400">
      <span v-if="bug.category">Finding category: {{ String(bug.category).replaceAll('_', ' ') }}</span>
      <span v-if="bug.rhoaieng_component || bug.component">Jira component: {{ bug.rhoaieng_component || bug.component }}</span>
      <span v-if="bug.execution_rhoai_version || bug.rhoai_version">Version {{ bug.execution_rhoai_version || bug.rhoai_version }}</span>
      <span v-if="bug.workflow">Test: {{ bug.workflow }}</span>
      <JiraIssueDetails v-if="hasJiraId(bug)" :issue="bug" />
      <span v-else-if="bug.status">Status: {{ bug.status }}</span>
      <span v-if="bug.confidence">Confidence: {{ bug.confidence }}</span>
      <span v-if="showFbc">FBC fragment <RunFbcReference :fragment="bug.fbcFragment" /></span>
      <button v-if="bug.execution_id" class="font-medium text-blue-600 hover:underline dark:text-blue-400" @click="$emit('open-test', bug.execution_id)">View test execution →</button>
    </div>
    <details v-if="hasDetails" class="mt-3 text-sm">
      <summary class="w-fit cursor-pointer select-none font-medium text-blue-600 hover:underline dark:text-blue-400">
        Finding details
      </summary>
      <div class="mt-3 rounded-lg bg-gray-50 p-4 dark:bg-gray-900/40">
        <dl v-if="detailFacts.length" class="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
          <div v-for="fact in detailFacts" :key="fact.label">
            <dt class="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">{{ fact.label }}</dt>
            <dd class="mt-0.5 text-gray-800 dark:text-gray-200">{{ fact.value }}</dd>
          </div>
        </dl>
        <div v-if="bug.reasoning" class="mt-4 first:mt-0">
          <h4 class="font-semibold text-gray-800 dark:text-gray-200">Why this was classified</h4>
          <p class="mt-1 whitespace-pre-line text-gray-600 dark:text-gray-300">{{ bug.reasoning }}</p>
        </div>
        <div v-if="bug.workaround" class="mt-4">
          <h4 class="font-semibold text-gray-800 dark:text-gray-200">Workaround</h4>
          <p class="mt-1 whitespace-pre-line text-gray-600 dark:text-gray-300">{{ bug.workaround }}</p>
        </div>
        <div v-if="bug.suggested_remediation" class="mt-4">
          <h4 class="font-semibold text-gray-800 dark:text-gray-200">Suggested remediation</h4>
          <p class="mt-1 whitespace-pre-line text-gray-600 dark:text-gray-300">{{ bug.suggested_remediation }}</p>
        </div>
        <a
          v-if="safeExternalUrl(bug.spec_fix_mr_url)"
          :href="safeExternalUrl(bug.spec_fix_mr_url)"
          target="_blank"
          rel="noopener"
          class="mt-4 inline-block font-medium text-blue-600 hover:underline dark:text-blue-400"
        >Open spec-fix merge request</a>
      </div>
    </details>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import '../styles/workflow-colors.css'
import RunFbcReference from './RunFbcReference.vue'
import JiraIssueDetails from './JiraIssueDetails.vue'
import { safeExternalUrl } from '../utils/external-url'
import { hasJiraId, isVisibleFinding } from '../utils/product-bugs'
const props = defineProps({
  bug: { type: Object, required: true },
  showFbc: { type: Boolean, default: false }
})
defineEmits(['open-test'])

const issueOutcome = computed(() => {
  if (props.bug.source === 'jira' && !props.bug.execution_id) return {
    label: 'Run link unavailable',
    detail: 'The Jira ticket was filed from a test finding. Its run link is unavailable.',
    tone: 'unknown'
  }
  if (!hasJiraId(props.bug)) return {
    label: {
      SPEC_DEFECT: 'Test specification defect'
    }[props.bug.category] || 'Root-cause finding',
    detail: 'This finding has no linked Jira issue.',
    tone: 'unknown'
  }
  if (props.bug.action === 'FILED' || props.bug.opened) return {
    label: 'New Jira issue opened',
    detail: `${props.bug.bug_key} was opened for this finding.`,
    tone: 'new'
  }
  if (props.bug.action === 'EXISTING' || props.bug.action === 'MATCH') return {
    label: 'Existing Jira issue encountered',
    detail: `This occurrence matched the previously reported issue ${props.bug.bug_key}; no new issue was opened.`,
    tone: 'existing'
  }
  return {
    label: 'Jira handling unknown',
    detail: `The telemetry identifies ${props.bug.bug_key}, but does not say whether the issue was new or pre-existing.`,
    tone: 'unknown'
  }
})

const detailFacts = computed(() => [
  { label: 'Severity', value: props.bug.severity },
  { label: 'Reproducibility', value: props.bug.reproducibility },
  { label: 'Affected page', value: props.bug.affected_page },
  { label: 'Recorded status', value: props.bug.status },
  { label: 'Resolution', value: props.bug.resolution }
].filter((fact) => fact.value))

const hasDetails = computed(() => detailFacts.value.length > 0 || Boolean(
  props.bug.reasoning || props.bug.workaround || props.bug.suggested_remediation || props.bug.spec_fix_mr_url
))

// Left accent echoes the report's priority stripe, keyed off category.
const accent = computed(() => {
  const c = String(props.bug.category || '').toUpperCase()
  if (c === 'PRODUCT_BUG' || c === 'UX_DEFECT') return 'border-red-500'
  if (c === 'SPEC_DEFECT') return 'border-yellow-500'
  return 'border-gray-300 dark:border-gray-600'
})
</script>
