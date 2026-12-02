'use strict'

const { parseVersionComponents } = require('../version-utils')

const LIFECYCLE_STORAGE_KEY = 'releases/build-health/lifecycle.json'
const MAX_SOURCE_AGE_MS = 7 * 24 * 60 * 60 * 1000

// The dashboard's group is a bare version; only accept a clearly identifiable
// RHOAI release and keep prerelease phases separate from the GA stream.
function groupIdentity(version) {
  if (typeof version !== 'string') return null
  const match = /^(\d+\.\d+(?:\.\d+)?)(?:[-.]?(ea(?:[-.]?\d+)?|ga))?$/i.exec(version.trim())
  if (!match) return null
  const phase = match[2] && !/^ga$/i.test(match[2])
    ? match[2].replace(/[.-]/g, '').toUpperCase() : null
  return { version: match[1], phase }
}

function releaseIdentity(name) {
  if (typeof name !== 'string') return null
  const parsed = parseVersionComponents(name)
  if (!parsed || parsed.product !== 'rhoai' || !/^\d+\.\d+(?:\.\d+)?$/.test(parsed.version)) return null
  return { version: parsed.version, phase: parsed.phase }
}

// An umbrella lifecycle only describes RHOAI when it contains an explicit,
// non-draft RHOAI GA release milestone for the very same version.
function umbrellaCandidates(release) {
  const parent = /^rhai-(\d+\.\d+(?:\.\d+)?)(?:\.z)?$/i.exec(release.name.trim())
  if (!parent) return []
  const unknown = version => ({ parsed: { version, phase: null }, release, uncertain: true })
  if (!Array.isArray(release.milestones) || release.milestones.some(m => !m || typeof m.name !== 'string' || !m.name.trim())) {
    return [unknown(parent[1])]
  }
  const candidates = []
  for (const milestone of release.milestones) {
    const name = milestone.name.trim()
    // EA, freeze and other milestones don't represent a RHOAI GA release.
    if (!/\brhoai\b/i.test(name) || !/\bga\b/i.test(name) || /\bea\d*\b/i.test(name)) continue
    const parsed = releaseIdentity(name)
    if (!/\brelease\b/i.test(name)) {
      // A bare GA identity could be a release, but lacks the required label.
      if (parsed && parsed.phase === null) candidates.push(unknown(parsed.version))
      continue
    }
    if (parsed && parsed.phase === null) {
      candidates.push({ parsed, release, uncertain: parsed.version !== parent[1] || milestone.draft !== false })
    } else {
      // A recognizably related but malformed milestone must not allow a patch
      // to inherit the parent's unsupported state by accident.
      const version = /\b\d+\.\d+(?:\.\d+)?\b/.exec(name)
      candidates.push(unknown(version ? version[0] : parent[1]))
    }
  }
  return candidates
}

function completeSources(data, now) {
  if (!data || data.schemaVersion !== 1 || !Array.isArray(data.sources) || !data.sources.length) return false
  return data.sources.every(source => {
    if (!source || source.status !== 'ok' || typeof source.shortname !== 'string' || !source.shortname.trim() ||
        typeof source.fetchedAt !== 'string' || !Array.isArray(source.releases)) return false
    const fetchedAt = Date.parse(source.fetchedAt)
    if (!Number.isFinite(fetchedAt) || fetchedAt > now || now - fetchedAt > MAX_SOURCE_AGE_MS) return false
    // A nameless record could be a conflicting release, so it cannot be ignored.
    return source.releases.every(release => release && typeof release.name === 'string' && release.name.trim())
  })
}

/** True only when complete, fresh Product Pages data confirms unsupported. */
function isUnsupported(version, products, hasUnknownProduct, data, now = Date.now()) {
  const identity = groupIdentity(version)
  if (!identity || hasUnknownProduct || !Array.isArray(products) || products.length !== 1 ||
      typeof products[0] !== 'string' || products[0].trim().toLowerCase() !== 'rhoai' ||
      !completeSources(data, now)) return false

  const candidates = []
  for (const source of data.sources) {
    for (const release of source.releases) {
      const parsed = releaseIdentity(release.name)
      if (parsed && parsed.phase === identity.phase) candidates.push({ parsed, release })
      if (identity.phase === null) candidates.push(...umbrellaCandidates(release))
    }
  }
  let matches = candidates.filter(candidate => candidate.parsed.version === identity.version)
  const components = identity.version.split('.')
  if (!matches.length && components.length === 3) {
    const parentVersion = components.slice(0, 2).join('.')
    matches = candidates.filter(candidate => candidate.parsed.version === parentVersion)
  }
  return matches.length > 0 && matches.every(({ release, uncertain }) => !uncertain && release.phase === 1000 && release.canceled !== true)
}

module.exports = { isUnsupported, LIFECYCLE_STORAGE_KEY }
