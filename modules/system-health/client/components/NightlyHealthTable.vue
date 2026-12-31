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
          ← Newer builds
        </button>
        <span class="pager-label">
          {{ visibleDayRangeLabel }}
          <span class="pager-count">({{ visibleDays.length }} {{ visibleDays.length === 1 ? 'day' : 'days' }}{{ hiddenDaysNote }})</span>
        </span>
        <button
          type="button"
          class="pager-btn"
          :disabled="!canStepWindowOlder"
          :title="canStepWindowOlder ? undefined : `No builds before ${friendlyDate(windowMinDate)}`"
          @click="emit('step-window', -1)"
        >
          Older builds →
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

    <div v-if="buildView" class="gate-strip-legend" aria-label="How to read the table">
      <span class="gate-strip-legend-title">
        One column per nightly build (newest first), grouped by day. Each component cell has one slot per quality gate of that build:
      </span>
      <span class="gate-strip-legend-gates">
        <span v-for="gate in RUN_GATES" :key="gate.id"><b>{{ gate.short }}</b> {{ gate.label }}</span>
      </span>
      <span class="gate-strip-legend-tones">
        <span><i class="gate-slot gate-slot--green" /> passed</span>
        <span><i class="gate-slot gate-slot--red" /> failed (any failed test)</span>
        <span><i class="gate-slot gate-slot--blocked" /> blocked (did not run: BVT failed)</span>
        <span><i class="gate-slot gate-slot--grey" /> no tests</span>
        <span><i class="gate-slot gate-slot--pending" /> running / not reported</span>
      </span>
      <span v-if="requiredGates" class="gate-strip-legend-verdicts">
        <b>Nightly build verdict</b>
        <span v-for="v in PAYLOAD_VERDICTS" :key="v.verdict" class="verdict" :class="`verdict--${v.verdict}`">{{ v.symbol }} {{ v.label }}</span>
        <span>{{ requiredGates }} must pass for every component.</span>
      </span>
    </div>

    <p v-if="buildView && buildColumns.length === 0" class="no-builds" role="status">{{ noBuildsMessage }}</p>
    <div v-else class="matrix-wrapper">
      <table class="nightly-matrix" :class="{ 'nightly-matrix--builds': buildView }">
        <thead v-if="buildView">
          <tr>
            <th class="comp-header" rowspan="2">Nightly build</th>
            <th
              v-for="day in daysWithBuilds"
              :key="day.date"
              class="date-header date-band"
              :colspan="day.runs.length"
              :class="{ 'date-header--selected': selectedDate === day.date }"
            >
              <button
                type="button"
                class="date-header-btn"
                :title="`Show all builds on ${day.date}`"
                @click="onMatrixDayClick(day.date, $event)"
              >
                <div class="date-cell">
                  <span class="date-label">{{ friendlyDate(day.date) }}</span>
                  <span class="build-label">{{ dayBuildsSummary(day) }}</span>
                  <span v-if="showMoreInfo" class="more-info-label">More info</span>
                </div>
              </button>
            </th>
          </tr>
          <tr>
            <th
              v-for="col in tableColumns"
              :key="col.key"
              class="build-header"
              :class="{ 'col-day-start': col.firstOfDay }"
            >
              <div class="build-head">
                <span class="build-head-num">BVT {{ buildNumberLabel(col.run) }}</span>
                <span class="build-head-time">{{ buildTime(col) }}</span>
                <span v-if="col.image" class="build-head-image" :title="col.image.image">fbc {{ col.image.short }}</span>
                <span
                  v-if="col.image?.rerunOf"
                  class="build-head-rerun"
                  :title="`Build ${col.image.attempt} on this FBC image: same image as ${buildNumberLabel(col.image.rerunOf)}`"
                >rerun of {{ buildNumberLabel(col.image.rerunOf) }}</span>
              </div>
            </th>
          </tr>
          <tr class="verdict-row">
            <th class="comp-header" scope="row">Nightly build verdict</th>
            <th
              v-for="col in tableColumns"
              :key="`verdict-${col.key}`"
              class="verdict-cell"
              :class="{ 'col-day-start': col.firstOfDay }"
            >
              <span
                v-if="verdictFor(col)"
                class="verdict"
                :class="`verdict--${verdictFor(col).verdict}`"
                :aria-label="verdictTitle(col)"
                tabindex="0"
                role="note"
                @mouseenter="showVerdictTip(col, $event)"
                @mouseleave="hideReasonTip"
                @focus="showVerdictTip(col, $event)"
                @blur="hideReasonTip"
              >{{ verdictFor(col).symbol }} {{ verdictFor(col).label }}</span>
              <span v-else class="build-head-time" title="No verdict: the gate results of this build are not available">–</span>
            </th>
          </tr>
        </thead>
        <thead v-else>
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
          <template v-for="(rowId, rowIndex) in tableRowIds" :key="rowId">
          <tr v-if="buildView && rowGroupLabel(rowIndex)" class="row-group">
            <th scope="rowgroup" :colspan="tableColumns.length + 1">{{ rowGroupLabel(rowIndex) }}</th>
          </tr>
          <tr>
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
              v-for="col in tableColumns"
              :key="`${rowId}-${col.key}`"
              class="data-cell"
              :class="{
                'data-cell--selected': cellsOpenDayPanel && selectedDate === col.day.date,
                'col-day-start': buildView && col.firstOfDay
              }"
            >
              <component
                :is="cellsOpenDayPanel ? 'button' : 'div'"
                v-bind="cellsOpenDayPanel ? { type: 'button' } : {}"
                class="cell-btn"
                :class="{ 'cell-btn--static': !cellsOpenDayPanel }"
                @click="cellsOpenDayPanel && onMatrixDayClick(col.day.date, $event, rowId)"
              >
                <div
                  v-if="cellOpensGates(col, rowId)"
                  class="cell cell-strip cell--opens-gates"
                  tabindex="0"
                  role="button"
                  :aria-label="stripAriaLabel(col, rowId)"
                  @click="openGatesDialog(col, rowId)"
                  @keydown.enter="openGatesDialog(col, rowId)"
                >
                  <div class="gate-strip">
                    <span
                      v-for="slot in slotsFor(col, rowId)"
                      :key="slot.gate"
                      class="gate-strip-col"
                      :title="slot.text"
                    >
                      <i class="gate-slot" :class="`gate-slot--${slot.tone}`" />
                      <span class="gate-slot-label">{{ slot.short }}</span>
                    </span>
                  </div>
                </div>
                <template v-else-if="colCell(col, rowId)">
                  <div
                    class="cell"
                    :class="[
                      `cell-${cellTone(col, rowId)}`,
                      { 'cell--has-reason': cellHasTip(col, rowId) }
                    ]"
                    v-bind="cellAttrs(col, rowId)"
                    @mouseenter="showReasonTip(col, rowId, $event)"
                    @mouseleave="hideReasonTip"
                    @focus="showReasonTip(col, rowId, $event)"
                    @blur="hideReasonTip"
                  >
                    <div
                      class="cell-pct"
                      :class="`cell-pct-${cellTone(col, rowId)}`"
                    >
                      {{ cellDisplayStatus(colCell(col, rowId)) }}
                    </div>
                    <div
                      v-for="caption in [cellDscCaption(rowId, colCell(col, rowId))].filter(Boolean)"
                      :key="caption.text"
                      class="cell-substatus"
                      :class="dscSourceStatusClass(caption.status)"
                      :title="caption.title"
                    >
                      {{ caption.text }}
                    </div>
                    <div v-if="!buildView && cellTestCounts(colCell(col, rowId))" class="cell-counts">
                      <span class="cp">{{ cellTestCounts(colCell(col, rowId)).passed }}</span>
                      <span class="cf">{{ cellTestCounts(colCell(col, rowId)).failed }}</span>
                      <span class="cs">{{ cellTestCounts(colCell(col, rowId)).skipped }}</span>
                    </div>
                  </div>
                </template>
                <span v-else-if="col.dayMode && selectionError(col.day)" class="cell-na" :title="selectionError(col.day)">!</span>
                <span v-else class="cell-na">–</span>
              </component>
            </td>
          </tr>
          </template>
        </tbody>
      </table>
    </div>

    <NightlyBuildGatesDialog
      :open="Boolean(gatesDialogTarget)"
      :component-id="gatesDialogTarget?.rowId || ''"
      :component-label="gatesDialogTarget?.label || ''"
      :run="gatesDialogTarget?.run || null"
      :image="gatesDialogTarget?.image || null"
      :days="sortedDays"
      @close="gatesDialogTarget = null"
    />
    <Teleport to="body">
      <div
        v-if="reasonTip"
        :id="reasonTipId"
        role="tooltip"
        class="test-execution-theme nightly-day-popup nightly-reason-tip"
        :style="reasonTipStyle"
      >
        <div class="nightly-reason-tip-label">{{ reasonTip.label }}</div>
        <div v-for="line in reasonTip.lines" :key="line" class="nightly-reason-tip-text">{{ line }}</div>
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
        <button type="button" class="day-panel-close day-panel-close--floating" aria-label="Close" title="Close" @click="dismissDayPanel">
          <svg class="day-panel-close-icon" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
            <path d="M3.5 3.5l9 9m0-9l-9 9" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
          </svg>
        </button>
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
              <!-- Compute once per run instead of per binding: the v-for over a one-item array scopes promotionGate(run) to the template block. -->
              <template v-for="pg in [cellsOpenDayPanel ? promotionGate(run) : null]" :key="pg ? 'pg' : 'none'">
              <template v-for="jenkinsRow in [runJenkinsRow(run)]" :key="`${jenkinsRow.showJenkins ? 'j' : 's3'}-${jenkinsRow.s3?.href || ''}`">
                <div v-if="jenkinsRow.showJenkins" class="run-line run-line-jenkins">
                  <a
                    v-if="safeHttpUrl(run.jenkins_url)"
                    class="run-inline-link"
                    :href="safeHttpUrl(run.jenkins_url)"
                    target="_blank"
                    rel="noopener noreferrer"
                  >{{ runJenkinsLinkText(run) }}</a>
                  <span v-else>{{ runJenkinsLinkText(run) }}</span><span
                    v-if="pg && pg.status"
                    class="status-badge status-badge--inline"
                    :class="`status-badge--${pg.status.tone}`"
                    :title="pg.status.tooltip"
                    tabindex="0"
                  >{{ pg.status.label }}</span><template v-if="jenkinsRow.s3"> · <template v-if="jenkinsRow.s3.plainPrefix"><span class="run-s3-prefix">{{ jenkinsRow.s3.plainPrefix }}</span><span v-text="' '" class="run-s3-gap" /></template><a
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
                      v-if="issue.href"
                      class="run-inline-link"
                      :href="issue.href"
                      target="_blank"
                      rel="noopener noreferrer"
                    >{{ issue.key }}</a><span v-else>{{ issue.key }}</span><template v-if="issue.action"> ({{ issue.action }})</template>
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
              <div v-if="runTimestampLine(run)" class="run-line">{{ runTimestampLine(run) }}</div>

              <div v-if="!panelRowId && lastPanelRowId" class="run-line scoped-line" data-testid="day-panel-expanded">
                <div class="gate-main">
                  <button type="button" class="day-panel-toggle scoped-toggle" data-testid="day-panel-hide-rest" @click="hideRestFocusedRows">Hide all results</button>
                </div>
              </div>
              <template v-if="panelRowId">
                <div class="run-line scoped-line" data-testid="run-scoped-row">
                  <button type="button" class="scoped-toggle" data-testid="day-panel-focus-clear" @click="showAllFocusedRows">Show all results</button>
                  <template v-for="cell in [scopedMatch(run)]" :key="cell">
                    <template v-if="cell">
                      <div class="scoped-result">
                        <span class="gate-comp-name" :class="{ 'gate-comp-name--failed': scopedToneOf(cell) === 'fail' }">{{ scopedName(cell) }}</span>
                        <span class="gate-result" :class="`gate-result--${scopedToneOf(cell)}`">{{ scopedStatusLabel(cell) }}</span>
                        <span v-if="scopedCounts(cell)" class="gate-counts">{{ scopedCounts(cell) }}</span>
                      </div>
                      <div v-if="scopedCaption(cell)" class="gate-sub">{{ scopedCaption(cell) }}</div>
                    </template>
                    <div v-else class="gate-sub">Not reported in this build.</div>
                  </template>
                </div>
              </template>
              <template v-else>
              <div v-if="pg && pg.gates.length" class="run-line gates-line" data-testid="run-gates">
                <ul class="gates-list">
                  <li v-for="gate in pg.gates" :key="gate.id" class="gate-row" :class="`gate-row--${gate.tone}`">
                    <div class="gate-main">
                      <span class="gate-comp-name" :class="{ 'gate-comp-name--failed': gate.tone === 'fail' }">{{ gate.name }}</span>
                      <span class="gate-counts">{{ gate.tests.passed }} passed · {{ gate.tests.failed }} failed · {{ gate.tests.skipped }} skipped</span>
                    </div>
                  </li>
                </ul>
              </div>
              <div v-if="pg && pg.components.length" class="run-line gates-line" data-testid="run-component-tests">
                <div class="gates-heading">
                  Component tests · {{ pg.totals.passed }} passed · {{ pg.totals.failed }} failed · {{ pg.totals.skipped }} skipped
                </div>
                <ul class="gates-list">
                  <li v-for="comp in pg.components" :key="comp.id" class="gate-row" :class="`gate-row--${comp.tone}`">
                    <div class="gate-main">
                      <span class="gate-comp-name" :class="{ 'gate-comp-name--failed': comp.tests.failed > 0 }">{{ comp.name }}</span>
                      <span class="gate-counts">{{ comp.tests.passed }} passed · {{ comp.tests.failed }} failed · {{ comp.tests.skipped }} skipped</span>
                      <span v-if="comp.dsc" class="gate-build-num">DSC {{ comp.dsc }}</span>
                    </div>
                  </li>
                </ul>
              </div>
              <div v-else-if="pg && pg.gates.length" class="run-line gates-line" data-testid="run-component-tests-empty">
                <div class="gates-heading">Component tests</div>
                <div class="gate-sub">No component tests reported for this build yet.</div>
              </div>
              <div v-if="pg && pg.unmapped.length" class="run-line gates-line" data-testid="run-unmapped">
                <div class="gate-sub">Unmapped suites (no matrix row): {{ pg.unmapped.join(', ') }}</div>
              </div>
              </template>
              </template>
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
  collectComponentMetaById,
  resolveDisplayMatrixCell,
  cellDisplayStatus,
  EMPTY_DAY_REASON,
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
  promotionGatePanel,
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
import NightlyBuildGatesDialog from './NightlyBuildGatesDialog.vue'
import {
  PAYLOAD_VERDICTS,
  RUN_GATES,
  componentRunSlots,
  failedBvtStage,
  fbcImagesForRuns,
  gateOnlyComponents,
  payloadVerdict,
  requiredGatesLabel
} from '../composables/nightlyQualityGates'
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
  },
  /**
   * One column per nightly build instead of one per day (RHAI-59062): the nightly build verdict on top, and in each
   * component cell one slot per quality gate; clicking it opens that build's gates. Only for tables whose cells are
   * not buttons (cellsOpenDayPanel false).
   */
  buildView: {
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
  panelRowId.value = null
  lastPanelRowId.value = null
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
const panelRowId = ref(null)
const lastPanelRowId = ref(null)
const REASON_TIP_WIDTH = 320

const reasonTipStyle = computed(() => ({
  top: `${reasonTip.value?.top ?? 0}px`,
  left: `${reasonTip.value?.left ?? 0}px`,
  width: `${REASON_TIP_WIDTH}px`
}))

/** Run shown in a column: the build itself (build columns) or the day's selected run (day columns). */
function colRun(col) {
  return col.dayMode ? selectedRun(col.day) : col.run
}

function colCell(col, rowId) {
  if (col.dayMode) return cellFor(col.day, rowId)
  return col.run ? resolveDisplayMatrixCell(col.run, rowId, sortedDays.value) : null
}

/** Build view: a stage that never ran is grey like a blocked gate, so only what failed is red. */
function cellTone(col, rowId) {
  const cell = colCell(col, rowId)
  return props.buildView && cell?.state === 'blocked' ? 'blocked' : nightlyCellTone(cell)
}

/** Build view: the failure reason belongs to the first stage that failed; a later stage only points to it. */
function stageReason(run, rowId) {
  const stage = failedBvtStage(run)
  if (rowId === stage) return run.deployment?.reason?.trim() || undefined
  return stage === 'cluster-health' && rowId === 'operator-health' ? `${rowName(stage)} failed first` : undefined
}

function cellReason(col, rowId) {
  if (!props.showDeploymentReason || props.cellsOpenDayPanel) return undefined
  if (props.buildView) return stageReason(col.run, rowId)
  return deploymentReasonTooltip(colRun(col), rowId)
}

/** Card under a pipeline stage cell: why the deployment failed and, in the build view, the health check counts. */
function showReasonTip(col, rowId, event) {
  const reason = cellReason(col, rowId)
  const lines = [reason, healthCheckCounts(col, rowId)].filter(Boolean)
  showTip(event, reason && !props.buildView ? 'Why the deployment failed' : `${rowName(rowId)}: ${cellDisplayStatus(colCell(col, rowId))}`, lines)
}

/** Card under a build's verdict: what decided it. */
function showVerdictTip(col, event) {
  const { meaning, reasons } = verdictFor(col)
  showTip(event, `${meaning}:`, reasons)
}

/** Small card under a cell, on hover or keyboard focus. */
function showTip(event, label, lines) {
  const target = event?.currentTarget
  if (lines.length === 0 || !target?.getBoundingClientRect) return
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
  reasonTip.value = { label, lines, top, left }
}

function hideReasonTip() {
  reasonTip.value = null
}

/** Rows that are BVT checks, not components: they don't open the gate view. */
const NON_COMPONENT_ROW_IDS = new Set(['cluster-health', 'operator-health'])

const gatesDialogTarget = ref(null)

function cellOpensGates(col, rowId) {
  return props.buildView && !props.cellsOpenDayPanel && !NON_COMPONENT_ROW_IDS.has(rowId)
}

function cellHasTip(col, rowId) {
  return Boolean(cellReason(col, rowId) || healthCheckCounts(col, rowId))
}

function cellAttrs(col, rowId) {
  return cellHasTip(col, rowId) ? { tabindex: 0, 'aria-describedby': reasonTipId } : {}
}

/**
 * Build view: health check counts of a pipeline stage that did not pass, for its hover card. A passed stage needs
 * no explanation, and bare numbers in the cell read as deployments.
 */
function healthCheckCounts(col, rowId) {
  if (!props.buildView || !NON_COMPONENT_ROW_IDS.has(rowId)) return ''
  const cell = colCell(col, rowId)
  if (nightlyCellTone(cell) === 'green') return ''
  const counts = cellTestCounts(cell)
  return counts ? `Health checks: ${counts.passed} passed · ${counts.failed} failed · ${counts.skipped} skipped` : ''
}

/** Heading above the first pipeline stage row and the first component row. */
function rowGroupLabel(index) {
  const isStage = (i) => NON_COMPONENT_ROW_IDS.has(tableRowIds.value[i])
  if (index > 0 && isStage(index) === isStage(index - 1)) return ''
  return isStage(index) ? 'BVT Pipeline stages' : 'Components'
}

/** FBC image per build of the visible days. */
const fbcImages = computed(() => fbcImagesForRuns(visibleDays.value.flatMap((day) => day.runs || [])))

/** Build view: days with a build of the selected version. The other days get no column, only a count. */
const daysWithBuilds = computed(() => visibleDays.value.filter(dayHasRuns))

const hiddenDaysNote = computed(() => {
  const hidden = props.buildView ? visibleDays.value.length - daysWithBuilds.value.length : 0
  return hidden > 0 ? `, ${hidden} without a build` : ''
})

const noBuildsMessage = computed(() =>
  `${emptyNightlyDayMessage({ empty_reason: EMPTY_DAY_REASON.NO_MATCHING_RUNS }, props.versionFilter)} in these dates.`)

/** Build columns: one per nightly build, newest first, grouped by day. */
const buildColumns = computed(() => {
  const cols = []
  for (const day of daysWithBuilds.value) {
    const runs = (Array.isArray(day.runs) ? day.runs : [])
      .filter((run) => run && typeof run === 'object')
      .sort((a, b) => String(b.started_at || '').localeCompare(String(a.started_at || '')))
    runs.forEach((run, index) => {
      cols.push({ key: run.run_id, day, run, image: fbcImages.value.get(run.run_id) || null, firstOfDay: index === 0 })
    })
  }
  return cols
})

const tableColumns = computed(() => (props.buildView
  ? buildColumns.value
  : visibleDays.value.map((day) => ({ key: day.date, day, run: null, dayMode: true, firstOfDay: true }))))

function dayBuildsSummary(day) {
  const runs = Array.isArray(day.runs) ? day.runs : []
  const images = new Set(runs.map((run) => fbcImages.value.get(run.run_id)?.image).filter(Boolean))
  const builds = `${runs.length} build${runs.length === 1 ? '' : 's'}`
  return images.size > 0 ? `${builds} · ${images.size} FBC image${images.size === 1 ? '' : 's'}` : builds
}

function buildNumberLabel(run) {
  const num = runJenkinsBuildNumberDisplay(run)
  return num ? `#${String(num).replace(/^#/, '')}` : ''
}

/** Start time of a build. Runs are filed under the day they finish, so a start on another day says which. */
function buildTime(col) {
  const t = Date.parse(col.run?.started_at || '')
  if (Number.isNaN(t)) return ''
  const iso = new Date(t).toISOString()
  const day = iso.slice(0, 10) === col.day.date ? '' : `${friendlyDate(iso.slice(0, 10))}, `
  return `${day}${iso.slice(11, 16)} UTC`
}

/** Row ids of components that only the gates after BVT report. */
const GATE_ROW_PREFIX = 'gate-component:'

/** Matrix rows, plus in the build view the components that only a later gate reports. */
const tableRowIds = computed(() => {
  if (!props.buildView) return rowIds.value
  const extra = gateOnlyComponents(buildColumns.value.map((col) => col.run), rowIds.value.map(rowName))
  return [...rowIds.value, ...extra.map((name) => `${GATE_ROW_PREFIX}${name}`)]
})

const componentMeta = computed(() => collectComponentMetaById(sortedDays.value))

/** Gate slots of every component in every shown build. */
const slots = computed(() => {
  const map = new Map()
  if (!props.buildView) return map
  for (const col of buildColumns.value) {
    for (const rowId of tableRowIds.value) {
      if (NON_COMPONENT_ROW_IDS.has(rowId)) continue
      const component = { id: rowId, label: rowName(rowId) }
      map.set(`${rowId}|${col.key}`, componentRunSlots(col.run, component, sortedDays.value, componentMeta.value))
    }
  }
  return map
})

function slotsFor(col, rowId) {
  return slots.value.get(`${rowId}|${col.key}`) || []
}

/** Verdict per nightly build; null for a build published without gate results. */
const verdicts = computed(() => new Map(buildColumns.value.map((col) => [col.key, payloadVerdict(col.run)])))

const requiredGates = computed(() => requiredGatesLabel(buildColumns.value.map((col) => col.run)))

function verdictFor(col) {
  return verdicts.value.get(col.key)
}

function verdictTitle(col) {
  const { label, meaning, reasons } = verdictFor(col)
  return `${label === meaning ? label : `${label}, ${meaning.toLowerCase()}`}: ${reasons.join('. ')}`
}

function stripAriaLabel(col, rowId) {
  const results = slotsFor(col, rowId).map((slot) => slot.text).join('; ')
  return `${rowName(rowId)}, build ${buildNumberLabel(col.run)}: ${results}. Open the quality gates of this build.`
}

function openGatesDialog(col, rowId) {
  if (!cellOpensGates(col, rowId)) return
  hideReasonTip()
  gatesDialogTarget.value = { rowId, label: rowName(rowId), run: col.run, image: col.image }
}

watch(
  () => props.tabPanelActive,
  (active) => {
    if (!active) gatesDialogTarget.value = null
  }
)

function showAllFocusedRows() {
  lastPanelRowId.value = panelRowId.value
  panelRowId.value = null
}

function hideRestFocusedRows() {
  panelRowId.value = lastPanelRowId.value
}

function onMatrixDayClick(date, event, rowId = null) {
  panelRowId.value = rowId
  lastPanelRowId.value = rowId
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
  if (rowId.startsWith(GATE_ROW_PREFIX)) return rowId.slice(GATE_ROW_PREFIX.length)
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

function scopedMatch(run) {
  if (!panelRowId.value) return null
  return resolveDisplayMatrixCell(run, panelRowId.value, sortedDays.value)
}

function scopedName(cell) {
  return panelRowId.value ? rowName(panelRowId.value) : cell?.name || ''
}

function scopedStatusLabel(cell) {
  return cell ? cellDisplayStatus(cell) : ''
}

function scopedToneOf(cell) {
  const s = String(scopedStatusLabel(cell)).trim().toLowerCase()
  if (!s) return 'unknown'
  if (Number(cell?.tests?.failed) > 0) return 'fail'
  if (/not[\s_-]*ready|fail|blocked/.test(s)) return 'fail'
  if (/ready|pass|success/.test(s)) return 'pass'
  return 'unknown'
}

function scopedCounts(cell) {
  const t = cell?.tests
  if (!t || typeof t !== 'object') return ''
  const passed = Number(t.passed) || 0
  const failed = Number(t.failed) || 0
  const skipped = Number(t.skipped) || 0
  return `${passed} passed · ${failed} failed · ${skipped} skipped`
}

function scopedCaption(cell) {
  if (!cell) return ''
  const parts = []
  const caption = cellDscCaption(panelRowId.value, cell)
  if (caption?.text) parts.push(caption.text)
  else if (cell.dsc_component) parts.push(`DSC ${cell.dsc_component}: ${cell.source_status || cell.state || ''}`)
  return parts.join(' · ')
}

function cellFor(day, rowId) {
  return resolveDisplayMatrixCell(selectedRun(day), rowId, sortedDays.value)
}

function columnBuildLabel(day) {
  return nightlyColumnHeaderSubline(selectedRun(day))
}

function runJenkinsLinkText(run) {
  const num = runJenkinsBuildNumberDisplay(run)
  const gate = typeof run?.promotion_gate?.quality_gate === 'string' ? run.promotion_gate.quality_gate.trim() : ''
  const gateCap = gate ? gate.charAt(0).toUpperCase() + gate.slice(1).toLowerCase() : ''
  const suffix = num ? ` ${num}` : ''
  return gateCap ? `Jenkins ${gateCap} Tests${suffix}` : `Jenkins Tests${suffix}`
}

/** @returns {{ showJenkins: boolean, s3: ReturnType<typeof runS3ArtifactsInlineLink> }} */
function runJenkinsRow(run) {
  const s3 = runS3ArtifactsInlineLink(run)
  const showJenkins = Boolean(safeHttpUrl(run?.jenkins_url) || runJenkinsBuildNumberDisplay(run))
  return { showJenkins, s3 }
}

/** @returns {ReturnType<typeof promotionGatePanel>} */
function promotionGate(run) {
  return promotionGatePanel(run)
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

.cell-amber {
  background: rgba(255, 165, 2, 0.12);
  border: 1px solid rgba(255, 165, 2, 0.25);
}

.cell-red {
  background: rgba(255, 71, 87, 0.12);
  border: 1px solid rgba(255, 71, 87, 0.25);
}

/* Blocked = it never ran because an earlier check failed */
.cell-blocked,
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

.cell-pct-amber {
  color: #ffa502;
}

.cell-pct-red {
  color: #ff4757;
}

.cell-pct-blocked,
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

.cell--opens-gates {
  cursor: pointer;
  transition: box-shadow 0.12s ease;
}

.cell--opens-gates:hover,
.cell--opens-gates:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px var(--te-accent, #2563eb);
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

/* RHAI-59062: one slot per quality gate in a component cell */
.cell-strip {
  gap: 3px;
  padding: 6px 6px 4px;
  background: transparent;
  border: 1px solid var(--te-border, rgba(107, 130, 153, 0.25));
}

.gate-strip {
  display: flex;
  gap: 2px;
}

.gate-strip-col {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
}

.gate-slot {
  display: inline-block;
  width: 13px;
  height: 20px;
  border-radius: 3px;
  box-sizing: border-box;
}

.gate-slot--green { background: #2ed573; }
.gate-slot--red { background: #ff4757; }
.gate-slot--grey { background: #a3afbd; }
.gate-slot--blocked {
  background: repeating-linear-gradient(135deg, #6b8299 0 2px, transparent 2px 4px);
  border: 1px solid #6b8299;
}
.gate-slot--pending { background: transparent; border: 1px dashed rgba(107, 130, 153, 0.55); }

.gate-slot-label {
  font-size: 8px;
  line-height: 1;
  color: var(--te-text-muted);
  font-weight: 600;
}

.no-builds {
  margin: 0;
  padding: 24px;
  text-align: center;
  color: var(--te-text-muted);
}

.gate-strip-legend {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0 0 10px;
  font-size: 12px;
  color: var(--te-text-muted);
}

.gate-strip-legend-gates,
.gate-strip-legend-tones {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 14px;
  align-items: center;
}

.gate-strip-legend-tones .gate-slot {
  width: 10px;
  height: 12px;
  vertical-align: middle;
}

.gate-strip-legend-verdicts {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 10px;
  align-items: center;
}

/* RHAI-59062: verdict of each build, and the headings of the two row groups */
.verdict {
  display: inline-block;
  padding: 2px 8px;
  border: 1px solid transparent;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 700;
  white-space: nowrap;
}

.verdict-row .verdict {
  cursor: help;
}

.verdict--candidate { color: #15803d; background: rgba(46, 213, 115, 0.15); border-color: rgba(46, 213, 115, 0.4); }
.verdict--in_progress { color: #b45309; background: rgba(255, 165, 2, 0.12); border-color: rgba(255, 165, 2, 0.4); }
.verdict--rejected { color: #b91c1c; background: rgba(255, 71, 87, 0.12); border-color: rgba(255, 71, 87, 0.4); }
html.dark .verdict--candidate { color: #2ed573; }
html.dark .verdict--in_progress { color: #ffa502; }
html.dark .verdict--rejected { color: #ff6b78; }

.verdict-cell {
  padding: 4px 6px;
  font-weight: 400;
}

table.nightly-matrix--builds tr.row-group th {
  position: static;
  padding: 8px 10px;
  font-size: 14px;
  font-weight: 700;
  color: var(--te-text);
}

/* RHAI-59062: one column per nightly build */
.date-band {
  border-left: 2px solid var(--te-border-strong, rgba(107, 130, 153, 0.45));
}

.build-header {
  padding: 4px 6px;
  font-weight: 400;
  vertical-align: top;
}

.col-day-start {
  border-left: 2px solid var(--te-border-strong, rgba(107, 130, 153, 0.45));
}

.build-head {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1px;
  font-size: 11px;
  line-height: 1.3;
}

.build-head-num {
  font-weight: 700;
}

.build-head-time,
.build-head-image {
  color: var(--te-text-muted);
}

.build-head-image {
  font-family: var(--te-font-mono, ui-monospace, monospace);
  font-size: 10px;
}

.build-head-rerun {
  margin-top: 2px;
  padding: 0 6px;
  border-radius: 8px;
  font-size: 10px;
  font-weight: 600;
  background: rgba(255, 165, 2, 0.16);
  color: #b45309;
}

.day-panel-close-icon {
  display: block;
}

.day-panel-close--floating {
  position: sticky;
  top: 0;
  z-index: 3;
  float: right;
  margin: 0 0 -2rem 0;
}

.day-panel-toggle {
  border: none;
  background: none;
  color: var(--te-link, #2563eb);
  cursor: pointer;
  font-size: 12px;
  padding: 0 0.2rem;
  margin-left: auto;
}

.scoped-toggle {
  border: none;
  background: none;
  color: var(--te-link, #2563eb);
  cursor: pointer;
  font-size: 12px;
  padding: 0;
}

.scoped-result {
  display: flex;
  align-items: baseline;
  gap: 0.45rem;
  margin-top: 2px;
}

.gates-heading {
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--te-text-subtle);
}

.gates-list {
  list-style: none;
  margin: 2px 0 0;
  padding: 0;
}

.gate-row {
  padding: 2px 0;
  border-top: 1px solid var(--te-divider-soft);
}

.gate-row:first-child {
  border-top: none;
}

.gate-result {
  display: inline-block;
  min-width: 4.5rem;
  font-size: 11px;
  font-weight: 600;
  margin-left: 0.4rem;
}

.gate-result--pass {
  color: #065f46;
}

.gate-result--fail {
  color: #991b1b;
}

.gate-result--unknown {
  color: var(--te-text-muted);
}

.gate-build-num,
.gate-counts {
  color: var(--te-text-muted);
  font-size: 11px;
  margin-left: 0.35rem;
}

.gate-sub {
  margin-left: 7.5rem;
  font-size: 11px;
  color: var(--te-text-muted);
}

.gate-comp-name {
  color: var(--te-text);
  font-weight: 500;
}

.gate-comp-name--failed {
  color: #991b1b;
  font-weight: 600;
}

.gate-row--pass {
  background: rgba(16, 185, 129, 0.08);
  border-radius: 4px;
}

.gate-row--fail {
  background: rgba(239, 68, 68, 0.06);
  border-radius: 4px;
}

.gate-unmapped {
  color: var(--te-text-subtle);
  font-style: italic;
  text-transform: none;
  letter-spacing: normal;
}

.status-badge {
  display: inline-block;
  padding: 0 0.45rem;
  border-radius: 9999px;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.5;
  border: 1px solid transparent;
  cursor: default;
}

.status-badge--pass {
  background: #d1fae5;
  color: #065f46;
  border-color: #a7f3d0;
}

.status-badge--fail {
  background: #fee2e2;
  color: #991b1b;
  border-color: #fecaca;
}

.status-badge--unknown {
  background: #fef9c3;
  color: #854d0e;
  border-color: #fde68a;
}

.run-line-jenkins {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  flex-wrap: wrap;
}

.status-badge--inline {
  margin-left: 0.15rem;
}

html.dark .test-execution-theme .status-badge--pass {
  background: rgba(16, 185, 129, 0.15);
  color: #6ee7b7;
  border-color: rgba(16, 185, 129, 0.4);
}

html.dark .test-execution-theme .status-badge--fail {
  background: rgba(239, 68, 68, 0.15);
  color: #fca5a5;
  border-color: rgba(239, 68, 68, 0.4);
}

html.dark .test-execution-theme .status-badge--unknown {
  background: rgba(234, 179, 8, 0.15);
  color: #fde68a;
  border-color: rgba(234, 179, 8, 0.4);
}

html.dark .test-execution-theme .gate-comp-name {
  color: #c8d4de;
}

html.dark .test-execution-theme .gate-comp-name--failed {
  color: #fca5a5;
}

html.dark .test-execution-theme .gate-row--pass {
  background: rgba(16, 185, 129, 0.10);
}

html.dark .test-execution-theme .gate-row--fail {
  background: rgba(239, 68, 68, 0.10);
}
</style>
