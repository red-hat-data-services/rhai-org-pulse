import externalSuiteValues from '../../lib/external-suites.json'

export const externalSuites = Object.keys(externalSuiteValues)

/** Expand suite aliases for the Runs API, using the default external suites when needed. */
export function runSuiteScope(suites, externalOnly) {
  if (!externalOnly) return suites
  const external = Object.values(externalSuiteValues)
  const selected = external.filter(aliases => aliases.some(suite => suites.includes(suite)))
  return (selected.length ? selected : external).flat()
}
