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
        <p class="font-semibold">The counts use the active filters.</p>
        <p class="mt-2">Each finding either opened a Jira ticket, matched a known ticket, or had no recorded outcome. The same ticket can appear in several findings.</p>
        <p class="mt-2">Each Jira ticket counts once. Closed includes Jira’s Done status category. When displayed, internal bugs are included in the status counts. Assignment applies to open bugs.</p>
        <p class="mt-2">Select a count to open its Jira search. Each linked ticket appears once in Jira.</p>
        <p class="mt-2">If validation files ticket A, encounters it twice again, and encounters an older ticket B once, the counts are 4 occurrences, 1 new issue, 2 unique issues, and 3 existing issue occurrences.</p>
      </div>
    </div>

    <div role="group" aria-label="Jira issue counts" class="grid gap-3 lg:grid-cols-2">
      <section :aria-labelledby="`${helpId}-occurrences`" :class="cardClass">
        <div class="min-w-0">
          <h3 :id="`${helpId}-occurrences`" :class="headingClass">Issue Occurrences</h3>
          <p :class="totalClass">
            <JiraCountLink :value="loading ? null : counts.total" :url="occurrenceLinks?.total" label="tickets from all occurrences" />
          </p>
        </div>
        <dl :class="breakdownClass">
          <div class="wv-tinted-background" :class="rowClass" style="--wv-tone: var(--wv-new)">
            <dt>New Jira issues</dt>
            <dd :class="valueClass"><JiraCountLink :value="loading ? null : counts.opened" :url="occurrenceLinks?.opened" label="newly filed issues" /></dd>
          </div>
          <div class="wv-tinted-background" :class="rowClass" style="--wv-tone: var(--wv-existing)">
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
        <div class="min-w-0">
          <h3 :id="`${helpId}-tickets`" :class="headingClass">Unique Jira Issues</h3>
          <p :class="totalClass">
            <JiraCountLink :value="loading ? null : tickets?.total ?? counts.distinctJira" :url="ticketLinks?.total" label="all unique issues" />
          </p>
        </div>
        <dl v-if="tickets" :class="breakdownClass">
          <div class="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 rounded-md px-2.5 py-1.5 text-gray-700 wv-tinted-background dark:text-gray-200"
            style="--wv-tone: var(--wv-info)">
            <dt class="font-medium">Open</dt>
            <dd :class="valueClass"><JiraCountLink :value="tickets.open" :url="ticketLinks?.open" label="open issues" /></dd>
            <dd class="col-span-2 mt-1.5 border-t border-gray-300/60 pt-1.5 dark:border-gray-600/60">
              <dl>
                <div class="flex items-baseline justify-between gap-3">
                  <dt>Open bugs</dt>
                  <dd :class="valueClass"><JiraCountLink :value="tickets.openBugs.total" :url="ticketLinks?.openBugs" label="open bugs" /></dd>
                </div>
                <div class="flex items-baseline justify-between gap-3 py-0.5 text-xs">
                  <dt class="pl-3">Unassigned</dt>
                  <dd :class="valueClass"><JiraCountLink :value="tickets.openBugs.unassigned"
                    :url="ticketLinks?.unassigned ?? breakdown?.unassignedUrl" label="unassigned bugs" /></dd>
                </div>
                <div class="flex items-baseline justify-between gap-3 py-0.5 text-xs">
                  <dt class="pl-3">Assigned</dt>
                  <dd :class="valueClass"><JiraCountLink :value="tickets.openBugs.assigned" :url="ticketLinks?.assigned" label="assigned open bugs" /></dd>
                </div>
                <div v-if="tickets.openBugs.assignmentUnknown" class="flex items-baseline justify-between gap-3 py-0.5 text-xs">
                  <dt class="pl-3">Assignment unavailable</dt>
                  <dd :class="valueClass"><JiraCountLink :value="tickets.openBugs.assignmentUnknown"
                    :url="ticketLinks?.assignmentUnknown" label="open bugs with unavailable assignment" /></dd>
                </div>
              </dl>
            </dd>
          </div>
          <div class="wv-tinted-background" :class="rowClass" style="--wv-tone: var(--wv-pass)">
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
          {{ statusLoading ? 'Loading Jira statuses…' : 'Jira status totals unavailable.' }}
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
  loading: { type: Boolean, default: false },
  statusLoading: { type: Boolean, default: false }
})

const cardClass = 'grid content-start gap-3 rounded-xl border border-gray-100 bg-white p-4 shadow-sm sm:grid-cols-[minmax(0,0.75fr)_minmax(0,1.25fr)] dark:border-gray-700/60 dark:bg-gray-800'
const totalClass = 'mt-1.5 text-4xl font-bold leading-none tracking-tight tabular-nums text-gray-900 dark:text-gray-100'
const headingClass = 'text-sm font-semibold text-gray-700 dark:text-gray-300'
const breakdownClass = 'grid content-start gap-1 text-sm'
const rowClass = 'flex items-baseline justify-between gap-3 rounded-md px-2.5 py-1.5 text-gray-700 dark:text-gray-200'
const valueClass = 'shrink-0 text-right font-semibold tabular-nums text-gray-900 dark:text-gray-100'
const helpId = useId()
const showHelp = ref(false)
const tickets = computed(() => props.breakdown?.tickets)
const ticketLinks = computed(() => props.breakdown?.ticketLinks)
const occurrenceLinks = computed(() => props.breakdown?.occurrenceLinks)
const otherOccurrences = computed(() => props.counts.total - props.counts.opened - props.existingCount)
</script>
