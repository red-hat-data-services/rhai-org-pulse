import { normalizeVersion } from '../../lib/versions.js'

// The module navigation object lasts across tabs in the current dashboard session.
const selections = new WeakMap()

export function useSharedWorkflowFilters(nav) {
  if (!nav) return {}
  if (!selections.has(nav)) selections.set(nav, {})
  return selections.get(nav)
}

export function singleFilterValue(values) {
  if (values?.length === 1) return values[0]
  return values?.length === 0 ? '' : undefined
}

export function suiteFilterKey(value) {
  return value === 'release-gate' ? 'release_gate' : value
}

export function suiteOption(value, options) {
  if (options.some(option => option.value === value)) return value
  return options.find(option => suiteFilterKey(option.value) === suiteFilterKey(value))?.value ?? ''
}

export function versionOption(value, options) {
  if (!value || options.some(option => option.value === value)) return value
  return options.find(option => normalizeVersion(option.value) === normalizeVersion(value))?.value ?? value
}

export function jiraDateFilter(dates) {
  return ['7', '30', '90', 'custom'].includes(dates?.datePreset) ? dates : undefined
}
