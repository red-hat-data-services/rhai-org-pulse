<template>
  <Teleport to="body">
    <div v-if="open && run" class="gmt-backdrop" @click.self="emit('close')">
      <div
        ref="dialogRef"
        class="test-execution-theme nightly-day-popup gmt-dialog"
        role="dialog"
        aria-modal="true"
        :aria-labelledby="titleId"
        tabindex="-1"
        @keydown.tab="keepFocusInside"
      >
        <header class="gmt-header">
          <div>
            <h3 :id="titleId" class="gmt-title">{{ componentLabel }} · BVT {{ runLabel(run) }}</h3>
            <p class="gmt-subtitle">
              {{ runStarted(run) }}{{ versionLabel ? ` · RHOAI ${versionLabel}` : '' }}
              <span class="gmt-bvt" :class="cellClass(bvtCell)">BVT: {{ gateCellHeadline(bvtCell) }}</span>
            </p>
            <p v-if="image" class="gmt-subtitle gmt-image-line">
              FBC image <code class="gmt-image">{{ image.image }}</code><template v-if="image.rerunOf"> · rerun of BVT {{ runLabel(image.rerunOf) }}</template>
            </p>
          </div>
          <button type="button" class="gmt-close" @click="emit('close')">Close</button>
        </header>

        <div class="gmt-body">
          <p class="gmt-hint">The quality gates of this nightly build for {{ componentLabel }}.</p>
          <div class="gmt-scroll">
            <table class="gmt-table gmt-gates">
              <thead>
                <tr>
                  <th scope="col" class="gmt-left">Quality gate</th>
                  <th scope="col">Result</th>
                  <th scope="col">Passed · Failed · Skipped</th>
                  <th scope="col">Jenkins builds</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in rows" :key="row.gate.id">
                  <th scope="row" class="gmt-left gmt-gate">{{ row.gate.label }}</th>
                  <td>
                    <span class="gmt-cell" :class="cellClass(row.cell)">
                      <b>{{ gateCellHeadline(row.cell) }}<i
                        v-if="row.cell.attempts > 1"
                        class="gmt-attempts"
                        :title="`Ran ${row.cell.attempts} times for this build; the last run that finished counts`"
                      >×{{ row.cell.attempts }}</i></b>
                    </span>
                    <div v-if="row.cell.reason && row.cell.state !== 'tested'" class="gmt-reason">{{ row.cell.reason }}</div>
                    <div v-if="row.cell.knownIssues.length > 0" class="gmt-reason">
                      Known failure:
                      <template v-for="(key, index) in knownIssuesShown(row.cell).keys" :key="key">
                        <template v-if="index > 0">, </template><a
                          :href="`${JIRA_BROWSE_URL}${key}`"
                          target="_blank"
                          rel="noopener noreferrer"
                          class="run-inline-link"
                        >{{ key }}</a>
                      </template>
                      <template v-if="knownIssuesShown(row.cell).more > 0"> and {{ knownIssuesShown(row.cell).more }} more open</template>
                    </div>
                  </td>
                  <td class="gmt-counts">
                    <template v-if="hasTestCounts(row.cell)">
                      <span class="cp">{{ row.cell.passed }}</span> · <span class="cf">{{ row.cell.failed }}</span> · <span class="cs">{{ row.cell.skipped }}</span>
                    </template>
                    <template v-else>—</template>
                  </td>
                  <td class="gmt-build">
                    <div v-for="build in linkedBuilds(row.cell)" :key="build.url">
                      <a
                        :href="build.url"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="run-inline-link"
                        :aria-label="`${row.gate.label} build ${buildLabel(build)} in Jenkins`"
                      >{{ buildLabel(build) }}</a>
                      <span v-if="row.cell.builds.length > 1" class="gmt-build-note">{{ ` ${buildNote(build)}` }}</span>
                    </div>
                    <template v-if="linkedBuilds(row.cell).length === 0">—</template>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <ul class="gmt-legend">
            <li><span class="gmt-swatch gmt-tone-green" />Passed: no failed tests</li>
            <li><span class="gmt-swatch gmt-blocked" />Failed (any failed test), Blocked (BVT failed) or Deployment blocked</li>
            <li><span class="gmt-swatch gmt-none" />No tests for this component</li>
            <li><b>×2</b> the gate ran twice for this build; the last run that finished counts</li>
            <li><b>Known failure</b> the component already had an open Jira for this gate when the nightly started</li>
          </ul>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup>
import { computed, nextTick, ref, useId, watch } from 'vue'
import { onKeyStroke } from '@vueuse/core'
import {
  RUN_GATES,
  gateCellHeadline,
  gateCellTone,
  hasTestCounts,
  knownIssuesShown,
  qualityGatesForRun
} from '../composables/nightlyQualityGates'
import { nightlyRunVersionRelease, runJenkinsBuildNumberDisplay, safeHttpUrl } from '../composables/useNightlyHealthMatrix'

const JIRA_BROWSE_URL = 'https://redhat.atlassian.net/browse/'

const props = defineProps({
  open: { type: Boolean, default: false },
  /** Matrix row id and label of the clicked component. */
  componentId: { type: String, default: '' },
  componentLabel: { type: String, default: '' },
  /** The nightly build (nightly_health run) of the clicked column. */
  run: { type: Object, default: null },
  /** FBC image of the build: { image, short, attempt, rerunOf } (see fbcImagesForRuns). */
  image: { type: Object, default: null },
  /** The matrix days, so the dialog matches a renamed component like the clicked cell does. */
  days: { type: Array, default: null }
})

const emit = defineEmits(['close'])

const titleId = useId()
const dialogRef = ref(null)

const rows = computed(() => {
  if (!props.run) return []
  const cells = qualityGatesForRun(props.run, { id: props.componentId, label: props.componentLabel }, props.days)
  return RUN_GATES.map((gate, index) => ({ gate, cell: cells[index] }))
})

/** The header repeats the BVT row of this component, so the two can't disagree. */
const bvtCell = computed(() => rows.value.find((row) => row.gate.id === 'bvt').cell)

const versionLabel = computed(() => {
  const vr = nightlyRunVersionRelease(props.run)
  if (!vr) return ''
  return vr.release && vr.release !== 'GA' ? `${vr.version} ${vr.release}` : vr.version
})

let restoreFocusTo = null

watch(
  () => [props.open, props.componentId, props.run?.run_id],
  ([open], [wasOpen]) => {
    if (open) {
      if (!wasOpen) restoreFocusTo = document.activeElement
      nextTick(() => dialogRef.value?.focus?.())
    } else if (wasOpen) {
      const target = restoreFocusTo
      restoreFocusTo = null
      nextTick(() => target?.focus?.())
    }
  }
)

/** Tab and Shift+Tab wrap around inside the dialog instead of reaching the page behind it. */
function keepFocusInside(event) {
  const focusable = [...dialogRef.value.querySelectorAll('button, a[href]')]
  const first = focusable[0]
  const last = focusable[focusable.length - 1]
  const active = document.activeElement
  if (event.shiftKey && (active === first || active === dialogRef.value)) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && active === last) {
    event.preventDefault()
    first.focus()
  }
}

onKeyStroke('Escape', () => {
  if (props.open) emit('close')
})

function runStarted(run) {
  const t = Date.parse(run?.started_at || '')
  if (Number.isNaN(t)) return ''
  const d = new Date(t)
  const day = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
  return `${day}, ${d.toISOString().slice(11, 16)} UTC`
}

function runLabel(run) {
  const num = runJenkinsBuildNumberDisplay(run)
  return num ? `#${String(num).replace(/^#/, '')}` : ''
}

function linkedBuilds(cell) {
  return cell.builds.filter((build) => safeHttpUrl(build.url))
}

function buildLabel(build) {
  return build.number == null ? 'Open' : `#${build.number}`
}

/** For a gate that ran more than once: which build the row shows, and how the others ended. */
function buildNote(build) {
  if (build.counts) return 'shown'
  return build.result ? String(build.result).toLowerCase() : 'running'
}

function cellClass(cell) {
  switch (cell.state) {
    case 'tested':
      return `gmt-tone-${gateCellTone(cell)}`
    case 'failed':
      return 'gmt-tone-red'
    case 'blocked':
      return 'gmt-blocked'
    case 'deployment_blocked':
    case 'aborted':
      return 'gmt-deploy'
    case 'running':
      return 'gmt-running'
    case 'no_tests':
      return 'gmt-none'
    default:
      return 'gmt-notrun'
  }
}
</script>

<style scoped>
.gmt-backdrop {
  position: fixed;
  inset: 0;
  z-index: 2050;
  background: rgba(15, 23, 42, 0.45);
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding: 6vh 12px;
  overflow-y: auto;
}

.gmt-dialog {
  width: min(980px, 100%);
  border-radius: 10px;
  padding: 18px 20px 16px;
  box-sizing: border-box;
  outline: none;
}

.gmt-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
}

.gmt-title {
  margin: 0;
  font-size: 17px;
  font-weight: 700;
}

.gmt-subtitle {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--te-text-muted, #6b7280);
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.gmt-close {
  background: transparent;
  border: 1px solid var(--te-border, #e5e7eb);
  color: inherit;
  padding: 4px 10px;
  border-radius: 4px;
  font-size: 12px;
  cursor: pointer;
}

.gmt-hint {
  font-size: 12px;
  color: var(--te-text-muted, #6b7280);
  margin: 6px 0 10px;
}

.gmt-scroll {
  overflow-x: auto;
}

.gmt-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}

.gmt-table th,
.gmt-table td {
  padding: 6px 8px;
  border-bottom: 1px solid var(--te-border, #e5e7eb);
  text-align: center;
  vertical-align: middle;
}

.gmt-table thead th {
  font-size: 11px;
  font-weight: 600;
  color: var(--te-text-muted, #6b7280);
}

.gmt-left {
  text-align: left !important;
}

.gmt-gate {
  font-weight: 600;
  white-space: nowrap;
}

.gmt-counts,
.gmt-build {
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}

.cp { color: #16a34a; }
.cf { color: #dc2626; }
.cs { color: #d97706; }

.gmt-build-note {
  font-size: 10px;
  font-weight: 400;
  color: var(--te-text-muted, #6b7280);
}

.gmt-bvt {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 999px;
}

.gmt-cell {
  display: inline-grid;
  gap: 1px;
  min-width: 116px;
  padding: 5px 8px;
  border-radius: 6px;
  border: 1px solid transparent;
  font-size: 11px;
  cursor: default;
  color: inherit;
  background: transparent;
}

.gmt-cell b {
  font-size: 13px;
}

.gmt-attempts {
  font-style: normal;
  font-size: 10px;
  font-weight: 700;
  margin-left: 4px;
  padding: 0 4px;
  border-radius: 3px;
  background: rgba(107, 130, 153, 0.2);
}

.gmt-tone-green { background: rgba(46, 213, 115, 0.15); border-color: rgba(46, 213, 115, 0.3); color: #15803d; }
.gmt-tone-red { background: rgba(255, 71, 87, 0.12); border-color: rgba(255, 71, 87, 0.3); color: #b91c1c; }
.gmt-blocked { background: rgba(255, 71, 87, 0.16); border: 1px solid rgba(220, 38, 38, 0.45); color: #b91c1c; }
.gmt-deploy { background: rgba(255, 71, 87, 0.08); border: 1px dashed rgba(220, 38, 38, 0.6); color: #b91c1c; }
.gmt-running { border: 1px dashed var(--te-border-strong, #d1d5db); color: var(--te-text-muted, #6b7280); }
.gmt-none { background: rgba(107, 130, 153, 0.12); color: var(--te-text-muted, #6b7280); }
.gmt-notrun { color: var(--te-text-subtle, #9ca3af); }

html.dark .gmt-tone-green { color: #2ed573; }
html.dark .gmt-tone-red,
html.dark .gmt-blocked,
html.dark .gmt-deploy { color: #ff6b78; }

.gmt-legend {
  list-style: none;
  display: flex;
  flex-wrap: wrap;
  gap: 6px 16px;
  margin: 14px 0 0;
  padding: 0;
  font-size: 11px;
  color: var(--te-text-muted, #6b7280);
}

.gmt-legend li {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.gmt-swatch {
  display: inline-block;
  width: 14px;
  height: 10px;
  border-radius: 3px;
  border: 1px solid transparent;
}

.gmt-image {
  font-family: var(--te-font-mono, ui-monospace, monospace);
  font-size: 11px;
  word-break: break-all;
}

.gmt-reason {
  margin: 4px auto 0;
  max-width: 260px;
  font-size: 11px;
  line-height: 1.35;
  color: var(--te-text-muted, #6b7280);
}

.run-inline-link {
  color: var(--te-link);
  text-decoration: underline;
  text-underline-offset: 2px;
}

.run-inline-link:hover {
  color: var(--te-link-hover, var(--te-link));
}
</style>
