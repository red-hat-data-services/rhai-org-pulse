<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useFeatureScheduling } from '../composables/useFeatureScheduling'
import FeatureSchedulingFilterBar from '../components/FeatureSchedulingFilterBar.vue'
import FeatureSchedulingRow from '../components/FeatureSchedulingRow.vue'
import { buildFeatureSchedulingCsv } from '../ai-planner/core.js'

// Native Vue rebuild of the AI Planner iframe's Feature Scheduling tab
// (public/ai-first-scheduler/index.html). As of the Nov 11 2026 cutover, this
// is the real Feature Scheduling sub-tab rendered by AIPlanner.vue -- the
// iframe is no longer used for this tab. See AI-PLANNER-HANDOFF.md and the
// Nov 3 2026 migration plan.

const {
  displayRows,
  loading,
  error,
  lastSyncedAt,
  dataSource,
  filters,
  filterMeta,
  sortCol,
  sortAsc,
  setSort,
  resetFilters,
  pmReviewStatus,
  urgentFilterKeys,
  applyUrgentFilter,
  clearUrgentFilter,
  loadFeatures
} = useFeatureScheduling()

onMounted(loadFeatures)

// Risk dividers only make sense when the list is ordered by readiness --
// _riskLevel is derived from *which* FPDoR item failed (weighted by severity),
// not a monotonic function of the raw FPDoR fraction, so sorting by any other
// column (or even FPDoR score when two items of different severity tie)
// interleaves LOW/MEDIUM/HIGH rows and the dividers stop meaning anything.
const RISK_ORDER = { LOW: 0, MEDIUM: 1, HIGH: 2 }
const riskSortActive = computed(() => sortCol.value === 'FPDoR' || sortCol.value === '_conf')

// When active, group rows by risk tier (stable sort preserves the existing
// FPDoR/confidence order within each tier) so each divider appears exactly once.
const riskGroupedRows = computed(() => {
  if (!riskSortActive.value) return displayRows.value
  return displayRows.value
    .slice()
    .sort((a, b) => (RISK_ORDER[a._riskLevel] ?? 3) - (RISK_ORDER[b._riskLevel] ?? 3))
})

const riskDividerIndex = computed(() => {
  const result = { afterLow: -1, firstHigh: -1, firstMedium: -1 }
  if (!riskSortActive.value) return result
  const rows = riskGroupedRows.value
  for (let i = 0; i < rows.length; i++) {
    const rl = rows[i]._riskLevel
    if (result.afterLow === -1 && rl !== 'LOW') result.afterLow = i
    if (result.firstHigh === -1 && rl === 'HIGH') result.firstHigh = i
    if (result.firstMedium === -1 && rl === 'MEDIUM') result.firstMedium = i
  }
  if (!rows.length || rows[0]._riskLevel !== 'LOW') result.afterLow = -1
  return result
})

function sortIndicator(col) {
  if (sortCol.value !== col) return ''
  return sortAsc.value ? '▲' : '▼'
}

// Dec 15 2026 (Arjay/Yuval meeting): replaces the unlabeled "click the FPDOR
// column to see recommendations" interaction with an explicit button that
// sorts by readiness so the committed/at-risk dividers above become visible.
function showRecommendations() {
  setSort('FPDoR')
}

// Nov 24 2026: Approval checkboxes removed (not in local/iframe version)

// index.html's doExport() (PR #1877) -- exports the currently filtered/sorted
// rows (window._lastFilteredRows there, displayRows here), not the full dataset.
function exportCsv() {
  const csv = buildFeatureSchedulingCsv(displayRows.value)
  const a = Object.assign(document.createElement('a'), {
    href: URL.createObjectURL(new Blob([csv], { type: 'text/csv' })),
    download: 'feature-scheduling-export.csv'
  })
  a.click()
}

// index.html's scrollToFirstUnchecked() (line 3604-3609), ported 1:1 as a DOM
// method since this is view-layer behavior, not pure calculation logic.
function scrollToFirstUnchecked() {
  const inputs = document.querySelectorAll('#feature-scheduling-tbody input[data-approval-pm]')
  for (const input of inputs) {
    if (!input.checked) {
      input.closest('tr')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      return
    }
  }
}

// Horizontal table scroll navigation (Nov 24 2026)
function scrollTableLeft() {
  const wrap = document.querySelector('#feature-scheduling-wrap')
  if (wrap) wrap.scrollLeft -= 200
}

function scrollTableRight() {
  const wrap = document.querySelector('#feature-scheduling-wrap')
  if (wrap) wrap.scrollLeft += 200
}

// Floating scroll bar (index.html's #tbl-scroll-float, lines 5735-5750): once the
// inline scroll bar scrolls out of view, show a fixed-position copy at the bottom
// of the screen so left/right scrolling stays reachable without touch/trackpad.
const scrollSentinel = ref(null)
const showFloatingScroll = ref(false)
let scrollObserver = null

onMounted(() => {
  if (scrollSentinel.value && 'IntersectionObserver' in window) {
    scrollObserver = new IntersectionObserver(
      entries => { showFloatingScroll.value = !entries[0].isIntersecting },
      { threshold: 0 }
    )
    scrollObserver.observe(scrollSentinel.value)
  }
})

onUnmounted(() => {
  if (scrollObserver) scrollObserver.disconnect()
})

const headers = [
  // Nov 24 2026: Reordered to match iframe (public/ai-first-scheduler/index.html)
  // Columns: # (rank), FPDoR, Risk, Confidence, Priority, OC#, Feature Key, Title, Outcome, Target Version, Fix Version, Components, Size, Team
  { id: 'h-fpdor', label: 'FPDOR', sortKey: 'FPDoR' },
  { id: 'h-risk', label: 'Risk' },
  { id: 'h-conf', label: 'Confidence', sortKey: '_conf' },
  { id: 'h-pri', label: 'Priority', sortKey: 'Priority' },
  { id: 'h-oc', label: 'OC# (Outcome #)', sortKey: 'OutcomeNumber', title: 'Outcome Number — this feature\'s linked strategic outcome rank. Click to sort by outcome.' },
  { id: 'h-key', label: 'Feature Key', sortKey: 'Key' },
  { id: 'h-title', label: 'Title', sortKey: 'Title' },
  { id: 'h-outcome', label: 'Outcome', title: 'Click a row\'s outcome key to open it in Jira' },
  { id: 'h-tv', label: 'Target Version' },
  { id: 'h-fv', label: 'Fix Version' },
  { id: 'h-comp', label: 'Components' },
  { id: 'h-team', label: 'Team' }
]
</script>

<template>
  <div class="space-y-0 overflow-hidden">

    <div class="flex items-center justify-between px-4 py-2 bg-white dark:bg-gray-900 border-b border-gray-200 dark:border-gray-700">
      <div class="text-sm font-semibold text-gray-700 dark:text-gray-200">
        Feature Scheduling
        <span class="ml-2 text-xs font-normal text-gray-400 dark:text-gray-500">
          {{ displayRows.length }} shown{{ dataSource !== 'live' ? ' (' + dataSource + ' data)' : '' }}
        </span>
      </div>
      <div class="flex items-center gap-3">
        <span v-if="lastSyncedAt" class="text-xs text-gray-400 dark:text-gray-500">
          Last synced: {{ new Date(lastSyncedAt).toLocaleString() }}
        </span>
        <button
          type="button"
          @click="showRecommendations"
          title="Sort by readiness (FPDoR) to see which features are recommended (above the line) vs. missing info or at risk (below the line)"
          class="px-2 py-1 text-xs font-medium rounded-md border"
          :class="riskSortActive ? 'border-primary-400 bg-primary-50 dark:bg-primary-900/30 text-primary-700 dark:text-primary-300' : 'border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-700'"
        >★ View Recommendations</button>
        <button
          type="button"
          @click="exportCsv"
          title="Export the currently filtered/sorted features to CSV, including FPDoR readiness details"
          class="px-2 py-1 text-xs font-medium rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-700"
        >⬇ Export CSV</button>
      </div>
    </div>

    <!-- Placement summary cards removed Nov 24 2026 (use column order from iframe instead) -->
    <!-- <PlacementSummaryCards :counts="placementCounts" :recommendedCount="recommendedCount" /> -->

    <!-- PM banner: needs-review + urgent filter + scroll-to-next-unchecked -->
    <div v-if="filters.pm" class="flex items-center justify-between gap-3 px-4 py-2 bg-amber-50 dark:bg-amber-900/10 border-b border-amber-200 dark:border-amber-800 text-xs">
      <div class="text-amber-800 dark:text-amber-200">
        <span v-if="pmReviewStatus.needReviewCount > 0">{{ pmReviewStatus.needReviewCount }} still need a PM rec</span>
        <span v-else class="text-green-700 dark:text-green-400 font-medium">✓ All reviewed for this PM</span>
        <span v-if="urgentFilterKeys && urgentFilterKeys.length" class="ml-2 text-purple-700 dark:text-purple-300 font-medium">
          Filtering to urgent features
          <button type="button" class="underline ml-1" @click="clearUrgentFilter">clear</button>
        </span>
      </div>
      <div class="flex items-center gap-2">
        <button
          v-if="pmReviewStatus.urgentCount > 0"
          type="button"
          @click="applyUrgentFilter"
          class="px-2 py-1 rounded border border-orange-400 bg-orange-50 dark:bg-orange-900/30 text-orange-700 dark:text-orange-300 font-semibold"
        >⚠ {{ pmReviewStatus.urgentCount }} urgent</button>
        <button type="button" @click="scrollToFirstUnchecked" class="px-2 py-1 rounded border border-gray-300 dark:border-gray-600 text-gray-600 dark:text-gray-300">
          ↓ Next unchecked
        </button>
      </div>
    </div>

    <FeatureSchedulingFilterBar
      :filterMeta="filterMeta"
      v-model="filters"
      @clear="resetFilters"
    />

    <div v-if="error" role="alert" class="mx-4 mt-4 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-700 rounded-lg p-4 text-sm text-red-700 dark:text-red-400">
      {{ error }}
    </div>

    <div class="relative z-40">
      <div class="flex items-center justify-center gap-2 py-2 px-4 bg-gray-50 dark:bg-gray-800/50 border-b border-gray-200 dark:border-gray-700">
        <button
          type="button"
          @click="scrollTableLeft"
          title="Scroll table left"
          class="px-3 py-1 text-xs rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700"
        >← scroll</button>
        <span class="text-xs text-gray-400 dark:text-gray-500">scroll table left / right</span>
        <button
          type="button"
          @click="scrollTableRight"
          title="Scroll table right"
          class="px-3 py-1 text-xs rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700"
        >scroll →</button>
      </div>
    </div>
    <div ref="scrollSentinel"></div>

    <!-- Floating copy of the scroll bar above, fixed to the viewport once the
         inline one scrolls out of view (index.html's #tbl-scroll-float). -->
    <div
      v-if="showFloatingScroll"
      class="fixed bottom-4 left-1/2 -translate-x-1/2 z-[9999] flex items-center gap-2 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 rounded-lg px-3 py-1.5 shadow-lg"
    >
      <button
        type="button"
        @click="scrollTableLeft"
        title="Scroll table left"
        class="px-3 py-1 text-xs rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700"
      >← scroll</button>
      <span class="text-xs text-gray-400 dark:text-gray-500">scroll</span>
      <button
        type="button"
        @click="scrollTableRight"
        title="Scroll table right"
        class="px-3 py-1 text-xs rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700"
      >scroll →</button>
    </div>

    <div class="overflow-x-auto" id="feature-scheduling-wrap">
      <table role="table" class="w-full text-xs">
        <thead role="rowgroup" class="bg-gray-50 dark:bg-gray-800/60 border-b border-gray-200 dark:border-gray-700">
          <tr role="row">
            <th class="px-2 py-2.5 w-8"></th>
            <th
              v-for="header in headers"
              :key="header.id"
              role="columnheader"
              class="px-3 py-2.5 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide"
              :class="header.sortKey ? 'cursor-pointer select-none hover:text-gray-700 dark:hover:text-gray-200' : ''"
              :title="header.title"
              @click="header.sortKey && setSort(header.sortKey)"
            >
              {{ header.label }} <span v-if="header.sortKey">{{ sortIndicator(header.sortKey) }}</span>
            </th>
          </tr>
        </thead>
        <tbody id="feature-scheduling-tbody" role="rowgroup">
          <template v-if="loading && !displayRows.length">
            <tr v-for="i in 5" :key="'skel-' + i">
              <td :colspan="headers.length + 1" class="px-3 py-3">
                <div class="h-3 rounded animate-pulse bg-gray-200 dark:bg-gray-700 w-full"></div>
              </td>
            </tr>
          </template>

          <template v-for="(feature, idx) in riskGroupedRows" :key="feature['Key']">
            <!-- Divider: Green committed section (appears once, at the LOW/MEDIUM boundary) -->
            <tr v-if="idx === riskDividerIndex.afterLow"
              class="bg-green-50 dark:bg-green-900/10 border-b-2 border-green-200 dark:border-green-800">
              <td :colspan="headers.length + 1" class="px-4 py-2 text-xs font-semibold text-green-700 dark:text-green-300">
                ✓ Committed for {{ (filters.rel && filters.rel.length) ? filters.rel.join(', ') : 'current release' }} — Planning Freeze
              </td>
            </tr>
            <!-- Divider: Yellow medium-risk section (appears once, at its first row) -->
            <tr v-if="idx === riskDividerIndex.firstMedium"
              class="bg-amber-50 dark:bg-amber-900/10 border-b-2 border-amber-200 dark:border-amber-800">
              <td :colspan="headers.length + 1" class="px-4 py-2 text-xs font-semibold text-amber-700 dark:text-amber-300">
                ▼ Items below this line may be good release candidates but are missing information for a full analysis
              </td>
            </tr>
            <!-- Divider: Red high-risk section (appears once, at its first row) -->
            <tr v-if="idx === riskDividerIndex.firstHigh"
              class="bg-red-50 dark:bg-red-900/20 border-b-2 border-red-200 dark:border-red-800">
              <td :colspan="headers.length + 1" class="px-4 py-2 text-xs font-semibold text-red-700 dark:text-red-300">
                ▼ Items below this line pose significant capacity, dependency, or historical release risks
              </td>
            </tr>
            <FeatureSchedulingRow
              :feature="feature"
              :index="idx + 1"
            />
          </template>

          <tr v-if="!loading && !displayRows.length">
            <td :colspan="headers.length + 1" class="px-4 py-10 text-center text-sm text-gray-400 dark:text-gray-500">
              No features found
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
