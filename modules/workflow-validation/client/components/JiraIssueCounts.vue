<template>
  <div class="mb-6">
    <div class="relative mb-2 ml-auto w-fit" @keydown.esc.stop="showHelp = false">
      <button type="button" aria-label="How Jira counts are calculated" :aria-controls="helpId" :aria-expanded="showHelp"
        class="block cursor-pointer rounded-full p-1 text-gray-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500 dark:text-gray-400"
        @click="showHelp = !showHelp">
        <InfoIcon :size="18" />
      </button>
      <div v-show="showHelp" :id="helpId"
        class="absolute right-0 z-10 mt-2 w-80 max-w-[calc(100vw-3rem)] rounded-lg border border-gray-200 bg-white p-4 text-sm text-gray-700 shadow-lg dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200">
        <p class="font-semibold">The counts use the active filters.</p>
        <p class="mt-2">Each finding either opened a Jira ticket, matched a known ticket, or had no recorded outcome. The same ticket can appear in several findings.</p>
        <p class="mt-2">Each Jira ticket counts once. Closed includes Jira’s Done status category. Internal tickets and unknown statuses have separate counts. Assignment applies to open bugs.</p>
        <p class="mt-2">If validation files ticket A, encounters it twice again, and encounters an older ticket B once, the counts are 4 occurrences, 1 new issue, 2 unique issues, and 3 existing issue occurrences.</p>
      </div>
    </div>

    <div role="group" aria-label="Jira issue counts" class="grid gap-4 xl:grid-cols-2">
      <section :aria-labelledby="`${helpId}-occurrences`" :class="cardClass">
        <div class="self-center">
          <p :class="totalClass">{{ number(loading ? null : counts.total) }}</p>
          <h3 :id="`${helpId}-occurrences`" :class="headingClass">Issue Occurrences</h3>
        </div>
        <dl class="grid content-center gap-2 text-sm sm:border-l sm:border-gray-100 sm:pl-5 dark:sm:border-gray-700/60">
          <div :class="rowClass">
            <dt>New Jira issues</dt><dd :class="valueClass">{{ number(loading ? null : counts.opened) }}</dd>
          </div>
          <div :class="rowClass">
            <dt>Matches to existing issues</dt><dd :class="valueClass">{{ number(loading ? null : existingCount) }}</dd>
          </div>
          <div v-if="!loading && otherOccurrences > 0" :class="rowClass">
            <dt>Outcome unavailable</dt><dd :class="valueClass">{{ number(otherOccurrences) }}</dd>
          </div>
        </dl>
      </section>

      <section :aria-labelledby="`${helpId}-tickets`" :class="cardClass">
        <div>
          <p :class="totalClass">{{ number(loading ? null : tickets?.total ?? counts.distinctJira) }}</p>
          <h3 :id="`${helpId}-tickets`" :class="headingClass">Unique Jira Issues</h3>
        </div>
        <dl v-if="tickets" class="grid content-start gap-2 text-sm sm:border-l sm:border-gray-100 sm:pl-5 dark:sm:border-gray-700/60">
          <div class="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-gray-700 dark:text-gray-200">
            <dt>Open</dt><dd :class="valueClass">{{ number(tickets.open) }}</dd>
            <dd class="col-span-2 ml-1 border-l border-gray-200 pl-3 text-xs text-gray-600 dark:border-gray-600 dark:text-gray-300">
              <p><strong class="font-semibold tabular-nums">{{ number(tickets.openBugs.total) }}</strong> open bugs</p>
              <div class="mt-0.5 flex flex-wrap gap-x-3 gap-y-1 tabular-nums">
                <a v-if="unassignedUrl" :href="unassignedUrl" target="_blank" rel="noopener noreferrer"
                  aria-label="View unassigned bugs in Jira" class="font-medium text-primary-700 underline dark:text-primary-300">
                  {{ number(tickets.openBugs.unassigned) }} unassigned
                </a>
                <span v-else>{{ number(tickets.openBugs.unassigned) }} unassigned</span>
                <span>{{ number(tickets.openBugs.assigned) }} assigned</span>
                <span v-if="tickets.openBugs.assignmentUnknown">{{ number(tickets.openBugs.assignmentUnknown) }} assignment unavailable</span>
              </div>
            </dd>
          </div>
          <div :class="rowClass">
            <dt>Closed</dt><dd :class="valueClass">{{ number(tickets.closed) }}</dd>
          </div>
          <div v-if="tickets.internal" :class="rowClass">
            <dt>Internal</dt><dd :class="valueClass">{{ number(tickets.internal) }}</dd>
          </div>
          <div v-if="tickets.statusUnknown" :class="rowClass">
            <dt>Status unavailable</dt><dd :class="valueClass">{{ number(tickets.statusUnknown) }}</dd>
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
import { safeExternalUrl } from '../utils/external-url'

const props = defineProps({
  counts: { type: Object, required: true },
  existingCount: { type: Number, required: true },
  breakdown: { type: Object, default: null },
  loading: { type: Boolean, default: false },
  statusLoading: { type: Boolean, default: false }
})

const cardClass = 'grid gap-4 rounded-xl border border-gray-100 bg-white p-5 shadow-sm sm:grid-cols-[minmax(8rem,0.8fr)_minmax(0,1.2fr)] sm:gap-5 dark:border-gray-700/60 dark:bg-gray-800'
const totalClass = 'text-4xl font-bold leading-none tracking-tight tabular-nums text-gray-900 dark:text-gray-100'
const headingClass = 'mt-2 text-sm font-semibold text-gray-600 dark:text-gray-300'
const rowClass = 'flex items-baseline justify-between gap-3 text-gray-700 dark:text-gray-200'
const valueClass = 'shrink-0 text-right font-semibold tabular-nums text-gray-900 dark:text-gray-100'
const format = new Intl.NumberFormat()
const number = value => value == null ? '—' : format.format(value)
const helpId = useId()
const showHelp = ref(false)
const tickets = computed(() => props.breakdown?.tickets)
const unassignedUrl = computed(() => safeExternalUrl(props.breakdown?.unassignedUrl))
const otherOccurrences = computed(() => props.counts.total - props.counts.opened - props.existingCount)
</script>
