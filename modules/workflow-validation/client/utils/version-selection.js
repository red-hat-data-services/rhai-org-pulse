import { normalizeVersions, parseVersion, releaseFamily } from '../../lib/versions.js'
import { resolveReleaseVersion, selectedReleaseFamily } from '../composables/useReleaseDefault'

function groupVersions(versions, getFamily = releaseFamily) {
  const groups = new Map()
  for (const version of versions) {
    const family = getFamily(version)
    if (!groups.has(family)) groups.set(family, [])
    groups.get(family).push(version)
  }
  return groups
}

function exactSummary(value) {
  const version = parseVersion(value)
  if (!version || (version.patch !== null && version.patch !== 0n)) return value
  const family = releaseFamily(value)
  if (version.stage) return `${family} ${version.stage.toUpperCase()}${version.stageNumber}`
  return version.patch === 0n ? `${family} GA` : value
}

function phaseKey(value) {
  const version = parseVersion(value.replace(/^v(?=\d)/i, ''))
  if (version?.stage) return `${version.stage}.${version.stageNumber}`
  return version?.patch != null || /ga$/i.test(value) ? 'ga' : ''
}

/** Show concrete checkboxes for family filters while keeping their saved query values. */
export function describeVersionSelection(values, options) {
  const selection = groupVersions(normalizeVersions(values), selectedReleaseFamily)
  const exact = new Set(selection.get(''))
  selection.delete('')
  const recorded = normalizeVersions(options)
  const available = groupVersions(recorded)
  const checked = recorded
    .filter(value => exact.has(value) || selection.has(releaseFamily(value)))
  const unavailable = [...exact].filter(value => !checked.includes(value))
  const displayed = normalizeVersions([...checked, ...exact])
  const groups = []

  for (const [family, versions] of groupVersions(displayed)) {
    const scoped = selection.get(family) || []
    const choices = available.get(family) || []
    const coversFamily = family && choices.length > 1 && choices.every(value => versions.includes(value))
      && new Set(choices.map(phaseKey).filter(Boolean)).size > 1
    if (coversFamily) {
      const label = `${family} (all phases)`
      groups.push({ label, summary: label, values: [...scoped, ...choices] })
    }
    const individual = coversFamily ? versions.filter(value => !choices.includes(value)) : versions
    const labels = individual.map(exactSummary)
    for (const [index, value] of individual.entries()) {
      const label = labels[index]
      const summary = labels.indexOf(label) === labels.lastIndexOf(label) ? label : value
      groups.push({ label: value, summary, values: [...scoped, value] })
    }
  }

  for (const [family, scoped] of selection) {
    if (available.has(family)) continue
    unavailable.push(...scoped)
    if (!displayed.some(value => releaseFamily(value) === family)) {
      groups.push({ label: family, summary: family, values: scoped })
    }
  }

  return { checked, unavailable, groups }
}

export function parseSavedVersions(value) {
  const versions = JSON.parse(value)
  if (!Array.isArray(versions) || versions.length > 50 || versions.some(item => typeof item !== 'string' || !item || item.length > 256)) {
    throw new Error('The saved version selection is invalid.')
  }
  return versions
}

/** Expand scheduled and family selections to exactly the versions offered in the picker. */
export function recordedVersionSelection(values, options) {
  const { checked, unavailable } = describeVersionSelection(values, options)
  const recorded = [...checked, ...unavailable]
  return normalizeVersions((recorded.length > 50 ? values : recorded).map(resolveReleaseVersion).filter(Boolean))
}
