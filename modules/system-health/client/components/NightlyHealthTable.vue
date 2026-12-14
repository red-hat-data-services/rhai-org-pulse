<template>
  <div class="nightly-health">
    <div
      v-if="!hasDateWindow && totalDays > 0 && (maxPageOffset > 0 || jenkinsJobOptions.length > 1)"
      class="pager-toolbar"
    >
      <div v-if="maxPageOffset > 0" class="pager">
        <button type="button" class="pager-btn" :disabled="!canPageNewer" @click="pageNewer">
          ← Newer {{ columnsPerPage }} days
        </button>
        <span class="pager-label">
          {{ visibleDayRangeLabel }}
          <span class="pager-count">({{ visibleDays.length }} of {{ totalDays }} days)</span>
        </span>
        <button type="button" class="pager-btn" :disabled="!canPageOlder" @click="pageOlder">
          Older {{ columnsPerPage }} days →
        </button>
      </div>
      <div v-if="jenkinsJobOptions.length > 1" class="pager-job-filter">
        <label class="pager-job-label">
          <span class="pager-job-label-text">Test Results Source</span>
          <select
            v-model="selectedStreamKey"
            class="pager-job-select"
            aria-label="Test Results Source"
          >
            <option v-for="job in jenkinsJobOptions" :key="job.stream_key" :value="job.stream_key">
              {{ testResultsSourceDropdownLabel(job, jenkinsJobOptions) }}
            </option>
          </select>
        </label>
      </div>
    </div>
    <div v-if="hasDateWindow && visibleDays.length > 0" class="pager-toolbar">
      <div class="pager">
        <button
          type="button"
          class="pager-btn"
          :disabled="!canStepWindowNewer"
          @click="emit('step-window', 1)"
        >
          ← Newer {{ visibleDays.length }} days
        </button>
        <span class="pager-label">
          {{ visibleDayRangeLabel }}
          <span class="pager-count">({{ visibleDays.length }} days)</span>
        </span>
        <button
          type="button"
          class="pager-btn"
          :disabled="!canStepWindowOlder"
          :title="canStepWindowOlder ? undefined : `No nightly data before ${friendlyDate(windowMinDate)}`"
          @click="emit('step-window', -1)"
        >
          Older {{ visibleDays.length }} days →
        </button>
      </div>
    </div>
    <div v-if="!hasDateWindow && viewingOlderDays" class="pager-notice" role="status">
      You are viewing older UTC days. Latest data is
      <strong>{{ friendlyDate(newestDayDate) }}</strong>
      (build #{{ newestBuildLabel }}).
      <button type="button" class="pager-link-btn" @click="jumpToNewestDays">
        Jump to newest days
      </button>
    </div>
    <p
      v-else-if="!hasDateWindow && totalDays > 0 && visibleDays.length === totalDays"
      class="day-snapshot-hint"
    >
      Showing all {{ totalDays }} UTC days in this snapshot
      (one column per calendar day, newest → oldest left to right; same-day Jenkins retries are in the day panel).
      Paging appears when more than {{ NIGHTLY_PAGE_SIZE }} UTC days are published.
    </p>

    <div class="matrix-wrapper">
      <table class="nightly-matrix">
        <thead>
          <tr>
            <th class="comp-header">Component</th>
            <th
              v-for="day in visibleDays"
              :key="day.date"
              class="date-header"
              :class="{ 'date-header--selected': selectedDate === day.date }"
            >
              <button
                v-if="dayHasRuns(day)"
                type="button"
                class="date-header-btn"
                :title="`Show all builds on ${day.date}`"
                @click="onMatrixDayClick(day.date, $event)"
              >
                <div class="date-cell">
                  <span class="date-label">{{ friendlyDate(day.date) }}</span>
                  <span v-if="columnBuildLabel(day)" class="build-label">{{ columnBuildLabel(day) }}</span>
                  <span v-if="emptyDayMessage(day)" class="empty-day-label">{{ emptyDayMessage(day) }}</span>
                  <span v-if="showMoreInfo" class="more-info-label">More info</span>
                </div>
              </button>
              <div v-else class="date-cell">
                <span class="date-label">{{ friendlyDate(day.date) }}</span>
                <span class="empty-day-label">{{ emptyDayMessage(day) || NO_NIGHTLY_BUILDS_MESSAGE }}</span>
              </div>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="rowId in rowIds" :key="rowId">
            <td class="comp-name">
              <a
                v-if="rowLinkTarget(rowId)"
                href="#"
                class="comp-link"
                :title="rowNameTooltip(rowId)"
                @click.prevent="onComponentLinkClick(rowId)"
              >
                {{ rowName(rowId) }}
              </a>
              <span v-else class="comp-label" :title="rowNameTooltip(rowId)">{{ rowName(rowId) }}</span>
            </td>
            <td
              v-for="day in visibleDays"
              :key="`${rowId}-${day.date}`"
              class="data-cell"
              :class="{ 'data-cell--selected': cellsOpenDayPanel && selectedDate === day.date }"
            >
              <component
                :is="cellsOpenDayPanel ? 'button' : 'div'"
                v-bind="cellsOpenDayPanel ? { type: 'button' } : {}"
                class="cell-btn"
                :class="{ 'cell-btn--static': !cellsOpenDayPanel }"
                @click="cellsOpenDayPanel && onMatrixDayClick(day.date, $event)"
              >
                <template v-if="cellFor(day, rowId)">
                  <div
                    class="cell"
                    :class="[
                      `cell-${nightlyCellTone(cellFor(day, rowId))}`,
                      { 'cell--has-reason': cellReason(day, rowId) }
                    ]"
                    v-bind="cellReason(day, rowId) ? { tabindex: 0, 'aria-describedby': reasonTipId } : {}"
                    @mouseenter="showReasonTip(day, rowId, $event)"
                    @mouseleave="hideReasonTip"
                    @focus="showReasonTip(day, rowId, $event)"
                    @blur="hideReasonTip"
                  >
                    <div
                      class="cell-pct"
                      :class="`cell-pct-${nightlyCellTone(cellFor(day, rowId))}`"
                    >
                      {{ cellDisplayStatus(cellFor(day, rowId)) }}
                    </div>
                    <div
                      v-for="caption in [cellDscCaption(rowId, cellFor(day, rowId))].filter(Boolean)"
                      :key="caption.text"
                      class="cell-substatus"
                      :class="dscSourceStatusClass(caption.status)"
                      :title="caption.title"
                    >
                      {{ caption.text }}
                    </div>
                    <div v-if="cellTestCounts(cellFor(day, rowId))" class="cell-counts">
                      <span class="cp">{{ cellTestCounts(cellFor(day, rowId)).passed }}</span>
                      <span class="cf">{{ cellTestCounts(cellFor(day, rowId)).failed }}</span>
                      <span class="cs">{{ cellTestCounts(cellFor(day, rowId)).skipped }}</span>
                    </div>
                  </div>
                </template>
                <span v-else-if="selectionError(day)" class="cell-na" :title="selectionError(day)">!</span>
                <span v-else class="cell-na">–</span>
              </component>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <Teleport to="body">
      <div
        v-if="reasonTip"
        :id="reasonTipId"
        role="tooltip"
        class="test-execution-theme nightly-day-popup nightly-reason-tip"
        :style="reasonTipStyle"
      >
        <div class="nightly-reason-tip-label">Why the deployment failed</div>
        <div class="nightly-reason-tip-text">{{ reasonTip.text }}</div>
      </div>
    </Teleport>
    <Teleport to="body">
      <div
        v-if="selectedDayEntry"
        ref="dayPopupRef"
        class="test-execution-theme nightly-day-popup day-panel day-panel--popup"
        :style="dayPopupStyle"
        tabindex="-1"
        role="dialog"
        aria-modal="false"
        :aria-labelledby="dayPanelTitleId"
      >
        <div class="day-panel-header">
          <div class="day-panel-title">
            <h3 :id="dayPanelTitleId">Runs on {{ selectedDayEntry.date }}</h3>
            <button
              type="button"
              class="s3-help-btn"
              :aria-expanded="s3HelpOpen ? 'true' : 'false'"
              :aria-controls="s3HelpId"
              title="How to access S3 artifacts"
              @click="s3HelpOpen = !s3HelpOpen"
            ><span class="s3-help-icon" aria-hidden="true">?</span>S3 access help</button>
          </div>
          <button type="button" class="day-panel-close" @click="dismissDayPanel">
            Close
          </button>
        </div>
        <div
          v-if="s3HelpOpen"
          :id="s3HelpId"
          class="s3-help-popover"
          role="region"
          aria-label="S3 artifacts access"
        >
          <div class="s3-help-header">
            <strong>S3 artifacts access</strong>
            <button type="button" class="s3-help-close" aria-label="Close S3 access help" @click="s3HelpOpen = false">×</button>
          </div>
          <ol>
            <li>
              Log in via
              <a class="run-inline-link" :href="S3_ACCESS_HELP.loginUrl" target="_blank" rel="noopener noreferrer">Red Hat IT AWS</a>.
            </li>
            <li>Choose the account <code>{{ S3_ACCESS_HELP.account }}</code>.</li>
            <li>
              Choose your role:
              <template v-for="(role, idx) in S3_ACCESS_HELP.roles" :key="role"><template v-if="idx > 0"> or </template><code>{{ role }}</code></template>.
            </li>
            <li>No role yet? Request access in <code>{{ S3_ACCESS_HELP.requestChannel }}</code> on Slack.</li>
          </ol>
        </div>
        <p v-if="selectionError(selectedDayEntry)" class="selection-error" role="status">
          {{ selectionError(selectedDayEntry) }}
        </p>
        <div v-if="selectedDayRuns.length === 0" class="day-panel-empty">No runs recorded for this day.</div>
        <ul v-else class="run-list">
          <li
            v-for="run in selectedDayRuns"
            :key="run.run_id"
            class="run-list-item"
            :class="{ 'run-list-item--selected': run.run_id === selectedDayEntry.latest_run_id }"
            :aria-current="run.run_id === selectedDayEntry.latest_run_id ? 'true' : undefined"
          >
            <div class="run-lines">
              <template v-for="jenkinsRow in [runJenkinsRow(run)]" :key="`${jenkinsRow.showJenkins ? 'j' : 's3'}-${jenkinsRow.s3?.href || ''}`">
                <div v-if="jenkinsRow.showJenkins" class="run-line">
                  <a
                    v-if="safeHttpUrl(run.jenkins_url)"
                    class="run-inline-link"
                    :href="safeHttpUrl(run.jenkins_url)"
                    target="_blank"
                    rel="noopener noreferrer"
                  >{{ runJenkinsLinkText(run) }}</a>
                  <span v-else>{{ runJenkinsLinkText(run) }}</span><template v-if="jenkinsRow.s3"> · <template v-if="jenkinsRow.s3.plainPrefix"><span class="run-s3-prefix">{{ jenkinsRow.s3.plainPrefix }}</span><span v-text="' '" class="run-s3-gap" /></template><a
                    class="run-inline-link"
                    :href="jenkinsRow.s3.href"
                    target="_blank"
                    rel="noopener noreferrer"
                  >{{ jenkinsRow.s3.linkText }}</a></template>
                </div>
                <div v-else-if="jenkinsRow.s3" class="run-line">
                  <template v-if="jenkinsRow.s3.plainPrefix"><span class="run-s3-prefix">{{ jenkinsRow.s3.plainPrefix }}</span><span v-text="' '" class="run-s3-gap" /></template><a
                    class="run-inline-link"
                    :href="jenkinsRow.s3.href"
                    target="_blank"
                    rel="noopener noreferrer"
                  >{{ jenkinsRow.s3.linkText }}</a>
                </div>
              </template>
              <div v-if="runProductUnderTestLabel(run)" class="run-line">
                {{ runProductUnderTestLabel(run) }}<template v-if="runOdsBuildUrl(run)"> · <a
                  class="run-inline-link"
                  :href="runOdsBuildUrl(run)"
                  target="_blank"
                  rel="noopener noreferrer"
                >{{ runOdsBuildLinkLabel(run) }}</a></template>
              </div>
              <div v-else-if="runOdsBuildUrl(run)" class="run-line">
                <a
                  class="run-inline-link"
                  :href="runOdsBuildUrl(run)"
                  target="_blank"
                  rel="noopener noreferrer"
                >{{ runOdsBuildLinkLabel(run) }}</a>
              </div>
              <div v-if="runEnvironmentLine(run)" class="run-line">{{ runEnvironmentLine(run) }}</div>
              <div class="run-line" data-testid="run-jira-line">
                <template v-if="runJiraSummary(run).issues.length">
                  Jira:
                  <template v-for="(issue, idx) in runJiraSummary(run).issues" :key="issue.key">
                    <span v-if="idx > 0"> · </span>
                    <a
                      class="run-inline-link"
                      :href="issue.href"
                      target="_blank"
                      rel="noopener noreferrer"
                    >{{ issue.key }}</a><template v-if="issue.action"> ({{ issue.action }})</template>
                  </template>
                </template>
                <template v-else>{{ runJiraSummary(run).emptyText }}</template>
              </div>
              <div v-if="runLeaderPr(run)" class="run-line">
                Leader PR: <a
                  class="run-inline-link"
                  :href="runLeaderPr(run).href"
                  target="_blank"
                  rel="noopener noreferrer"
                >{{ runLeaderPr(run).label }}</a>
              </div>
              <div v-if="runFooterLinks(run).length" class="run-line">
                <template v-for="(link, idx) in runFooterLinks(run)" :key="link.key">
                  <span v-if="idx > 0"> · </span>
                  <template v-if="link.prefix">{{ link.prefix }}</template><a
                    class="run-inline-link"
                    :href="link.href"
                    target="_blank"
                    rel="noopener noreferrer"
                  >{{ link.label }}</a>
                </template>
              </div>
              <div v-if="runOrgPulseLinks(run).length" class="run-line">
                <template v-for="(link, idx) in runOrgPulseLinks(run)" :key="link.key">
                  <span v-if="idx > 0"> · </span>
                  <template v-if="link.prefix">{{ link.prefix }}</template><a
                    class="run-inline-link"
                    :href="link.href"
                    target="_blank"
                    rel="noopener noreferrer"
                  >{{ link.label }}</a>
                </template>
              </div>
              <div v-if="runTimestampLine(run)" class="run-line">{{ runTimestampLine(run) }}</div>
            </div>
          </li>
        </ul>
      </div>
    </Teleport>
  </div>
</template>

<script setup>
import { computed, nextTick, ref, toRef, useId, watch } from 'vue'
import { onClickOutside, onKeyStroke, useEventListener } from '@vueuse/core'
import {
  NIGHTLY_PAGE_SIZE,
  useNightlyHealthMatrix,
  resolveSelectedRun,
  resolveDisplayMatrixCell,
  cellDisplayStatus,
  emptyNightlyDayMessage,
  NO_NIGHTLY_BUILDS_MESSAGE,
  nightlyCellTone,
  cellDscCaption,
  dscSourceStatusClass,
  matrixRowLabel,
  matrixRowLabelTooltip,
  deploymentReasonTooltip,
  nightlyRowHeatmapLinkTarget,
  friendlyDate,
  formatTimestamp,
  formatRunDuration,
  nightlyColumnHeaderSubline,
  runArtifactPanelEntries,
  runJiraSummary,
  S3_ACCESS_HELP,
  runOrgPulsePanelLinks,
  runS3ArtifactsInlineLink,
  runEnvironmentLine,
  runJenkinsBuildNumberDisplay,
  runOdsBuildUrl,
  runOdsBuildLinkLabel,
  runProductUnderTestLabel,
  safeHttpUrl,
  testResultsSourceDropdownLabel
} from '../composables/useNightlyHealthMatrix'
import '../styles/test-execution-theme.css'

const props = defineProps({
  payload: {
    type: Object,
    required: true
  },
  /** Full heatmap inventory so nightly rows match Component Heatmap (cells may still be –). */
  heatmapComponents: {
    type: Array,
    default: () => []
  },
  /** When false (e.g. parent tab hidden), close any teleported day popup. */
  tabPanelActive: {
    type: Boolean,
    default: true
  },
  /**
   * Show only this version/release's runs (`{ version: '3.7', release: 'EA1' }`), in each column and in the day
   * panel; a date with no such run shows a message and does not open the panel.
   */
  versionFilter: {
    type: Object,
    default: null
  },
  /** One column per calendar date in `{ from, to }` (YYYY-MM-DD); the parent pages the window. */
  dateWindow: {
    type: Object,
    default: null
  },
  /** When false, only the date header opens the day panel; component cells are not clickable or highlighted. */
  cellsOpenDayPanel: {
    type: Boolean,
    default: true
  },
  /** With `dateWindow`: latest date the window can reach (Newer is disabled once `dateWindow.to` gets there). */
  windowMaxDate: {
    type: String,
    default: null
  },
  /** With `dateWindow`: earliest date the window can reach (Older is disabled once `dateWindow.from` gets there). */
  windowMinDate: {
    type: String,
    default: null
  },
  /** Show a "More info" link in each date header that has runs; it opens the day panel (RHAI-137038). */
  showMoreInfo: {
    type: Boolean,
    default: false
  },
  /**
   * Open a card with `run.deployment.reason` on hover/focus of the RHOAI Deployment cell (RHAI-60006). Only for
   * tables whose cells are not buttons (cellsOpenDayPanel false), so the cell can take focus itself.
   */
  showDeploymentReason: {
    type: Boolean,
    default: false
  }
})

const selectedStreamKey = defineModel('selectedStreamKey', { type: String, default: null })

/** `step-window` (+1 newer / -1 older): the parent moves `dateWindow` by its length. */
const emit = defineEmits(['component-click', 'step-window'])

const payloadRef = toRef(props, 'payload')
const heatmapComponentsRef = toRef(props, 'heatmapComponents')
const viewOptions = computed(() => ({
  versionFilter: props.versionFilter,
  dateWindow: props.dateWindow
}))
const hasDateWindow = computed(() => Boolean(props.dateWindow?.from && props.dateWindow?.to))
const canStepWindowNewer = computed(() => !props.windowMaxDate || props.dateWindow?.to < props.windowMaxDate)
const canStepWindowOlder = computed(() => !props.windowMinDate || props.dateWindow?.from > props.windowMinDate)

const {
  visibleDays,
  rowIds,
  canPageNewer,
  canPageOlder,
  pageNewer,
  pageOlder,
  openDay,
  closeDay,
  selectedDate,
  selectedDayEntry,
  selectedDayRuns,
  totalDays,
  maxPageOffset,
  columnsPerPage,
  jumpToNewestDays,
  viewingOlderDays,
  newestDayDate,
  sortedDays,
  jenkinsJobOptions
} = useNightlyHealthMatrix(payloadRef, heatmapComponentsRef, selectedStreamKey, viewOptions)

/**
 * Whether this column has runs to list: with a version filter, runs of that version/release only, so a
 * "No 3.7 EA1 run" date does not open a panel of other versions' runs.
 */
function dayHasRuns(day) {
  return Array.isArray(day?.runs) && day.runs.length > 0
}

function emptyDayMessage(day) {
  return emptyNightlyDayMessage(day, props.versionFilter)
}

watch(
  () => props.tabPanelActive,
  (active) => {
    if (!active) closeDay()
  }
)

const dayPopupRef = ref(null)
const dayPanelTitleId = useId()
const s3HelpId = useId()
const s3HelpOpen = ref(false)
const popupPos = ref({ top: 0, left: 0 })
const lastMatrixClickTarget = ref(null)
const lastPopupClickEvent = ref(null)

const POPUP_WIDTH = 380
const POPUP_VIEWPORT_GUTTER = 24

const dayPopupStyle = computed(() => ({
  top: `${popupPos.value.top}px`,
  left: `${popupPos.value.left}px`
}))

function positionDayPopup(event) {
  if (!event || typeof event.clientX !== 'number' || typeof event.clientY !== 'number') {
    return
  }
  const margin = 8
  const gap = 6
  const clickX = event.clientX
  const clickY = event.clientY
  const popupEl = dayPopupRef.value
  const height = popupEl?.offsetHeight || 240
  const width = Math.min(POPUP_WIDTH, Math.max(0, window.innerWidth - POPUP_VIEWPORT_GUTTER))

  // Below the pointer; popup centered horizontally so the click sits above its middle.
  let left = clickX - width / 2
  let top = clickY + gap

  left = Math.min(Math.max(margin, left), window.innerWidth - width - margin)

  if (top + height > window.innerHeight - margin) {
    top = clickY - height - gap
  }
  if (top < margin) {
    top = margin
  }

  popupPos.value = { top, left }
}

function focusDayPopup() {
  dayPopupRef.value?.focus?.()
}

function dismissDayPanel() {
  const restore = lastMatrixClickTarget.value
  closeDay()
  nextTick(() => {
    if (restore && typeof restore.focus === 'function') {
      restore.focus()
    }
  })
}

const reasonTipId = useId()
const reasonTip = ref(null)
const REASON_TIP_WIDTH = 320

const reasonTipStyle = computed(() => ({
  top: `${reasonTip.value?.top ?? 0}px`,
  left: `${reasonTip.value?.left ?? 0}px`,
  width: `${REASON_TIP_WIDTH}px`
}))

function cellReason(day, rowId) {
  if (!props.showDeploymentReason || props.cellsOpenDayPanel) return undefined
  return deploymentReasonTooltip(selectedRun(day), rowId)
}

/** Small card under the RHOAI Deployment cell with the run's failure reason (hover or keyboard focus). */
function showReasonTip(day, rowId, event) {
  const text = cellReason(day, rowId)
  const target = event?.currentTarget
  if (!text || !target?.getBoundingClientRect) return
  const rect = target.getBoundingClientRect()
  const margin = 8
  const gap = 6
  const width = Math.min(REASON_TIP_WIDTH, Math.max(0, window.innerWidth - POPUP_VIEWPORT_GUTTER))
  const left = Math.min(
    Math.max(margin, rect.left + rect.width / 2 - width / 2),
    window.innerWidth - width - margin
  )
  let top = rect.bottom + gap
  // Estimated height; flip above the cell near the bottom of the viewport.
  if (top + 90 > window.innerHeight - margin) top = Math.max(margin, rect.top - 90 - gap)
  reasonTip.value = { text, top, left }
}

function hideReasonTip() {
  reasonTip.value = null
}

function onMatrixDayClick(date, event) {
  lastMatrixClickTarget.value = event?.currentTarget ?? null
  lastPopupClickEvent.value = event ?? null
  openDay(date)
  positionDayPopup(event)
  nextTick(() => {
    positionDayPopup(event)
    focusDayPopup()
    requestAnimationFrame(() => {
      positionDayPopup(event)
      focusDayPopup()
    })
  })
}

onKeyStroke('Escape', () => {
  if (s3HelpOpen.value) {
    s3HelpOpen.value = false
    return
  }
  if (selectedDayEntry.value) dismissDayPanel()
})

watch(selectedDayEntry, () => {
  s3HelpOpen.value = false
})

onClickOutside(dayPopupRef, (ev) => {
  if (ev.target.closest?.('.cell-btn, .date-header-btn')) {
    return
  }
  if (selectedDayEntry.value) closeDay()
})

useEventListener(window, 'resize', () => {
  if (!selectedDayEntry.value || !lastPopupClickEvent.value) return
  positionDayPopup(lastPopupClickEvent.value)
})

const visibleDayRangeLabel = computed(() => {
  if (visibleDays.value.length === 0) return 'No nightly days'
  const newest = visibleDays.value[0]?.date
  const oldest = visibleDays.value[visibleDays.value.length - 1]?.date
  return `${friendlyDate(newest)} – ${friendlyDate(oldest)}`
})

const newestBuildLabel = computed(() => {
  const day = sortedDays.value[sortedDays.value.length - 1]
  if (!day) return '—'
  const { run } = resolveSelectedRun(day)
  return run?.build_number ?? '—'
})

// Labels follow the newest run that has the row, so producer renames (e.g. AI Gateway →
// Inference Gateway) show immediately instead of the oldest published name.
const rowNameCache = computed(() => {
  const map = new Map()
  for (const rowId of rowIds.value) {
    map.set(rowId, matrixRowLabel(rowId, sortedDays.value, props.heatmapComponents))
  }
  return map
})

function rowName(rowId) {
  return rowNameCache.value.get(rowId) || matrixRowLabel(rowId, [], props.heatmapComponents)
}

function rowNameTooltip(rowId) {
  return matrixRowLabelTooltip(rowId, sortedDays.value)
}

const rowLinkTargetCache = computed(() => {
  const map = new Map()
  for (const rowId of rowIds.value) {
    const target = nightlyRowHeatmapLinkTarget(rowId, props.heatmapComponents, sortedDays.value)
    if (target) map.set(rowId, target)
  }
  return map
})

function rowLinkTarget(rowId) {
  return rowLinkTargetCache.value.get(rowId) || null
}

function onComponentLinkClick(rowId) {
  const name = rowLinkTarget(rowId)
  if (name) emit('component-click', name)
}

function selectionError(day) {
  return resolveSelectedRun(day).error
}

function selectedRun(day) {
  return resolveSelectedRun(day).run
}

function cellFor(day, rowId) {
  return resolveDisplayMatrixCell(selectedRun(day), rowId, sortedDays.value)
}

function columnBuildLabel(day) {
  return nightlyColumnHeaderSubline(selectedRun(day))
}

function runJenkinsLinkText(run) {
  const num = runJenkinsBuildNumberDisplay(run)
  if (num) return `Jenkins run ${num}`
  return 'Jenkins run'
}

/** @returns {{ showJenkins: boolean, s3: ReturnType<typeof runS3ArtifactsInlineLink> }} */
function runJenkinsRow(run) {
  const s3 = runS3ArtifactsInlineLink(run)
  const showJenkins = Boolean(safeHttpUrl(run?.jenkins_url) || runJenkinsBuildNumberDisplay(run))
  return { showJenkins, s3 }
}

/** @returns {{ href: string, label: string } | null} */
function runLeaderPr(run) {
  const href = safeHttpUrl(run?.promotion_gate?.leader_pr)
  if (!href) return null
  const match = href.match(/\/pull\/(\d+)(?:\b|\/|$)/i)
  return { href, label: match ? `#${match[1]}` : 'Open' }
}

function runTimestampLine(run) {
  const started = run?.started_at
  const duration = formatRunDuration(run)
  if (!started && !duration) return ''
  const parts = []
  if (started) parts.push(formatTimestamp(started))
  if (duration) parts.push(`Duration ${duration}`)
  return parts.join(' · ')
}

/** @returns {{ key: string, prefix: string, href: string, label: string }[]} */
function runFooterLinks(run) {
  /** @type {{ key: string, prefix: string, href: string, label: string }[]} */
  const links = []
  for (const entry of runArtifactPanelEntries(run)) {
    if (!entry.href || entry.id === 's3_artifacts') continue
    links.push({
      key: entry.id,
      prefix: `${entry.label}: `,
      href: entry.href,
      label: 'Open'
    })
  }
  return links
}

/** @returns {{ key: string, prefix: string, href: string, label: string }[]} */
function runOrgPulseLinks(run) {
  return runOrgPulsePanelLinks(run).map((entry) => ({
    key: entry.id,
    prefix: `${entry.label}: `,
    href: entry.href,
    label: 'Open'
  }))
}

function cellTestCounts(cell) {
  const t = cell?.tests
  if (!t || typeof t !== 'object') return null
  const passed = t.passed ?? 0
  const failed = t.failed ?? 0
  const skipped = t.skipped ?? 0
  if (passed === 0 && failed === 0 && skipped === 0) {
    return null
  }
  return { passed, failed, skipped }
}

</script>

<style scoped>
.nightly-health {
  margin-top: 0;
}

.pager-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}

.pager {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}

.pager-job-filter {
  margin-left: auto;
}

.pager-job-label {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
}

.pager-job-label-text {
  font-weight: 600;
  color: var(--te-pager-label, #374151);
}

.pager-job-select {
  font-size: 12px;
  padding: 6px 10px;
  border-radius: 6px;
  border: 1px solid var(--te-border, #e5e7eb);
  background: var(--te-surface, #fff);
  color: var(--te-text, #111827);
  max-width: min(420px, 55vw);
}

.pager-btn {
  background: var(--te-accent-soft, rgba(37, 99, 235, 0.08));
  border: 1px solid var(--te-accent-border, rgba(37, 99, 235, 0.25));
  color: var(--te-accent, #2563eb);
  padding: 6px 12px;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.pager-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.pager-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--te-pager-label, #374151);
}

.pager-count {
  font-weight: 500;
  color: var(--te-text-muted, #6b7280);
}

.day-snapshot-hint {
  font-size: 12px;
  color: var(--te-text-muted, #6b7280);
  margin: 0 0 10px;
  line-height: 1.4;
}

.pager-notice {
  font-size: 12px;
  color: var(--te-text-muted, #6b7280);
  background: var(--te-help-bg, #f3f4f6);
  border: 1px solid var(--te-border, #e5e7eb);
  border-radius: 6px;
  padding: 8px 12px;
  margin: 0 0 10px;
  line-height: 1.45;
}

.pager-link-btn {
  margin-left: 6px;
  font-size: 12px;
  font-weight: 600;
  color: var(--te-accent, #2563eb);
  background: none;
  border: none;
  padding: 0;
  cursor: pointer;
  text-decoration: underline;
}

.matrix-wrapper {
  overflow-x: auto;
  overflow-y: visible;
  margin-top: 16px;
  position: relative;
}

table.nightly-matrix {
  width: 100%;
  border-collapse: collapse;
  min-width: 800px;
}

table.nightly-matrix th,
table.nightly-matrix td {
  padding: 8px 6px;
  text-align: center;
  border-bottom: 1px solid var(--te-border, #1e4976);
  white-space: nowrap;
}

table.nightly-matrix th {
  font-size: 11px;
  color: var(--te-text-muted, #8899aa);
  font-weight: 600;
  position: sticky;
  top: 0;
  background: var(--te-sticky-bg, #0a1929);
  z-index: 10;
}

.comp-header {
  text-align: left;
  min-width: 180px;
}

.comp-name {
  text-align: left;
  font-weight: 500;
  padding: 8px 12px;
}

.comp-link {
  color: var(--te-link, #5ea7ff);
  font-size: 13px;
  font-weight: 600;
  text-decoration: none;
}

.comp-link:hover {
  color: var(--te-link-hover, #8ec5ff);
  text-decoration: underline;
}

.comp-label {
  color: var(--te-heading, var(--te-text-primary, inherit));
  font-size: 13px;
  font-weight: 600;
}

.date-header {
  min-width: 80px;
}

.date-header--selected,
.data-cell--selected {
  background: var(--te-accent-soft);
  box-shadow: inset 0 0 0 2px var(--te-accent-border);
}

.date-header-btn {
  background: none;
  border: none;
  color: inherit;
  cursor: pointer;
  padding: 0;
  width: 100%;
  display: flex;
  justify-content: center;
}

.date-cell {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1px;
}

.date-label {
  font-size: 11px;
  color: var(--te-date-label, inherit);
  font-weight: 600;
}

.build-label {
  font-size: 10px;
  color: var(--te-comp-stats, #6b8299);
  font-weight: 400;
  max-width: 120px;
  white-space: normal;
  text-align: center;
  line-height: 1.2;
}

.more-info-label {
  font-size: 10px;
  font-weight: 600;
  color: var(--te-accent, #2563eb);
  text-decoration: underline;
  text-underline-offset: 2px;
  margin-top: 2px;
}

.date-header-btn:hover .more-info-label,
.date-header-btn:focus-visible .more-info-label {
  text-decoration-thickness: 2px;
}

.empty-day-label {
  font-size: 10px;
  font-style: italic;
  color: var(--te-text-muted, #6b7280);
  font-weight: 400;
  max-width: 120px;
  white-space: normal;
  text-align: center;
  line-height: 1.2;
}

.cell-btn.cell-btn--static {
  cursor: default;
}

.data-cell {
  position: relative;
  padding: 4px 2px;
  vertical-align: middle;
}

.cell-btn {
  background: transparent;
  border: none;
  border-radius: 0;
  padding: 0;
  cursor: pointer;
  color: inherit;
  display: inline-flex;
  justify-content: center;
  align-items: center;
  width: 100%;
}

.cell {
  border-radius: 6px;
  padding: 8px 6px;
  min-width: 72px;
  min-height: 52px;
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  box-sizing: border-box;
}

.cell-green {
  background: rgba(46, 213, 115, 0.15);
  border: 1px solid rgba(46, 213, 115, 0.3);
}

.cell-amber,
.cell-blocked {
  background: rgba(255, 165, 2, 0.12);
  border: 1px solid rgba(255, 165, 2, 0.25);
}

.cell-red {
  background: rgba(255, 71, 87, 0.12);
  border: 1px solid rgba(255, 71, 87, 0.25);
}

.cell-muted,
.cell-neutral {
  background: rgba(107, 130, 153, 0.12);
  border: 1px solid rgba(107, 130, 153, 0.25);
}

.cell-pct {
  font-size: 16px;
  font-weight: 700;
  line-height: 1.1;
  max-width: 100px;
  white-space: normal;
  word-break: break-word;
}

.cell-pct-green {
  color: #2ed573;
}

.cell-pct-amber,
.cell-pct-blocked {
  color: #ffa502;
}

.cell-pct-red {
  color: #ff4757;
}

.cell-pct-muted,
.cell-pct-neutral {
  color: var(--te-text-muted);
}

.cell-substatus {
  font-size: 9px;
  font-weight: 600;
  color: var(--te-text-muted);
  margin-top: 3px;
  line-height: 1.2;
  /* DSC paths such as "aigateway.modelsAsAService" wrap inside the cell instead of widening the column. */
  max-width: 110px;
  white-space: normal;
  overflow-wrap: anywhere;
}

.cell-substatus.dsc-status-ready {
  color: #15803d;
}

.cell-substatus.dsc-status-not-ready {
  color: #b91c1c;
}

html.dark .cell-substatus.dsc-status-ready {
  color: #2ed573;
}

html.dark .cell-substatus.dsc-status-not-ready {
  color: #ff4757;
}

.cell-counts {
  display: flex;
  gap: 3px;
  justify-content: center;
  font-size: 9px;
  font-weight: 600;
  margin-top: 3px;
}

.cell-counts .cp {
  color: #2ed573;
}

.cell-counts .cf {
  color: #ff4757;
}

.cell-counts .cs {
  color: #ffa502;
}

.cell-na {
  color: var(--te-cell-na, #4a5568);
  font-size: 13px;
}

.day-panel {
  padding: 16px 18px;
  border: 1px solid var(--te-panel-border, #d1d5db);
  border-radius: 8px;
  background: var(--te-panel-bg-strong, #ffffff);
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.35);
}

.cell--has-reason {
  cursor: help;
}

.cell--has-reason:focus-visible {
  outline: 2px solid var(--te-accent, #2563eb);
  outline-offset: 1px;
}

.nightly-reason-tip {
  position: fixed;
  z-index: 2100;
  max-width: calc(100vw - 24px);
  padding: 10px 12px;
  border-radius: 8px;
  box-sizing: border-box;
  pointer-events: none;
  font-size: 13px;
  line-height: 1.4;
  text-align: left;
}

.nightly-reason-tip-label {
  margin-bottom: 4px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.02em;
  text-transform: uppercase;
  opacity: 0.7;
}

.nightly-reason-tip-text {
  overflow-wrap: anywhere;
}

.day-panel--popup {
  position: fixed;
  z-index: 2000;
  width: min(380px, calc(100vw - 24px));
  max-height: min(70vh, 420px);
  overflow-y: auto;
  margin: 0;
  box-sizing: border-box;
}

.day-panel-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 12px;
}

.day-panel-header h3 {
  margin: 0;
  font-size: 16px;
  color: var(--te-heading);
}

.day-panel-title {
  display: flex;
  align-items: center;
  gap: 8px;
}

.s3-help-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: none;
  background: transparent;
  color: var(--te-link);
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
  padding: 2px 0;
}

.s3-help-btn:hover {
  text-decoration: underline;
}

.s3-help-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  border: 1px solid currentColor;
  font-size: 11px;
  font-weight: 600;
}

.s3-help-btn:focus-visible,
.s3-help-close:focus-visible {
  outline: 2px solid var(--te-accent);
  outline-offset: 2px;
}

.s3-help-popover {
  margin: 0 0 12px;
  padding: 10px 12px;
  border: 1px solid var(--te-border);
  border-radius: 6px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--te-text-muted);
}

.s3-help-popover ol {
  margin: 6px 0 0;
  padding-left: 18px;
}

.s3-help-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.s3-help-close {
  background: transparent;
  border: none;
  color: var(--te-text-muted);
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
  padding: 0 2px;
}

.day-panel-close {
  background: transparent;
  border: 1px solid var(--te-border);
  color: var(--te-text-muted);
  padding: 4px 10px;
  border-radius: 4px;
  cursor: pointer;
  font-size: 12px;
}

.selection-error {
  color: #ffa502;
  font-size: 13px;
}

.run-list {
  list-style: none;
  margin: 0;
  padding: 0;
}

.run-list-item {
  padding: 10px 0;
  border-bottom: 1px solid var(--te-divider-soft);
  font-size: 12px;
  line-height: 1.45;
  color: var(--te-text-muted);
}

.run-list-item--selected {
  border-left: 3px solid var(--te-accent);
  padding-left: 10px;
}

.run-lines {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.run-line {
  font-size: 12px;
  font-weight: 400;
  color: var(--te-text-muted);
}

.run-inline-link {
  color: var(--te-link);
  font-size: inherit;
  font-weight: inherit;
  text-decoration: underline;
  text-underline-offset: 2px;
}

.run-inline-link:hover {
  color: var(--te-link-hover, var(--te-link));
}

.day-panel-empty {
  font-size: 13px;
  color: var(--te-text-muted);
}
</style>

<!-- Teleport renders on body: opaque panel + theme tokens (not scoped) -->
<style>
.test-execution-theme.nightly-day-popup {
  background: #ffffff;
  color: #111827;
  border: 1px solid #d1d5db;
  box-shadow: 0 16px 48px rgba(15, 23, 42, 0.28);
}

.test-execution-theme.nightly-day-popup .day-panel-header h3,
.test-execution-theme.nightly-day-popup .run-build {
  color: #111827;
}

.test-execution-theme.nightly-day-popup .run-list-meta,
.test-execution-theme.nightly-day-popup .run-list-detail,
.test-execution-theme.nightly-day-popup .run-status,
.test-execution-theme.nightly-day-popup .day-panel-empty,
.test-execution-theme.nightly-day-popup .day-panel-close {
  color: #4b5563;
}

html.dark .test-execution-theme.nightly-day-popup {
  background: #0a1929;
  color: #e8eef4;
  border-color: #1e4976;
  box-shadow: 0 16px 48px rgba(0, 0, 0, 0.65);
}

html.dark .test-execution-theme.nightly-day-popup .day-panel-header h3,
html.dark .test-execution-theme.nightly-day-popup .run-build {
  color: #ffffff;
}

html.dark .test-execution-theme.nightly-day-popup .run-list-meta,
html.dark .test-execution-theme.nightly-day-popup .run-list-detail,
html.dark .test-execution-theme.nightly-day-popup .run-status,
html.dark .test-execution-theme.nightly-day-popup .day-panel-empty,
html.dark .test-execution-theme.nightly-day-popup .day-panel-close {
  color: #8899aa;
}

.test-execution-theme.nightly-day-popup .s3-help-popover {
  background: #f9fafb;
  border-color: #d1d5db;
  color: #374151;
}

html.dark .test-execution-theme.nightly-day-popup .s3-help-popover {
  background: #0f2236;
  border-color: #1e4976;
  color: #c8d4de;
}

html.dark .test-execution-theme.nightly-day-popup .run-list-item {
  border-bottom-color: rgba(255, 255, 255, 0.08);
}

html.dark .test-execution-theme .pager-btn {
  background: rgba(94, 167, 255, 0.12);
  border: 1px solid rgba(94, 167, 255, 0.35);
  color: #5ea7ff;
}

html.dark .test-execution-theme .pager-label {
  color: #c8d4de;
}
</style>
