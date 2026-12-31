<template>
  <section :aria-labelledby="headingId"
    class="mb-4 grid gap-3 rounded-xl border border-gray-100 bg-white p-4 shadow-sm sm:grid-cols-[minmax(7rem,0.8fr)_minmax(0,1.2fr)] dark:border-gray-700/60 dark:bg-gray-800">
    <div>
      <p :class="totalClass">
        <JiraCountLink :value="tickets?.total" :url="ticketLinks?.total" label="all unique issues" />
      </p>
      <div class="relative mt-1 flex w-fit items-center gap-1.5" @keydown.esc.stop="showHelp = false">
        <h3 :id="headingId" class="text-sm font-semibold text-gray-600 dark:text-gray-300">Unique Jira Issues</h3>
        <button type="button" aria-label="How Jira counts are calculated" :aria-controls="helpId" :aria-expanded="showHelp"
          class="rounded-full p-1 text-gray-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500 dark:text-gray-400"
          @click="showHelp = !showHelp">
          <InfoIcon aria-hidden="true" :size="16" />
        </button>
        <div v-if="showHelp" :id="helpId"
          class="absolute left-0 top-full z-10 mt-1 w-80 max-w-[calc(100vw-4rem)] rounded-lg border border-gray-200 bg-white p-3 text-sm text-gray-700 shadow-lg dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200">
          <p>The summary and table combine Jira search results with issues linked to matching runs. Each Jira issue counts once. The Jira search uses Affects Version. Runs use the version they executed.</p>
          <p class="mt-2">Closed uses Jira’s Done status category. The assignment counts cover open bugs.</p>
        </div>
      </div>
      <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">Jira + Runs</p>
      <p v-if="sources && (!sources.jira || !sources.runs)" role="status" class="mt-2 text-xs text-amber-800 dark:text-amber-300">
        {{ sources.jira ? 'Run records' : 'The Jira search' }} unavailable. Showing available issues.
      </p>
      <p v-else-if="sources?.runLinks === false" role="status" class="mt-2 text-xs text-amber-800 dark:text-amber-300">
        Run links are temporarily unavailable.
      </p>
    </div>
    <dl v-if="tickets" class="grid content-start gap-2 text-sm sm:border-l sm:border-gray-100 sm:pl-5 dark:sm:border-gray-700/60">
      <div class="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-gray-700 dark:text-gray-200">
        <dt>Open</dt>
        <dd :class="valueClass"><JiraCountLink :value="tickets.open" :url="ticketLinks?.open" label="open issues" /></dd>
        <dd class="col-span-2 ml-1 border-l border-gray-200 pl-3 text-xs text-gray-600 dark:border-gray-600 dark:text-gray-300">
          <p><JiraCountLink :value="tickets.openBugs.total" :url="ticketLinks?.openBugs" label="open bugs" suffix="open bugs" /></p>
          <div class="mt-0.5 flex flex-wrap gap-x-3 gap-y-1 tabular-nums">
            <JiraCountLink :value="tickets.openBugs.unassigned" :url="ticketLinks?.unassigned"
              label="unassigned bugs" suffix="unassigned" />
            <JiraCountLink :value="tickets.openBugs.assigned" :url="ticketLinks?.assigned" label="assigned open bugs" suffix="assigned" />
            <JiraCountLink v-if="tickets.openBugs.assignmentUnknown" :value="tickets.openBugs.assignmentUnknown"
              :url="ticketLinks?.assignmentUnknown" label="open bugs with unavailable assignment" suffix="assignment unavailable" />
          </div>
        </dd>
      </div>
      <div :class="rowClass">
        <dt>Closed</dt>
        <dd :class="valueClass"><JiraCountLink :value="tickets.closed" :url="ticketLinks?.closed" label="closed issues" /></dd>
      </div>
      <div v-if="tickets.statusUnknown" :class="rowClass">
        <dt>Status unavailable</dt>
        <dd :class="valueClass"><JiraCountLink :value="tickets.statusUnknown" :url="ticketLinks?.statusUnknown" label="issues with unavailable status" /></dd>
      </div>
      <div v-if="tickets.internal" :class="rowClass">
        <dt>Of which internal</dt>
        <dd :class="valueClass"><JiraCountLink :value="tickets.internal" :url="ticketLinks?.internal" label="internal issues" /></dd>
      </div>
    </dl>
    <p v-else class="self-center text-sm text-gray-500 sm:border-l sm:border-gray-100 sm:pl-5 dark:text-gray-400 dark:sm:border-gray-700/60">
      Jira summary unavailable.
    </p>
  </section>
</template>

<script setup>
import { computed, ref, useId } from 'vue'
import { Info as InfoIcon } from 'lucide-vue-next'
import JiraCountLink from './JiraCountLink.vue'

const props = defineProps({
  summary: { type: Object, default: null },
  sources: { type: Object, default: null }
})
const headingId = useId()
const helpId = useId()
const showHelp = ref(false)
const tickets = computed(() => props.summary?.tickets)
const ticketLinks = computed(() => props.summary?.ticketLinks)
const totalClass = 'text-3xl font-bold leading-none tracking-tight tabular-nums text-gray-900 dark:text-gray-100'
const rowClass = 'flex items-baseline justify-between gap-3 text-gray-700 dark:text-gray-200'
const valueClass = 'shrink-0 text-right font-semibold tabular-nums text-gray-900 dark:text-gray-100'
</script>
