import { normalizeVersions, parseVersion, releaseFamily } from '../../lib/versions.js'
import { selectedReleaseFamily } from '../composables/useReleaseDefault'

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
  return version.stage ? `${family} ${version.stage.toUpperCase()}${version.stageNumber}` : `${family} GA`
}

/** Show concrete checkboxes for family filters while keeping their saved query values. */
export function describeVersionSelection(values, options) {
  const selection = groupVersions(normalizeVersions(values), selectedReleaseFamily)
  const exact = new Set(selection.get(''))
  selection.delete('')
  const available = groupVersions(normalizeVersions(options))
  const checked = normalizeVersions([...options, ...exact])
    .filter(value => exact.has(value) || selection.has(releaseFamily(value)))
  const groups = []

  for (const [family, versions] of groupVersions(checked)) {
    const scoped = selection.get(family) || []
    const choices = available.get(family) || []
    const coversFamily = family && choices.length > 1 && choices.every(value => versions.includes(value))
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
    if (!available.has(family) && !checked.some(value => releaseFamily(value) === family)) {
      groups.push({ label: family, summary: family, values: scoped })
    }
  }

  return { checked, groups }
}
