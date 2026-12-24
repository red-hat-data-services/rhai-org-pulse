<template>
  <div class="mb-4">
    <div class="relative mb-1 ml-auto w-fit" @keydown.esc.stop="showHelp = false">
      <button type="button" aria-label="How Jira counts are calculated" :aria-controls="helpId" :aria-expanded="showHelp"
        class="block cursor-pointer rounded-full p-1 text-gray-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500 dark:text-gray-400"
        @click="showHelp = !showHelp">
        <InfoIcon :size="18" />
      </button>
      <div v-show="showHelp" :id="helpId"
        class="absolute right-0 z-10 mt-2 w-80 max-w-[calc(100vw-3rem)] rounded-lg border border-gray-200 bg-white p-4 text-sm text-gray-700 shadow-lg dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200">
        <p class="font-semibold">The Jira and run counts can differ.</p>
        <p class="mt-2">Unique Jira Issues and the charts use the Jira reporter query. A selected RHOAI version matches Jira’s Affects versions. The table and occurrence counts use the selected run filters.</p>
        <p class="mt-2">Selecting a test limits the Jira summary to tickets linked to its filtered runs. Jira’s reporter and version rules can still exclude some of those tickets.</p>
        <p class="mt-2">Each finding either opened a Jira ticket, matched a known ticket, or had no recorded outcome. The same ticket can appear in several findings.</p>
        <p class="mt-2">Each Jira ticket counts once. Closed includes Jira’s Done status category. When displayed, internal bugs are included in the status counts. Assignment applies to open bugs.</p>
        <p class="mt-2">Select a count to open its Jira search. Each linked ticket appears once in Jira.</p>
        <p class="mt-2">If validation files ticket A, encounters it twice again, and encounters an older ticket B once, the runs show 4 occurrences, 1 new filing, and 3 matches to existing issues.</p>
      </div>
    </div>

    <div role="group" aria-label="Jira issue counts" class="grid gap-3 lg:grid-cols-2">
      <section :aria-labelledby="`${helpId}-occurrences`" :class="cardClass">
        <div class="self-center">
          <p :class="totalClass">
            <JiraCountLink :value="loading ? null : counts.total" :url="occurrenceLinks?.total" label="tickets from all occurrences" />
          </p>
          <h3 :id="`${helpId}-occurrences`" :class="headingClass">Issue Occurrences</h3>
          <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">From run records</p>
        </div>
        <dl class="grid content-center gap-2 text-sm sm:border-l sm:border-gray-100 sm:pl-5 dark:sm:border-gray-700/60">
          <div :class="rowClass">
            <dt>New Jira issues</dt>
            <dd :class="valueClass"><JiraCountLink :value="loading ? null : counts.opened" :url="occurrenceLinks?.opened" label="newly filed issues" /></dd>
          </div>
          <div :class="rowClass">
            <dt>Matches to existing issues</dt>
            <dd :class="valueClass"><JiraCountLink :value="loading ? null : existingCount" :url="occurrenceLinks?.existing" label="matched existing issues" /></dd>
          </div>
          <div v-if="!loading && otherOccurrences > 0" :class="rowClass">
            <dt>Outcome unavailable</dt>
            <dd :class="valueClass"><JiraCountLink :value="otherOccurrences" :url="occurrenceLinks?.outcomeUnknown" label="issues with an unavailable finding outcome" /></dd>
          </div>
        </dl>
      </section>

      <section :aria-labelledby="`${helpId}-tickets`" :class="cardClass">
        <div>
          <p :class="totalClass">
            <JiraCountLink :value="tickets?.total" :url="ticketLinks?.total" label="all unique issues" />
          </p>
          <h3 :id="`${helpId}-tickets`" :class="headingClass">Unique Jira Issues</h3>
          <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">From Jira</p>
        </div>
        <dl v-if="tickets" class="grid content-start gap-2 text-sm sm:border-l sm:border-gray-100 sm:pl-5 dark:sm:border-gray-700/60">
          <div class="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-gray-700 dark:text-gray-200">
            <dt>Open</dt>
            <dd :class="valueClass"><JiraCountLink :value="tickets.open" :url="ticketLinks?.open" label="open issues" /></dd>
            <dd class="col-span-2 ml-1 border-l border-gray-200 pl-3 text-xs text-gray-600 dark:border-gray-600 dark:text-gray-300">
              <p><JiraCountLink :value="tickets.openBugs.total" :url="ticketLinks?.openBugs" label="open bugs" suffix="open bugs" /></p>
              <div class="mt-0.5 flex flex-wrap gap-x-3 gap-y-1 tabular-nums">
                <JiraCountLink :value="tickets.openBugs.unassigned" :url="ticketLinks?.unassigned ?? breakdown?.unassignedUrl"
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
          {{ statusLoading ? 'Loading Jira summary…' : 'Jira summary unavailable.' }}
        </p>
      </section>
    </div>
  </div>
</template>

<script setup>
import { computed, ref, useId } from 'vue'
import { Info as InfoIcon } from 'lucide-vue-next'
import JiraCountLink from './JiraCountLink.vue'

const props = defineProps({
  counts: { type: Object, required: true },
  existingCount: { type: Number, required: true },
  breakdown: { type: Object, default: null },
  occurrenceLinks: { type: Object, default: null },
  loading: { type: Boolean, default: false },
  statusLoading: { type: Boolean, default: false }
})

const cardClass = 'grid gap-3 rounded-xl border border-gray-100 bg-white p-4 shadow-sm sm:grid-cols-[minmax(7rem,0.8fr)_minmax(0,1.2fr)] dark:border-gray-700/60 dark:bg-gray-800'
const totalClass = 'text-3xl font-bold leading-none tracking-tight tabular-nums text-gray-900 dark:text-gray-100'
const headingClass = 'mt-2 text-sm font-semibold text-gray-600 dark:text-gray-300'
const rowClass = 'flex items-baseline justify-between gap-3 text-gray-700 dark:text-gray-200'
const valueClass = 'shrink-0 text-right font-semibold tabular-nums text-gray-900 dark:text-gray-100'
const helpId = useId()
const showHelp = ref(false)
const tickets = computed(() => props.breakdown?.tickets)
const ticketLinks = computed(() => props.breakdown?.ticketLinks)
const otherOccurrences = computed(() => props.counts.total - props.counts.opened - props.existingCount)
</script>
