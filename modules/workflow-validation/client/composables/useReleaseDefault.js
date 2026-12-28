import { apiRequest } from '@shared/client/services/api'
import { versionLabel } from '../../lib/versions.js'

export const SCHEDULED_RELEASE = 'scheduled-release'
let releaseVersion = ''
let releaseRequest

/** Share one lookup across all views in this dashboard load. */
export function loadReleaseDefault() {
  releaseRequest ??= apiRequest('/modules/workflow-validation/release-default')
    .then(data => {
      const release = data?.release
      if (/^\d{1,8}\.\d{1,8}$/.test(release?.family)) releaseVersion = `family:${release.family}`
    })
    .catch(() => { releaseRequest = undefined })
  return releaseRequest
}

export function initialReleaseVersion() {
  return releaseVersion ? SCHEDULED_RELEASE : ''
}

export function releaseVersionFromParams(params = {}) {
  return params.version == null || params.version === SCHEDULED_RELEASE ? initialReleaseVersion() : params.version
}

export function resolveReleaseVersion(value) {
  return value === SCHEDULED_RELEASE ? releaseVersion : value
}

export function selectedReleaseFamily(value) {
  return /^family:(\d{1,8}\.\d{1,8})$/.exec(resolveReleaseVersion(value))?.[1] || ''
}

export function releaseVersionChoices(selected = []) {
  const families = selected.filter(value => value !== SCHEDULED_RELEASE && selectedReleaseFamily(value))
  if (releaseVersion && !families.includes(releaseVersion)) families.unshift(SCHEDULED_RELEASE)
  return [...new Set(families)]
}

export function releaseVersionLabel(value) {
  const family = selectedReleaseFamily(value)
  return family ? `${family} (all phases)` : versionLabel(resolveReleaseVersion(value))
}
