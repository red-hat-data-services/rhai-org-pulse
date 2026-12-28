<template>
  <section aria-labelledby="version-summary-heading" class="version-summary rounded-xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800">
    <header class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-b border-gray-100 px-4 py-2.5 dark:border-gray-700 sm:px-5">
      <h3 id="version-summary-heading" class="text-base font-semibold text-gray-900 dark:text-gray-100">Version summary</h3>
      <p class="text-xs text-gray-600 dark:text-gray-300">Counts include all matching runs across pages.</p>
    </header>

    <div aria-live="polite" class="grid gap-3 px-4 py-3 sm:px-5">
      <div class="summary-outcomes grid gap-4">
        <div class="min-w-0">
          <h4 class="text-sm font-semibold text-gray-900 dark:text-gray-100">Workflow outcomes</h4>
          <dl data-testid="summary-workflows" class="mt-0.5 flex flex-wrap items-baseline gap-x-1.5 text-xs text-gray-600 dark:text-gray-300">
            <dt>Recorded workflows</dt>
            <dd class="font-semibold tabular-nums">{{ formatCount(summary.workflows) }}<span v-if="summary.workflows == null" class="sr-only"> Count unavailable</span></dd>
          </dl>
          <p class="mt-0.5 text-xs text-gray-600 dark:text-gray-300">Counts each execution, including retries.</p>
          <div v-if="workflowState === 'ready'" class="outcome-content mt-2 grid items-center gap-3">
            <dl class="space-y-1 text-sm" aria-label="Recorded workflow outcomes">
              <div v-for="outcome in visibleWorkflowOutcomes" :key="outcome.key" class="flex flex-wrap items-baseline justify-between gap-x-3">
                <dt class="flex items-center gap-2 text-gray-800 dark:text-gray-100">
                  <span class="size-2 shrink-0 rounded-sm" :style="{ backgroundColor: outcome.color }" aria-hidden="true" />
                  {{ outcome.label }}
                </dt>
                <dd class="tabular-nums text-gray-700 dark:text-gray-200">
                  <span class="font-semibold">{{ formatCount(outcome.count) }}</span>
                  <span class="ml-1.5 text-xs text-gray-600 dark:text-gray-300">{{ formatPercent(outcome.count, summary.workflows) }}</span>
                </dd>
              </div>
            </dl>
            <OutcomeDonut :outcomes="visibleWorkflowOutcomes" unit="workflow executions" :label="workflowChartLabel"
              :pass-rate="formatPercent(summary.workflowOutcomes.passed, summary.workflows)" />
          </div>
          <p v-else class="mt-2 text-sm text-gray-600 dark:text-gray-300">{{ workflowNotices[workflowState] }}</p>
        </div>

        <div class="summary-tasks min-w-0 border-t border-gray-200 pt-3 dark:border-gray-700">
          <h4 class="text-sm font-semibold text-gray-900 dark:text-gray-100">Task outcomes</h4>
          <div class="outcome-content mt-2 grid items-center gap-3">
            <dl aria-label="Task outcomes" class="summary-task-cards grid gap-2">
              <div v-for="metric in taskMetrics" :key="metric.key" :data-testid="`summary-${metric.key}`"
                class="min-w-0 rounded-lg px-2.5 py-2 text-center"
                :class="summary[metric.key] > 0 ? 'text-[color:var(--wv-solid-foreground)]' : neutralCardClass"
                :style="summary[metric.key] > 0 ? { backgroundColor: metric.color } : undefined">
                <dt class="text-xs font-semibold">
                  {{ metric.label }}
                  <span v-if="metric.key !== 'tasks' && taskState === 'ready'" class="ml-0.5 inline-block font-normal tabular-nums">{{ formatPercent(summary[metric.key], summary.tasks) }}</span>
                </dt>
                <dd class="mt-0.5 text-xl font-bold leading-tight tabular-nums [overflow-wrap:anywhere]">
                  {{ formatCount(summary[metric.key]) }}<span v-if="summary[metric.key] == null" class="sr-only"> Count unavailable</span>
                </dd>
              </div>
            </dl>
            <OutcomeDonut v-if="taskState === 'ready'" :outcomes="taskOutcomes" unit="tasks" :pass-rate="formatPercent(summary.passed, summary.tasks)" />
            <p v-else class="text-center text-xs text-gray-600 dark:text-gray-300">{{ taskNotices[taskState] }}</p>
          </div>
        </div>
      </div>

      <section aria-labelledby="version-suite-coverage-heading" class="border-t border-gray-100 pt-2 dark:border-gray-700">
        <h4 id="version-suite-coverage-heading" class="text-sm font-semibold text-gray-900 dark:text-gray-100">Suite coverage</h4>
        <div class="mt-1 grid gap-1 text-sm text-gray-700 dark:text-gray-200">
          <dl v-if="summary.workflowCoverage?.verifiedRuns > 0" class="flex flex-wrap items-baseline justify-between gap-x-3">
            <dt>Planned workflows with a result</dt>
            <dd class="font-semibold tabular-nums">{{ formatCount(summary.workflowCoverage.recorded) }} / {{ formatCount(summary.workflowCoverage.planned) }}</dd>
          </dl>
          <dl data-testid="summary-workflow-missing" class="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3">
            <dt>No recorded results</dt>
            <dd class="text-right tabular-nums">
              <span class="font-semibold">{{ formatCount(summary.workflowCoverage?.missing) }}</span>
              <span v-if="summary.workflowCoverage?.missing != null && summary.workflowCoverage.unavailableRuns > 0" class="ml-1.5 text-xs"> confirmed</span>
            </dd>
            <dd v-if="coverageNotice" class="col-span-2 text-xs text-gray-600 dark:text-gray-300">{{ coverageNotice }}</dd>
          </dl>
        </div>
      </section>

      <div class="summary-context grid gap-2">
        <dl data-testid="summary-suiteRuns" class="grid min-w-0 content-center rounded-lg px-2.5 py-2 text-center" :class="neutralCardClass">
          <dt class="text-xs font-semibold">Runs</dt>
          <dd class="mt-0.5 text-lg font-bold leading-tight tabular-nums [overflow-wrap:anywhere]">{{ formatCount(summary.suiteRuns) }}</dd>
          <dd v-if="summary.suiteRuns == null" class="text-xs text-gray-600 dark:text-gray-300">Count unavailable</dd>
          <dd v-else-if="summary.workflowCoverage?.suiteRuns != null" class="text-xs text-gray-600 dark:text-gray-300">
            {{ formatCount(summary.workflowCoverage.suiteRuns) }} {{ summary.workflowCoverage.suiteRuns === 1 ? 'suite run' : 'suite runs' }}
          </dd>
        </dl>
        <section data-testid="summary-bugs" aria-labelledby="bug-occurrences-heading" class="min-w-0 rounded-lg px-3 py-2.5" :class="neutralCardClass">
          <div class="relative flex flex-wrap items-center gap-x-1.5 gap-y-1" @keydown.esc.stop="showBugHelp = false">
            <h4 id="bug-occurrences-heading" class="text-xs font-semibold">Bug occurrences</h4>
            <button type="button" aria-label="How bug occurrences are counted" :aria-controls="bugHelpId" :aria-expanded="showBugHelp"
              class="inline-flex size-6 items-center justify-center rounded-full text-gray-500 hover:bg-gray-200 hover:text-gray-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500 dark:text-gray-300 dark:hover:bg-gray-700 dark:hover:text-white"
              @click="showBugHelp = !showBugHelp">
              <InfoIcon aria-hidden="true" :size="15" />
            </button>
            <div v-show="showBugHelp" :id="bugHelpId"
              class="absolute inset-x-0 top-full z-20 mt-1 max-w-sm rounded-lg border border-gray-200 bg-white p-3 text-xs leading-relaxed text-gray-700 shadow-lg dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200">
              <p>Each Jira issue counts once per matching run.</p>
              <p class="mt-1.5">If one run opens an issue and a later run encounters it again, that counts as two occurrences and one unique Jira issue.</p>
            </div>
          </div>
          <dl class="mt-1 grid gap-1">
            <div class="flex flex-wrap items-baseline gap-x-1.5">
              <dt class="order-last text-xs text-gray-600 dark:text-gray-300">
                <span class="sr-only">Total bug occurrences</span>
                <span v-if="summary.bugOccurrences && summary.bugsIncomplete">Partial total</span>
                <span v-else-if="summary.bugOccurrences && summary.suiteRuns != null">
                  across {{ formatCount(summary.suiteRuns) }} matching {{ summary.suiteRuns === 1 ? 'run' : 'runs' }}
                </span>
                <span v-else-if="!summary.bugOccurrences">Counts unavailable.</span>
              </dt>
              <dd class="text-xl font-bold leading-tight tabular-nums">
                <RunBugCount :count="summary.bugOccurrences?.total" :available="showBugPreviews && Boolean(summary.bugPreviews?.total)"
                  label="Preview total Jira issues" @open="$emit('preview', 'total', $event)" />
              </dd>
            </div>
            <div class="flex flex-wrap gap-x-4 gap-y-1">
              <div v-for="{ key, label } in bugMetrics" :key="key" class="flex items-baseline gap-x-1.5 text-xs">
                <dt class="order-last text-gray-600 dark:text-gray-300">{{ label }}</dt>
                <dd class="font-semibold tabular-nums">
                  <RunBugCount :count="summary.bugOccurrences?.[key]" :available="showBugPreviews && Boolean(summary.bugPreviews?.[key])"
                    :label="key === 'opened' ? 'Preview new Jira issues' : 'Preview existing Jira issues'"
                    @open="$emit('preview', key, $event)" />
                </dd>
              </div>
            </div>
          </dl>
        </section>
      </div>
    </div>
  </section>
</template>

<script setup>
import '../styles/workflow-colors.css'
import { computed, ref, useId } from 'vue'
import { Info as InfoIcon } from 'lucide-vue-next'
import OutcomeDonut from './OutcomeDonut.vue'
import RunBugCount from './RunBugCount.vue'

const props = defineProps({ summary: { type: Object, required: true }, showBugPreviews: { type: Boolean, default: true } })
defineEmits(['preview'])
const bugHelpId = useId()
const showBugHelp = ref(false)
const bugMetrics = computed(() => [
  { key: 'opened', label: 'opened during a run' }, { key: 'existing', label: 'existing issues encountered' },
  ...(props.summary.bugOccurrences?.unknown > 0 ? [{ key: 'unknown', label: 'Unknown outcome' }] : [])
])

const formatter = new Intl.NumberFormat('en-US')
const formatCount = value => value == null ? '—' : formatter.format(value)
const neutralCardClass = 'bg-gray-50 text-gray-900 dark:bg-gray-900/45 dark:text-gray-100'
const outcomes = [
  { key: 'passed', label: 'Passed', color: 'var(--wv-pass)' },
  { key: 'failed', label: 'Failed', color: 'var(--wv-fail)' },
  { key: 'skipped', label: 'Skipped', color: 'var(--wv-skip)' }
]
const taskMetrics = [{ key: 'tasks', label: 'Total tasks', color: 'var(--wv-unknown)' }, ...outcomes]
const workflowMetrics = [
  ...outcomes,
  { key: 'errors', label: 'Execution errors', color: 'var(--wv-error)' },
  { key: 'unknown', label: 'Unknown verdict', color: 'var(--wv-unknown)' },
]
const taskOutcomes = computed(() => outcomes.map(outcome => ({ ...outcome, count: props.summary[outcome.key] })))
const workflowOutcomes = computed(() => workflowMetrics.map(outcome => ({ ...outcome, count: props.summary.workflowOutcomes?.[outcome.key] })))
const visibleWorkflowOutcomes = computed(() => workflowOutcomes.value.filter((outcome, index) =>
  index < outcomes.length || outcome.count > 0))
const workflowChartLabel = computed(() => {
  const breakdown = visibleWorkflowOutcomes.value.map(outcome => `${outcome.label} ${formatCount(outcome.count)}`).join(', ')
  return `${formatCount(props.summary.workflows)} recorded workflow executions. ${breakdown}.`
})
const taskState = computed(() => distributionState(props.summary.tasks, taskOutcomes.value))
const workflowState = computed(() => distributionState(props.summary.workflows, workflowOutcomes.value))
const coverageNotice = computed(() => {
  const coverage = props.summary.workflowCoverage
  if (!coverage) return 'Suite coverage is unavailable.'
  const { unavailableRuns } = coverage
  if (coverage.suiteRuns === 0) return unavailableRuns ? 'Suite plans could not be verified.' : 'No suite plans match these filters.'
  if (!unavailableRuns) return ''
  return `Suite coverage is unavailable for ${formatCount(unavailableRuns)} ${unavailableRuns === 1 ? 'run' : 'runs'}.`
})
const taskNotices = {
  unavailable: 'Some task counts are unavailable.',
  mismatch: 'Task outcomes do not add up to Total tasks.',
  empty: 'No tasks recorded',
}
const workflowNotices = {
  unavailable: 'Workflow outcome counts are unavailable.',
  mismatch: 'Workflow outcomes do not add up to recorded executions.',
  empty: 'No workflow executions recorded.',
}

function distributionState(total, entries) {
  const counts = entries.map(entry => entry.count)
  if (![total, ...counts].every(value => Number.isSafeInteger(value) && value >= 0)) return 'unavailable'
  if (counts.reduce((sum, value) => sum + value, 0) !== total) return 'mismatch'
  return total === 0 ? 'empty' : 'ready'
}

function formatPercent(count, total) {
  const rounded = Math.round(count / total * 100)
  if (rounded === 100 && count < total) return '>99%'
  if (rounded === 0 && count > 0) return '<1%'
  return `${rounded}%`
}
</script>

<style scoped>
.version-summary {
  container-type: inline-size;
}
@container (min-width: 14rem) {
  .summary-task-cards {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@container (min-width: 24rem) {
  .summary-context {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@container (min-width: 29rem) {
  .outcome-content {
    grid-template-columns: minmax(0, 1fr) 7rem;
  }
}
@container (min-width: 46rem) {
  .summary-outcomes {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .summary-tasks {
    border-top-width: 0;
    border-inline-start-width: 1px;
    padding-block-start: 0;
    padding-inline-start: 1rem;
  }
}
@container (min-width: 64rem) {
  .summary-task-cards {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}
</style>
