/**
 * Quality gates and promotion verdict of a nightly build (RHAI-59062), for the build-per-column nightly table.
 *
 * BVT is read from the nightly_health run itself. The later gates come from `run.quality_gates[]` and the verdict
 * from `run.payload`; both are computed by the Test Reports Dashboard (src/nightly_gates.py) and only displayed here.
 * Runs published before that, or without gate data, have neither: their gates are "Not reported".
 *
 * Cell shape (one per gate per component):
 * {
 *   gate: string,             // RUN_GATES[].id
 *   state: 'tested' | 'failed' | 'blocked' | 'deployment_blocked' | 'aborted' | 'running' | 'not_reported' | 'no_tests',
 *   passed, failed, skipped,  // test counts, for 'tested' and 'failed'
 *   headline?,                // display override (the BVT row shows "Ready", "Not Ready", "Unknown" or "Not run")
 *   reason: string,           // why there is no result, or why it failed
 *   knownIssues: string[],    // Jira keys already open for the failing component when the nightly started
 *   attempts: number,         // builds of this gate for the nightly
 *   builds: { number, url, result, counts }[] // Jenkins builds, oldest first; `counts`: the shown result is this
 *                             // build's. Check the URL before linking
 * }
 */

import { findMatrixCell, gateIndicatesFailure } from './useNightlyHealthMatrix'

/** Gates of a nightly build, in pipeline order. `afterBvt`: only starts when BVT passes. */
export const RUN_GATES = Object.freeze([
  { id: 'bvt', label: 'BVT', short: 'BVT' },
  { id: 'smoke', label: 'Smoke', short: 'Sm', afterBvt: true },
  { id: 'sanity', label: 'Sanity', short: 'Sa', afterBvt: true },
  { id: 'tier1', label: 'Tier1', short: 'T1', afterBvt: true },
  { id: 'tier2', label: 'Tier2', short: 'T2', afterBvt: true },
  { id: 'tier3', label: 'Tier3', short: 'T3', afterBvt: true },
  { id: 'fresh-install', label: 'Fresh install', short: 'FI' },
  { id: 'upgrade', label: 'Upgrade', short: 'Up' }
])

function gateLabel(gateId) {
  return RUN_GATES.find((gate) => gate.id === gateId)?.label || gateId
}

/** BVT failed for this run: deployment failed or the health gates failed (same rule as the matrix). */
export function runBvtFailed(run) {
  if (!run || typeof run !== 'object') return false
  if (String(run.deployment?.state || '').toLowerCase() === 'failed') return true
  const gates = Array.isArray(run.gates) ? run.gates : []
  if (gates.some((g) => (g?.id === 'cluster-health' || g?.id === 'operator-health') && gateIndicatesFailure(g))) {
    return true
  }
  const components = Array.isArray(run.components) ? run.components : []
  return components.length > 0 && components.every((c) => String(c?.state || '').toLowerCase() === 'blocked')
}

const STAGE_LABELS = { 'cluster-health': 'Cluster Health', 'operator-health': 'RHOAI Deployment' }

/** Row id of the first pipeline stage that failed BVT, or ''. That row's own cell explains why it failed. */
export function failedBvtStage(run) {
  const gates = Array.isArray(run?.gates) ? run.gates : []
  if (gates.some((g) => g?.id === 'cluster-health' && gateIndicatesFailure(g))) return 'cluster-health'
  const deploymentFailed = String(run?.deployment?.state || '').toLowerCase() === 'failed'
  if (deploymentFailed || gates.some((g) => g?.id === 'operator-health' && gateIndicatesFailure(g))) return 'operator-health'
  return ''
}

function newCell(gate, fields) {
  return { gate, state: 'tested', passed: 0, failed: 0, skipped: 0, reason: '', knownIssues: [], attempts: 1, builds: [], ...fields }
}

function countsOf(source) {
  return { passed: source?.passed ?? 0, failed: source?.failed ?? 0, skipped: source?.skipped ?? 0 }
}

const lower = (value) => String(value || '').toLowerCase()

/**
 * The entry of `list` for a matrix row. Rows are labelled by Jira component, which is the entry's name.
 * `alias` is the row's component in the same run: it may carry an id or name the row no longer has.
 * A name shared by several entries matches none of them, like in the matrix.
 */
function findComponent(list, component, alias = null) {
  const entries = (Array.isArray(list) ? list : []).filter(Boolean)
  const ids = [component?.id, alias?.id].filter(Boolean)
  const names = [component?.label, alias?.jira_component, alias?.name].map(lower).filter(Boolean)
  const byId = entries.find((c) => ids.includes(c.id))
  if (byId) return byId
  for (const name of names) {
    const matches = entries.filter((c) => [c.jira_component, c.name].some((other) => lower(other) === name))
    if (matches.length > 0) return matches.length === 1 ? matches[0] : undefined
  }
  return undefined
}

/** The run's own component for a matrix row, matched like the matrix does (`days` resolves renamed components). */
function runComponent(run, component, days, metaById) {
  return findMatrixCell(run, component?.id, days, metaById) || findComponent(run?.components, component)
}

/**
 * BVT result of one component in one run.
 *
 * @param {object} run nightly_health run
 * @param {{ id: string, label: string }} component matrix row id and label
 * @param {object[]|null} [days] the matrix days, to match a component whose id or name changed between runs
 * @returns {object} gate cell
 */
export function bvtCellForRun(run, component, days = null) {
  return bvtCell(run, runComponent(run, component, days))
}

function bvtCell(run, comp) {
  const build = { number: run?.build_number ?? null, url: run?.jenkins_url ?? null, result: null, counts: true }
  return { ...bvtResult(run, comp), builds: [build] }
}

function bvtResult(run, comp) {
  if (!comp) return newCell('bvt', { state: 'no_tests', reason: 'Not reported by this BVT run.' })
  const state = lower(comp.state)
  const counts = countsOf(comp.tests)
  if (state === 'not_applicable') {
    return newCell('bvt', { state: 'no_tests', reason: 'Not installed: set to Removed in the DSC.' })
  }
  if (state === 'blocked' || runBvtFailed(run)) {
    const reason = run?.deployment?.reason || 'The BVT cluster or RHOAI deployment check failed.'
    return newCell('bvt', { state: 'deployment_blocked', reason })
  }
  if (state === 'failed') {
    return newCell('bvt', { ...counts, state: 'failed', headline: 'Not Ready', reason: 'The DSC reported the component Not Ready.' })
  }
  if (counts.failed > 0) {
    const reason = state === 'ready' ? 'The component is Ready, but a BVT test failed.' : 'A BVT test failed.'
    return newCell('bvt', { ...counts, state: 'failed', reason })
  }
  if (state === 'not_run') {
    return newCell('bvt', { state: 'not_reported', headline: 'Not run', reason: 'BVT did not check this component.' })
  }
  if (state !== 'ready') {
    return newCell('bvt', { state: 'not_reported', headline: 'Unknown', reason: 'BVT did not report whether the component is Ready.' })
  }
  return newCell('bvt', { ...counts, headline: 'Ready', reason: 'The DSC reported the component Ready.' })
}

/** Result of one component in one gate after BVT, from `run.quality_gates[]`. */
function laterGateCell(run, component, gate, alias) {
  const entry = Array.isArray(run?.quality_gates) ? run.quality_gates.find((g) => g?.gate === gate.id) : null
  if (!entry) {
    if (gate.afterBvt && runBvtFailed(run)) {
      return newCell(gate.id, { state: 'blocked', reason: 'BVT failed, so this gate did not start.', attempts: 0 })
    }
    return newCell(gate.id, { state: 'not_reported', reason: 'No result of this gate for this build.', attempts: 0 })
  }
  const attempts = Array.isArray(entry.attempts) && entry.attempts.length > 0 ? entry.attempts : [entry]
  const build = {
    attempts: attempts.length,
    builds: attempts.map((a) => ({
      number: a?.build_number ?? null,
      url: a?.build_url ?? null,
      result: a?.result ?? null,
      counts: a?.build_number === entry.build_number
    }))
  }
  if (entry.running) return newCell(gate.id, { state: 'running', reason: 'Build in progress.', ...build })
  const comp = findComponent(entry.components, component, alias)
  const reason = entry.reason || ''
  if (reason && !(comp?.failed > 0)) {
    // The whole gate has no usable result, so a few tests that passed before it stopped say nothing.
    const state = entry.result === 'ABORTED' ? 'aborted' : /health check/i.test(reason) ? 'deployment_blocked' : 'failed'
    return newCell(gate.id, { state, reason, ...build })
  }
  if (!comp) {
    return newCell(gate.id, { state: 'no_tests', reason: `${gate.label} has no tests for this component.`, ...build })
  }
  const knownIssues = Array.isArray(comp.known_issues) ? comp.known_issues : []
  return newCell(gate.id, { ...countsOf(comp), knownIssues, reason, ...build })
}

/**
 * Gate results of one component in one nightly build, one cell per RUN_GATES entry.
 *
 * @param {object} run nightly_health run
 * @param {{ id: string, label: string }} component matrix row id and label
 * @param {object[]|null} [days] the matrix days, to match a component whose id or name changed between runs
 * @param {Map|null} [metaById] collectComponentMetaById(days), so a whole table does not collect it per cell
 * @returns {object[]}
 */
export function qualityGatesForRun(run, component, days = null, metaById = null) {
  const comp = runComponent(run, component, days, metaById)
  return RUN_GATES.map((gate) => (gate.id === 'bvt' ? bvtCell(run, comp) : laterGateCell(run, component, gate, comp)))
}

/**
 * FBC image of each nightly build (`promotion_gate.operator_image_ref`), and which builds re-ran the same image.
 *
 * @param {object[]} runs nightly builds (any order)
 * @returns {Map<string, { image: string, short: string, attempt: number, rerunOf: object|null }>}
 *   keyed by run_id; runs without an image are left out. attempt is 1-based among the builds of that image so far,
 *   rerunOf is the previous build of the same image (null for its first build).
 */
export function fbcImagesForRuns(runs) {
  const sorted = (Array.isArray(runs) ? runs : [])
    .filter((run) => run && typeof run === 'object' && run.run_id)
    .sort((a, b) => String(a.started_at || '').localeCompare(String(b.started_at || '')))
  const byRun = new Map()
  const lastByImage = new Map()
  for (const run of sorted) {
    const ref = run.promotion_gate?.operator_image_ref
    const image = typeof ref === 'string' ? ref.trim() : ''
    if (!image) continue
    const rerunOf = lastByImage.get(image) || null
    const attempt = rerunOf ? byRun.get(rerunOf.run_id).attempt + 1 : 1
    const digest = image.includes('@sha256:') ? image.split('@sha256:')[1] : image.split(':').pop()
    byRun.set(run.run_id, { image, short: `…${digest.slice(-6)}`, attempt, rerunOf })
    lastByImage.set(image, run)
  }
  return byRun
}

const TONE_BY_STATE = { failed: 'red', blocked: 'red', deployment_blocked: 'red', aborted: 'red', no_tests: 'grey' }

/** Slot color of one gate cell. A gate fails when any of its tests fails, known or not. */
export function gateCellTone(cell) {
  if (cell?.state === 'tested') return cell.failed > 0 ? 'red' : 'green'
  return TONE_BY_STATE[cell?.state] || 'pending'
}

/** Headline of a gate cell: Passed or Failed, or why there is no result. */
export function gateCellHeadline(cell) {
  if (cell.headline) return cell.headline
  switch (cell.state) {
    case 'tested':
      if (cell.failed > 0) return 'Failed'
      return cell.passed > 0 ? 'Passed' : 'Skipped'
    case 'failed':
      return 'Failed'
    case 'blocked':
      return 'Blocked'
    case 'deployment_blocked':
      return 'Deployment blocked'
    case 'aborted':
      return 'Aborted'
    case 'running':
      return 'Running'
    case 'no_tests':
      return 'No tests'
    default:
      return 'Not reported'
  }
}

/** Whether a gate cell has test counts to show (BVT often reports readiness without any test). */
export function hasTestCounts(cell) {
  return (cell?.state === 'tested' || cell?.state === 'failed') && cell.passed + cell.failed + cell.skipped > 0
}

const MAX_KNOWN_ISSUES = 2

/** The newest known issues of a cell, and how many more there are. */
export function knownIssuesShown(cell) {
  const keys = cell?.knownIssues || []
  return { keys: keys.slice(0, MAX_KNOWN_ISSUES), more: Math.max(0, keys.length - MAX_KNOWN_ISSUES) }
}

/** One-line hover text of a slot, e.g. "Smoke: Failed (60 passed · 2 failed · 0 skipped) · ran ×2". */
export function gateCellText(gate, cell) {
  let text = `${gate.label}: ${gateCellHeadline(cell)}`
  if (hasTestCounts(cell)) text += ` (${cell.passed} passed · ${cell.failed} failed · ${cell.skipped} skipped)`
  if (cell.reason && cell.state !== 'tested') text += ` — ${cell.reason}`
  if (cell.knownIssues.length > 0) text += ' · known failure, has an open Jira'
  if (cell.attempts > 1) text += ` · ran ×${cell.attempts}`
  return text
}

/**
 * Slots of a component's cell for one nightly build: one per RUN_GATES entry.
 *
 * @param {object} run nightly_health run
 * @param {{ id: string, label: string }} component
 * @param {object[]|null} [days] see qualityGatesForRun
 * @param {Map|null} [metaById] see qualityGatesForRun
 */
export function componentRunSlots(run, component, days = null, metaById = null) {
  const cells = qualityGatesForRun(run, component, days, metaById)
  return RUN_GATES.map((gate, index) => ({
    gate: gate.id,
    short: gate.short,
    tone: gateCellTone(cells[index]),
    text: gateCellText(gate, cells[index])
  }))
}

const VERDICTS = {
  candidate: Object.freeze({ verdict: 'candidate', symbol: '✓', label: 'Candidate' }),
  in_progress: Object.freeze({ verdict: 'in_progress', symbol: '⟳', label: 'In progress' }),
  rejected: Object.freeze({ verdict: 'rejected', symbol: '✕', label: 'Rejected' })
}

/** The verdicts in legend order. Same symbols as the Promotion Gates page. */
export const PAYLOAD_VERDICTS = Object.freeze(Object.values(VERDICTS))

/** Components named in a hover line before the rest collapse into a count. */
const MAX_VERDICT_COMPONENTS = 5

function nameList(names) {
  const rest = names.length - MAX_VERDICT_COMPONENTS
  return names.slice(0, MAX_VERDICT_COMPONENTS).join(', ') + (rest > 0 ? ` and ${rest} more` : '')
}

function labelList(gateIds) {
  return gateIds.map(gateLabel).join(' and ')
}

function blockingText(run, entry, requiredGates) {
  const label = gateLabel(entry.gate)
  if (entry.components?.length > 0) return `${label} failed for ${nameList(entry.components)}`
  if (entry.gate !== 'bvt') return `${label}: ${entry.reason || 'no result'}`
  // The failed stage's own cell says why; here only where it stopped.
  const stage = STAGE_LABELS[failedBvtStage(run)]
  const skipped = requiredGates.filter((id) => RUN_GATES.find((gate) => gate.id === id)?.afterBvt)
  return `BVT failed${stage ? ` at ${stage}` : ''}${skipped.length > 0 ? `, so ${labelList(skipped)} did not run` : ''}`
}

/** One line per gate: which components failed with a Jira that was already open. */
function knownFailureTexts(knownFailures) {
  const byGate = new Map()
  for (const { gate, component } of knownFailures) byGate.set(gate, [...(byGate.get(gate) || []), component])
  return [...byGate].map(([gate, names]) => `Known failures in ${gateLabel(gate)} (open Jira): ${nameList(names)}`)
}

/**
 * Promotion verdict of a nightly build, with the lines that explain it. TRD decides; this only words it.
 *
 * @param {object} run nightly_health run
 * @returns {{ verdict: string, symbol: string, label: string, reasons: string[] }|null} null when the run has none
 */
export function payloadVerdict(run) {
  const payload = run?.payload
  const verdict = VERDICTS[payload?.verdict]
  if (!verdict) return null
  const required = Array.isArray(payload.required_gates) ? payload.required_gates : []
  const known = Array.isArray(payload.known_failures) ? payload.known_failures : []
  let reasons
  if (verdict.verdict === 'rejected') {
    reasons = (payload.blocking || []).map((entry) => blockingText(run, entry, required))
  } else if (verdict.verdict === 'in_progress') {
    reasons = [`Waiting for ${labelList(payload.waiting || [])}`]
  } else {
    reasons = [known.length > 0
      ? `No new failure in the ${labelList(required)} gates`
      : `Every component passed at least the ${labelList(required)} gates`]
  }
  return { ...verdict, reasons: [...reasons, ...knownFailureTexts(known)] }
}

/**
 * Gate components that have no row in the matrix, whose rows come from BVT and the heatmap. Without a row, a build
 * could be rejected for a component the table does not show. Suites TRD could not map to a component (`unmapped`)
 * only get a row when they fail.
 *
 * @param {object[]} runs nightly builds
 * @param {string[]} rowLabels labels of the rows the matrix already has
 * @returns {string[]} component names, sorted
 */
export function gateOnlyComponents(runs, rowLabels) {
  const shown = new Set(rowLabels.map((label) => String(label).toLowerCase()))
  const names = new Set()
  for (const run of runs) {
    const bvtIds = new Set((run?.components || []).map((c) => c?.id))
    for (const entry of Array.isArray(run?.quality_gates) ? run.quality_gates : []) {
      for (const comp of entry?.components || []) {
        if (shown.has(comp.name.toLowerCase()) || bvtIds.has(comp.id) || (comp.unmapped && !(comp.failed > 0))) continue
        names.add(comp.name)
      }
    }
  }
  return [...names].sort((a, b) => a.localeCompare(b))
}

/** Required gates of the shown builds as text ("BVT and Smoke"), or '' when no build has a verdict. */
export function requiredGatesLabel(runs) {
  const payload = runs.find((run) => run?.payload?.required_gates?.length > 0)?.payload
  return payload ? labelList(payload.required_gates) : ''
}
