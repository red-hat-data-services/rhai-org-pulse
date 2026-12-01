'use strict'

const express = require('express')

const STORAGE_KEY = 'releases/build-health/runs.json'
const jsonBody = express.json({ limit: '2mb' })
const VALID_RESULTS = new Set(['SUCCESS', 'UNSTABLE', 'FAILURE', 'ABORTED'])
const VALID_CAUSES = new Set(['timer', 'upstream', 'user', 'rebuild', 'pull_request', 'scm', 'unknown'])
const VALID_STREAMS = new Set(['odh-nightly', 'rhoai-nightly', 'release'])
const TEST_CASE_FILE_PATH_MAX_LENGTH = 512
const TEST_CASE_AREA_MAX_LENGTH = 80
const TEST_CASE_TAGS_MAX_ITEMS = 20
const TEST_CASE_TAG_MAX_LENGTH = 80
const FAILED_CASES_MAX_ITEMS = 50
const PASSED_CASES_MAX_ITEMS = 500

const ODH_NIGHTLY_GROUP = 'stream:odh-nightly'
const UNVERSIONED_GROUP = 'unversioned'
const AGENT_ANALYSIS_SUMMARY_MAX_LENGTH = 128 * 1024
const TEAM_OWNERSHIP_URL = 'https://raw.githubusercontent.com/opendatahub-io/odh-dashboard/main/packages/cypress/cypress/tests/e2e/team-ownership.json'
const TEAM_OWNERSHIP_CACHE_TTL_MS = 5 * 60 * 1000

let teamOwnershipCache = null


function isIsoDate(value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
}

function runKeyFor(jenkins) {
  return `${jenkins.instance}/${jenkins.job}#${jenkins.buildNumber}`
}

function releaseVersion(release) {
  if (typeof release.version === 'string' && release.version.trim()) return release.version.trim()
  const rhoai = typeof release.rhoaiVersionTag === 'string' ? release.rhoaiVersionTag.trim() : ''
  if (rhoai) return rhoai
  const ref = typeof release.imageRef === 'string' ? release.imageRef : ''
  const withoutDigest = ref.split('@')[0]
  const colon = withoutDigest.lastIndexOf(':')
  if (colon < 0) return null
  const tag = withoutDigest.slice(colon + 1)
  const marker = tag.toLowerCase().lastIndexOf('rhoai-')
  if (marker < 0 || (marker > 0 && tag[marker - 1] !== '-')) return null
  const version = tag.slice(marker + 'rhoai-'.length)
  const numericPrefix = /^\d+\.\d+/.exec(version)
  if (!numericPrefix) return null
  let afterSeparator = false
  for (const char of version.slice(numericPrefix[0].length)) {
    if (char === '-' || char === '.') {
      if (afterSeparator) return null
      afterSeparator = true
    } else if (/^[A-Za-z0-9]$/.test(char)) {
      afterSeparator = false
    } else {
      return null
    }
  }
  if (afterSeparator) return null
  return version.replace(/\.(?=ea\.|rc\.)/gi, '-')
}

function reportGroup(run) {
  if (run.reporting?.stream === 'odh-nightly') return ODH_NIGHTLY_GROUP
  return run.release?.version || UNVERSIONED_GROUP
}

function reportLabel(group) {
  if (group === ODH_NIGHTLY_GROUP) return 'ODH nightly'
  if (group === UNVERSIONED_GROUP) return 'Unknown release'
  return group
}

function validatePayload(body) {
  const errors = []
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { errors: ['body must be an object'] }
  if (body.schemaVersion !== 1) errors.push('schemaVersion must be 1')
  if (!VALID_STREAMS.has(body.reporting?.stream)) errors.push('reporting.stream must be odh-nightly, rhoai-nightly, or release')
  if (!body.jenkins || typeof body.jenkins.instance !== 'string' || !body.jenkins.instance.trim() || typeof body.jenkins.job !== 'string' || !body.jenkins.job.trim()) errors.push('jenkins.instance and jenkins.job are required')
  if (!Number.isInteger(body.jenkins?.buildNumber) || body.jenkins.buildNumber < 1) errors.push('jenkins.buildNumber must be a positive integer')
  if (typeof body.jenkins?.buildUrl !== 'string' || !/^https:\/\//i.test(body.jenkins.buildUrl)) errors.push('jenkins.buildUrl must be an https URL')
  if (!body.run || !VALID_RESULTS.has(body.run.result)) errors.push('run.result must be SUCCESS, UNSTABLE, FAILURE, or ABORTED')
  if (!isIsoDate(body.run?.startedAt) || !isIsoDate(body.run?.completedAt)) errors.push('run.startedAt and run.completedAt must be ISO timestamps')
  if (!Number.isFinite(body.run?.durationMs) || body.run.durationMs < 0) errors.push('run.durationMs must be a non-negative number')
  if (!body.release || typeof body.release !== 'object' || Array.isArray(body.release)) errors.push('release is required')
  else if (body.reporting?.stream && body.reporting.stream !== 'odh-nightly' && !/^\d+\.\d+/.test(releaseVersion(body.release) || '')) errors.push('a numeric release.version or a versioned image reference is required for RHOAI runs')
  if (body.release?.installedVersion != null && typeof body.release.installedVersion !== 'string') errors.push('release.installedVersion must be a string or null')
  if (!body.environment || typeof body.environment !== 'object' || Array.isArray(body.environment)) errors.push('environment is required (values may be null)')
  else if (body.environment.clusterName != null && typeof body.environment.clusterName !== 'string') errors.push('environment.clusterName must be a string or null')
  if (body.trigger != null && (typeof body.trigger !== 'object' || Array.isArray(body.trigger))) errors.push('trigger must be an object')
  if (body.trigger?.causes !== undefined && !Array.isArray(body.trigger.causes)) errors.push('trigger.causes must be an array')
  else (body.trigger?.causes || []).forEach((cause, index) => {
    if (!cause || !VALID_CAUSES.has(cause.kind)) errors.push(`trigger.causes[${index}].kind is invalid`)
  })
  if (body.stages !== undefined && !Array.isArray(body.stages)) errors.push('stages must be an array')
  if (body.tests != null && (typeof body.tests !== 'object' || Array.isArray(body.tests))) errors.push('tests must be an object')
  validateTestCaseList(body.tests, 'failedCases', errors)
  validateTestCaseList(body.tests, 'passedCases', errors)
  if (body.tests && body.tests.counts) {
    for (const key of ['passed', 'failed', 'skipped']) {
      const value = body.tests.counts[key]
      if (value !== null && value !== undefined && (!Number.isInteger(value) || value < 0)) errors.push(`tests.counts.${key} must be a non-negative integer or null`)
    }
  }
  return { errors }
}

function validateAnalysisPayload(body) {
  const errors = []
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { errors: ['body must be an object'] }
  if (body.schemaVersion !== 1) errors.push('schemaVersion must be 1')
  if (!body.jenkins || typeof body.jenkins.instance !== 'string' || !body.jenkins.instance.trim() || typeof body.jenkins.job !== 'string' || !body.jenkins.job.trim()) errors.push('jenkins.instance and jenkins.job are required')
  if (!Number.isInteger(body.jenkins?.buildNumber) || body.jenkins.buildNumber < 1) errors.push('jenkins.buildNumber must be a positive integer')
  if (!body.analysis || typeof body.analysis !== 'object' || Array.isArray(body.analysis)) return { errors: [...errors, 'analysis must be an object'] }
  if (!isIsoDate(body.analysis.producedAt)) errors.push('analysis.producedAt must be an ISO timestamp')
  if (typeof body.analysis.summary !== 'string' || !body.analysis.summary.trim() || body.analysis.summary.length > AGENT_ANALYSIS_SUMMARY_MAX_LENGTH) errors.push(`analysis.summary must be 1–${AGENT_ANALYSIS_SUMMARY_MAX_LENGTH} characters`)
  if (body.analysis.url != null && (typeof body.analysis.url !== 'string' || !/^https:\/\//i.test(body.analysis.url))) errors.push('analysis.url must be an https URL or null')
  if (!Array.isArray(body.analysis.findings) || body.analysis.findings.length > 100) errors.push('analysis.findings must be an array of at most 100 findings')
  else {
    const ids = new Set()
    body.analysis.findings.forEach((finding, index) => {
      if (!finding || typeof finding !== 'object' || Array.isArray(finding)) {
        errors.push(`analysis.findings[${index}] must be an object`)
        return
      }
      if (typeof finding.id !== 'string' || !finding.id.trim() || finding.id.length > 120 || ids.has(finding.id)) errors.push(`analysis.findings[${index}].id must be unique and 1–120 characters`)
      ids.add(finding.id)
      for (const field of ['category', 'suggestedTeam', 'jiraIssue', 'explanation']) {
        if (finding[field] != null && (typeof finding[field] !== 'string' || finding[field].length > 2000)) errors.push(`analysis.findings[${index}].${field} must be a string or null (up to 2000 characters)`)
      }
      if (finding.failedCases != null && (!Array.isArray(finding.failedCases) || finding.failedCases.length > 100)) errors.push(`analysis.findings[${index}].failedCases must be an array of at most 100 cases`)
      else (finding.failedCases || []).forEach((test, testIndex) => {
        if (!test || typeof test.suite !== 'string' || typeof test.name !== 'string') errors.push(`analysis.findings[${index}].failedCases[${testIndex}] requires suite and name`)
      })
    })
  }
  return { errors }
}

function normalizedRun(body) {
  const release = body.release || {}
  const run = { ...body.run }
  const trigger = body.trigger || {}
  return {
    schemaVersion: 1,
    runKey: runKeyFor(body.jenkins),
    jenkins: {
      instance: body.jenkins.instance,
      job: body.jenkins.job,
      buildNumber: body.jenkins.buildNumber,
      buildUrl: body.jenkins.buildUrl
    },
    run: { ...run, displayName: run.displayName || null },
    reporting: { stream: body.reporting.stream },
    release: {
      product: release.product || null,
      version: releaseVersion(release),
      channel: release.channel || null,
      deploymentType: release.deploymentType || null,
      imageRef: release.imageRef || null,
      imageDigest: release.imageDigest || null,
      installedVersion: release.installedVersion || null,
      rawVersion: release.version || null
    },
    environment: {
      name: body.environment.name || null,
      clusterName: body.environment.clusterName || null,
      platform: body.environment.platform || null,
      clusterType: body.environment.clusterType || null,
      architecture: body.environment.architecture || null
    },
    trigger: {
      causes: (trigger.causes || []).map(cause => ({
        kind: cause.kind,
        job: cause.job || null,
        buildNumber: Number.isInteger(cause.buildNumber) ? cause.buildNumber : null,
        rebuildOf: Number.isInteger(cause.rebuildOf) ? cause.rebuildOf : null
      })),
      repository: trigger.repository || null,
      branch: trigger.branch || null,
      commit: trigger.commit || null,
      pullRequest: trigger.pullRequest || null
    },
    stages: (body.stages || []).map(stage => ({
      name: String(stage.name || 'Unnamed stage'),
      status: String(stage.status || 'UNKNOWN'),
      durationMs: Number.isFinite(stage.durationMs) ? stage.durationMs : null
    })),
    tests: body.tests ? {
      collectionState: body.tests.collectionState || 'unavailable',
      suiteCount: Number.isInteger(body.tests.suiteCount) ? body.tests.suiteCount : null,
      counts: body.tests.counts ? {
        passed: body.tests.counts.passed ?? null,
        failed: body.tests.counts.failed ?? null,
        skipped: body.tests.counts.skipped ?? null
      } : null,
      failedCases: normalizeTestCaseList(body.tests.failedCases, FAILED_CASES_MAX_ITEMS, 'FAILED'),
      failedCasesTruncated: Array.isArray(body.tests.failedCases) && body.tests.failedCases.length > FAILED_CASES_MAX_ITEMS,
      passedCases: normalizeTestCaseList(body.tests.passedCases, PASSED_CASES_MAX_ITEMS, 'PASSED'),
      passedCasesTruncated: Array.isArray(body.tests.passedCases) && body.tests.passedCases.length > PASSED_CASES_MAX_ITEMS
    } : {
      collectionState: 'unavailable',
      suiteCount: null,
      counts: null,
      failedCases: [],
      failedCasesTruncated: false,
      passedCases: [],
      passedCasesTruncated: false
    },
    agentAnalysis: null,
    receivedAt: new Date().toISOString()
  }
}

function validateTestCaseList(tests, field, errors) {
  if (tests?.[field] !== undefined && !Array.isArray(tests[field])) errors.push(`tests.${field} must be an array`)
  if (!Array.isArray(tests?.[field])) return
  tests[field].forEach((test, index) => {
    if (!test || typeof test !== 'object' || Array.isArray(test)) {
      errors.push(`tests.${field}[${index}] must be an object`)
      return
    }
    if (test.filePath != null && (typeof test.filePath !== 'string' || test.filePath.length > TEST_CASE_FILE_PATH_MAX_LENGTH)) errors.push(`tests.${field}[${index}].filePath must be a string or null (up to ${TEST_CASE_FILE_PATH_MAX_LENGTH} characters)`)
    if (test.area != null && (typeof test.area !== 'string' || test.area.length > TEST_CASE_AREA_MAX_LENGTH)) errors.push(`tests.${field}[${index}].area must be a string or null (up to ${TEST_CASE_AREA_MAX_LENGTH} characters)`)
    if (test.tags != null && (!Array.isArray(test.tags) || test.tags.length > TEST_CASE_TAGS_MAX_ITEMS)) errors.push(`tests.${field}[${index}].tags must be an array or null with at most ${TEST_CASE_TAGS_MAX_ITEMS} tags`)
    else if (Array.isArray(test.tags)) test.tags.forEach((tag, tagIndex) => {
      if (typeof tag !== 'string' || !tag.trim() || tag.length > TEST_CASE_TAG_MAX_LENGTH) errors.push(`tests.${field}[${index}].tags[${tagIndex}] must be a non-empty string of at most ${TEST_CASE_TAG_MAX_LENGTH} characters`)
    })
  })
}

function normalizeTestCaseList(testCases, maxItems, defaultStatus) {
  if (!Array.isArray(testCases)) return []
  return testCases.slice(0, maxItems).map(test => normalizeTestCase(test, defaultStatus))
}

function normalizeTestCase(test, defaultStatus) {
  const ownership = test.ownership && typeof test.ownership === 'object' ? test.ownership : null
  return {
    suite: String(test.suite || ''),
    name: String(test.name || ''),
    status: String(test.status || defaultStatus),
    filePath: typeof test.filePath === 'string' && test.filePath.trim()
      ? test.filePath.trim().slice(0, TEST_CASE_FILE_PATH_MAX_LENGTH)
      : null,
    area: typeof test.area === 'string' && test.area.trim()
      ? test.area.trim().slice(0, TEST_CASE_AREA_MAX_LENGTH)
      : null,
    tags: normalizeTestCaseTags(test.tags),
    component: typeof test.component === 'string' ? test.component.slice(0, 160) : null,
    ownership: ownership ? {
      teamId: typeof ownership.teamId === 'string' ? ownership.teamId.slice(0, 120) : null,
      teamName: typeof ownership.teamName === 'string' ? ownership.teamName.slice(0, 160) : null,
      source: typeof ownership.source === 'string' ? ownership.source.slice(0, 120) : null,
      confidence: typeof ownership.confidence === 'string' ? ownership.confidence.slice(0, 40) : null
    } : null
  }
}

function normalizeTestCaseTags(tags) {
  if (!Array.isArray(tags)) return null
  return [...new Set(tags.map(tag => tag.trim()).filter(Boolean))].slice(0, TEST_CASE_TAGS_MAX_ITEMS)
}

async function fetchTeamOwnership() {
  const now = Date.now()
  if (teamOwnershipCache && now - teamOwnershipCache.fetchedAt < TEAM_OWNERSHIP_CACHE_TTL_MS) {
    return teamOwnershipCache.data
  }

  try {
    const response = await fetch(TEAM_OWNERSHIP_URL, { signal: AbortSignal.timeout(5000) })
    if (!response.ok) throw new Error(`Failed to fetch dashboard team ownership: ${response.status}`)
    const data = await response.json()
    teamOwnershipCache = { data, fetchedAt: now }
    return data
  } catch (error) {
    if (teamOwnershipCache) return teamOwnershipCache.data
    throw error
  }
}

function normalizeOwnershipPath(value) {
  return String(value || '').trim().replace(/^\/+|\/+$/g, '').toLowerCase()
}

function normalizeOwnershipTag(value) {
  return String(value || '').trim().replace(/^@/, '').toLowerCase()
}

function matchTeamForTestCase(testCase, teamOwnership) {
  const teams = Array.isArray(teamOwnership?.teams) ? teamOwnership.teams : []
  const area = normalizeOwnershipPath(testCase.area)
  const filePathSegments = String(testCase.filePath || '')
    .toLowerCase()
    .split('/')
    .filter(Boolean)
  const tags = Array.isArray(testCase.tags) ? testCase.tags.map(normalizeOwnershipTag) : []
  let bestMatch = null

  for (const team of teams) {
    const patterns = Array.isArray(team.path_patterns) ? team.path_patterns : []
    const ciTags = Array.isArray(team.ci_tags) ? team.ci_tags : []
    const areaMatched = Boolean(area) && patterns.some(pattern => normalizeOwnershipPath(pattern) === area)
    const pathMatched = patterns.some(pattern => filePathSegments.includes(normalizeOwnershipPath(pattern)))
    const tagMatched = tags.some(tag => ciTags.some(ciTag => normalizeOwnershipTag(ciTag) === tag))
    const score = (areaMatched ? 3 : 0) + (pathMatched ? 2 : 0) + (tagMatched ? 1 : 0)
    if (!score) continue
    if (!bestMatch || score > bestMatch.score) {
      bestMatch = {
        team,
        score,
        matchedBy: areaMatched ? 'area' : pathMatched ? 'filePath' : 'tags',
        confidence: areaMatched || pathMatched ? 'high' : 'medium'
      }
    }
  }

  return bestMatch
}

function resolveIndividuals(uids, registry, role) {
  return [...new Set(uids)].map(uid => {
    const person = registry?.people?.[uid]
    return {
      uid,
      name: person?.name || null,
      email: person?.email || null,
      role
    }
  })
}

function teamFieldIdByLabel(fieldDefinitions, label) {
  return (fieldDefinitions?.teamFields || []).find(field => !field.deleted && field.label === label)?.id || null
}

async function enrichRunOwnership(run, context) {
  if (!run.tests?.failedCases?.length) return run

  try {
    const fetchOwnership = context.fetchTeamOwnership || fetchTeamOwnership
    const [teamOwnership, teamsData, registryData, fieldDefinitions] = await Promise.all([
      fetchOwnership(),
      context.storage.readFromStorage('team-data/teams.json'),
      context.storage.readFromStorage('team-data/registry.json'),
      context.storage.readFromStorage('team-data/field-definitions.json')
    ])
    const teams = Object.values(teamsData?.teams || {})
    const productManagerFieldId = teamFieldIdByLabel(fieldDefinitions, 'Product Manager')
    const engineeringLeadFieldId = teamFieldIdByLabel(fieldDefinitions, 'Engineering Lead')

    for (const testCase of run.tests.failedCases) {
      const match = matchTeamForTestCase(testCase, teamOwnership)
      if (!match) continue
      const orgPulseTeam = teams.find(team => team.name?.toLowerCase() === match.team.name.toLowerCase())
      const individuals = [
        ...resolveIndividuals(orgPulseTeam?.managers || [], registryData, 'manager'),
        ...resolveIndividuals(orgPulseTeam?.metadata?.[productManagerFieldId] || [], registryData, 'product-manager'),
        ...resolveIndividuals(orgPulseTeam?.metadata?.[engineeringLeadFieldId] || [], registryData, 'engineering-lead')
      ]

      testCase.ownership = {
        teamId: orgPulseTeam?.id || null,
        teamName: match.team.name,
        source: 'dashboard-team-ownership',
        confidence: match.confidence,
        matchedBy: match.matchedBy,
        slackHandle: match.team.slack_handle || null,
        individuals
      }
    }
  } catch (error) {
    console.warn('[releases] Failed to enrich build-health ownership:', error.message)
  }

  return run
}

function rateFor(runs, since) {
  const eligible = runs.filter(run => {
    const completed = Date.parse(run.run.completedAt)
    return completed >= since && ['SUCCESS', 'UNSTABLE', 'FAILURE', 'ABORTED'].includes(run.run.result)
  })
  const successes = eligible.filter(run => run.run.result === 'SUCCESS').length
  return {
    successful: successes,
    total: eligible.length,
    rate: eligible.length ? Math.round((successes / eligible.length) * 1000) / 10 : null
  }
}

function dailyTrendFor(runs, since, now = Date.now()) {
  const start = new Date(since)
  start.setUTCHours(0, 0, 0, 0)
  const end = new Date(now)
  end.setUTCHours(0, 0, 0, 0)
  const buckets = new Map()
  for (let day = start.getTime(); day <= end.getTime(); day += 24 * 60 * 60 * 1000) {
    const date = new Date(day).toISOString().slice(0, 10)
    buckets.set(date, { date, partial: day < since || day + 24 * 60 * 60 * 1000 > now, successful: 0, unstable: 0, failing: 0, aborted: 0, total: 0 })
  }
  for (const run of runs) {
    const completed = Date.parse(run.run.completedAt)
    if (completed < since || completed > now) continue
    const bucket = buckets.get(new Date(completed).toISOString().slice(0, 10))
    if (!bucket) continue
    bucket.total++
    if (run.run.result === 'SUCCESS') bucket.successful++
    else if (run.run.result === 'UNSTABLE') bucket.unstable++
    else if (run.run.result === 'FAILURE') bucket.failing++
    else if (run.run.result === 'ABORTED') bucket.aborted++
  }
  return Array.from(buckets.values())
}

function makeReport(runs, version, days) {
  const selectedRuns = runs.filter(run => reportGroup(run) === version)
  const latest = list => [...list].sort((a, b) => Date.parse(b.run.completedAt) - Date.parse(a.run.completedAt))[0] || null
  const now = Date.now()
  const since = now - days * 24 * 60 * 60 * 1000
  const byEnvironment = new Map()
  for (const run of selectedRuns) {
    const name = run.environment.name || 'Unknown environment'
    if (!byEnvironment.has(name)) byEnvironment.set(name, [])
    byEnvironment.get(name).push(run)
  }
  const environments = Array.from(byEnvironment, ([name, items]) => {
    const last = latest(items)
    return {
      name,
      latestRun: last,
      rolling: rateFor(items, since),
      health: !last ? 'no-data' : last.run.result === 'SUCCESS' ? 'healthy' : last.run.result === 'UNSTABLE' ? 'unstable' : last.run.result === 'FAILURE' ? 'failing' : 'aborted'
    }
  }).sort((a, b) => a.name.localeCompare(b.name))
  const last = latest(selectedRuns)
  const rolling = rateFor(selectedRuns, since)
  const windowRuns = selectedRuns
    .filter(run => {
      const completed = Date.parse(run.run.completedAt)
      return completed >= since && completed <= now
    })
    .sort((a, b) => Date.parse(b.run.completedAt) - Date.parse(a.run.completedAt))
  const unsuccessfulWindowRuns = windowRuns.filter(run => run.run.result !== 'SUCCESS')
  const status = environments.some(env => env.health === 'failing') ? 'failing'
    : environments.some(env => ['unstable', 'aborted'].includes(env.health)) ? 'needs-attention'
      : !rolling.total ? (last ? 'stale' : 'no-data')
        : environments.some(env => env.latestRun && !env.rolling.total) || environments.some(env => env.name === 'Unknown environment') ? 'incomplete'
          : environments.length ? 'healthy' : 'no-data'
  return {
    version,
    label: reportLabel(version),
    days,
    status,
    latestRun: last,
    latestCompletedAt: last?.run.completedAt || null,
    rolling,
    recentRuns: windowRuns,
    recentRunCount: windowRuns.length,
    unsuccessfulRuns: unsuccessfulWindowRuns,
    unsuccessfulRunCount: unsuccessfulWindowRuns.length,
    dailyTrend: dailyTrendFor(selectedRuns, since, now),
    environments,
    runCount: selectedRuns.length
  }
}

module.exports = function registerBuildHealthRoutes(router, context) {
  const { storage, requireAuth, requireScope } = context

  async function readRuns() {
    const data = await storage.readFromStorage(STORAGE_KEY)
    return Array.isArray(data?.runs) ? data.runs : []
  }

  // Jenkins can complete several matrix/triggered builds at once. Serialize
  // run and analysis updates so parallel posts cannot overwrite each other.
  let writeQueue = Promise.resolve()
  function enqueueWrite(operation) {
    const pending = writeQueue.then(operation)
    writeQueue = pending.catch(() => {})
    return pending
  }

  function upsertRun(run) {
    return enqueueWrite(async () => {
      const existing = await readRuns()
      const index = existing.findIndex(item => item.runKey === run.runKey)
      if (index >= 0) existing[index] = { ...run, agentAnalysis: existing[index].agentAnalysis || null }
      else existing.push(run)
      existing.sort((a, b) => Date.parse(b.run.completedAt) - Date.parse(a.run.completedAt))
      await storage.writeToStorage(STORAGE_KEY, { schemaVersion: 1, updatedAt: new Date().toISOString(), runs: existing.slice(0, 2000) })
      return index >= 0 ? 'updated' : 'created'
    })
  }

  function upsertAnalysis(runKey, analysis) {
    return enqueueWrite(async () => {
      const existing = await readRuns()
      const run = existing.find(item => item.runKey === runKey)
      if (!run) return false
      run.agentAnalysis = {
        source: 'agent',
        reviewStatus: 'unverified',
        producedAt: analysis.producedAt,
        summary: analysis.summary.trim(),
        url: analysis.url || null,
        findings: analysis.findings.map(finding => ({
          id: finding.id,
          category: finding.category || null,
          suggestedTeam: finding.suggestedTeam || null,
          jiraIssue: finding.jiraIssue || null,
          explanation: finding.explanation || null,
          failedCases: (finding.failedCases || []).map(test => ({ suite: test.suite, name: test.name }))
        })),
        receivedAt: new Date().toISOString()
      }
      await storage.writeToStorage(STORAGE_KEY, { schemaVersion: 1, updatedAt: new Date().toISOString(), runs: existing })
      return true
    })
  }

  function requireMachineToken(req, res, next) {
    if (req.authMethod !== 'token') return res.status(401).json({ error: 'A scoped Org Pulse API token is required' })
    next()
  }

  /**
   * @openapi
   * /api/modules/releases/build-health/runs:
   *   post:
   *     summary: Ingest a completed Jenkins build health record
   *     tags: [Releases - Build Health]
   *     security:
   *       - bearerToken: []
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [schemaVersion, jenkins, reporting, run, release, environment]
   *             properties:
   *               schemaVersion: { type: integer, enum: [1] }
   *               jenkins:
   *                 type: object
   *                 required: [instance, job, buildNumber, buildUrl]
   *                 properties:
   *                   instance: { type: string, example: jenkins.example.com }
   *                   job: { type: string, example: components/dashboard/dashboard-e2e-tests }
   *                   buildNumber: { type: integer, minimum: 1 }
   *                   buildUrl: { type: string, format: uri }
   *               reporting:
   *                 type: object
   *                 required: [stream]
   *                 properties:
   *                   stream: { type: string, enum: [odh-nightly, rhoai-nightly, release] }
   *               run:
   *                 type: object
   *                 required: [result, startedAt, completedAt, durationMs]
   *                 properties:
   *                   result: { type: string, enum: [SUCCESS, UNSTABLE, FAILURE, ABORTED] }
   *                   startedAt: { type: string, format: date-time }
   *                   completedAt: { type: string, format: date-time }
   *                   durationMs: { type: number, minimum: 0 }
   *                   displayName: { type: string, nullable: true }
   *               release:
   *                 type: object
   *                 description: Version is required for RHOAI streams; ODH nightly may use null.
   *                 properties:
   *                   version: { type: string, nullable: true, example: '3.6' }
   *                   installedVersion: { type: string, nullable: true, example: '3.6.0' }
   *                   imageRef: { type: string, nullable: true }
   *                   imageDigest: { type: string, nullable: true }
   *                   product: { type: string, nullable: true }
   *                   channel: { type: string, nullable: true }
   *                   deploymentType: { type: string, nullable: true }
   *               environment:
   *                 type: object
   *                 properties:
   *                   name: { type: string, nullable: true, example: GCP }
   *                   clusterName: { type: string, nullable: true }
   *                   clusterType: { type: string, nullable: true }
   *                   platform: { type: string, nullable: true }
   *                   architecture: { type: string, nullable: true }
   *               trigger:
   *                 type: object
   *                 properties:
   *                   causes:
   *                     type: array
   *                     items:
   *                       type: object
   *                       required: [kind]
   *                       properties:
   *                         kind: { type: string, enum: [timer, upstream, user, rebuild, pull_request, scm, unknown] }
   *                         job: { type: string, nullable: true }
   *                         buildNumber: { type: integer, nullable: true }
   *               stages:
   *                 type: array
   *                 items:
   *                   type: object
   *                   properties:
   *                     name: { type: string }
   *                     status: { type: string }
   *                     durationMs: { type: number, nullable: true }
   *               tests:
   *                 type: object
   *                 description: Optional; null counts mean test results were unavailable.
   *                 properties:
   *                   collectionState: { type: string, example: complete }
   *                   suiteCount: { type: integer, nullable: true }
   *                   counts:
   *                     type: object
   *                     nullable: true
   *                     properties:
   *                       passed: { type: integer, nullable: true }
   *                       failed: { type: integer, nullable: true }
   *                       skipped: { type: integer, nullable: true }
   *                   failedCases:
   *                     type: array
   *                     items:
   *                       type: object
   *                       properties:
   *                         suite: { type: string }
   *                         name: { type: string }
   *                         status: { type: string }
   *                         filePath: { type: string, nullable: true, maxLength: 512 }
   *                         area: { type: string, nullable: true, maxLength: 80 }
   *                         tags: { type: array, nullable: true, maxItems: 20, items: { type: string, maxLength: 80 } }
   *                         component: { type: string, nullable: true }
   *                   passedCases:
   *                     type: array
   *                     items:
   *                       type: object
   *                       properties:
   *                         suite: { type: string }
   *                         name: { type: string }
   *                         status: { type: string }
   *                         filePath: { type: string, nullable: true, maxLength: 512 }
   *                         area: { type: string, nullable: true, maxLength: 80 }
   *                         tags: { type: array, nullable: true, maxItems: 20, items: { type: string, maxLength: 80 } }
   *                         component: { type: string, nullable: true }
   *     responses:
   *       200:
   *         description: "Build record created or updated, keyed by Jenkins instance/job/build number"
   *         content:
   *           application/json:
   *             schema:
   *               type: object
   *               properties:
   *                 status: { type: string, enum: [created, updated] }
   *                 runKey: { type: string }
   *                 version: { type: string, nullable: true }
   *       400: { description: Invalid build record }
   *       401: { description: Missing or invalid Org Pulse API token }
   *       403: { description: Token lacks releases:e2e:write scope }
   */
  router.post('/build-health/runs', requireAuth, requireMachineToken, requireScope('releases:e2e:write'), jsonBody, async function (req, res) {
    const validation = validatePayload(req.body)
    if (validation.errors.length) return res.status(400).json({ error: 'Invalid build health payload', details: validation.errors })
    const run = normalizedRun(req.body)
    await enrichRunOwnership(run, context)
    const status = await upsertRun(run)
    return res.json({ status, runKey: run.runKey, version: run.release.version })
  })

  /**
   * @openapi
   * /api/modules/releases/build-health/runs/analysis:
   *   post:
   *     summary: Upsert unverified agent analysis for a previously published E2E run
   *     tags: [Releases - Build Health]
   *     security:
   *       - bearerToken: []
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [schemaVersion, jenkins, analysis]
   *             properties:
   *               schemaVersion: { type: integer, enum: [1] }
   *               jenkins:
   *                 type: object
   *                 required: [instance, job, buildNumber]
   *                 properties:
   *                   instance: { type: string }
   *                   job: { type: string }
   *                   buildNumber: { type: integer, minimum: 1 }
   *               analysis:
   *                 type: object
   *                 required: [producedAt, summary, findings]
   *                 properties:
   *                   producedAt: { type: string, format: date-time }
   *                   summary: { type: string, minLength: 1, maxLength: 131072, description: Full TFA Markdown report or concise analysis }
   *                   url: { type: string, format: uri, nullable: true }
   *                   findings:
   *                     type: array
   *                     maxItems: 100
   *                     items:
   *                       type: object
   *                       required: [id]
   *                       properties:
   *                         id: { type: string, description: Stable ID within this analysis }
   *                         category: { type: string, nullable: true }
   *                         suggestedTeam: { type: string, nullable: true }
   *                         jiraIssue: { type: string, nullable: true }
   *                         explanation: { type: string, nullable: true }
   *                         failedCases: { type: array, items: { type: object, required: [suite, name], properties: { suite: { type: string }, name: { type: string } } } }
   *     responses:
   *       200:
   *         description: Agent analysis stored; review status remains unverified
   *         content:
   *           application/json:
   *             schema:
   *               type: object
   *               properties:
   *                 status: { type: string, enum: [updated] }
   *                 runKey: { type: string }
   *                 reviewStatus: { type: string, enum: [unverified] }
   *       400: { description: Invalid analysis payload }
   *       401: { description: Missing or invalid Org Pulse API token }
   *       403: { description: Token lacks releases:e2e:write scope }
   *       404: { description: Build record not yet published; retry after publishing it }
   */
  router.post('/build-health/runs/analysis', requireAuth, requireMachineToken, requireScope('releases:e2e:write'), jsonBody, async function (req, res) {
    const validation = validateAnalysisPayload(req.body)
    if (validation.errors.length) return res.status(400).json({ error: 'Invalid agent analysis payload', details: validation.errors })
    const runKey = runKeyFor(req.body.jenkins)
    if (!await upsertAnalysis(runKey, req.body.analysis)) return res.status(404).json({ error: 'Build record not found', runKey })
    return res.json({ status: 'updated', runKey, reviewStatus: 'unverified' })
  })

  /**
   * @openapi
   * /api/modules/releases/build-health/versions:
   *   get:
   *     summary: List release versions and streams found in published builds
   *     tags: [Releases - Build Health]
   *     responses:
   *       200: { description: Selectable report groups with labels and build counts }
   */
  router.get('/build-health/versions', requireAuth, requireScope('releases:read'), async function (req, res) {
    const runs = await readRuns()
    const counts = new Map()
    for (const run of runs) {
      const group = reportGroup(run)
      const entry = counts.get(group) || { version: group, label: reportLabel(group), products: new Set(), runCount: 0 }
      if (run.release?.product) entry.products.add(run.release.product)
      entry.runCount++
      counts.set(group, entry)
    }
    const versions = Array.from(counts.values()).map(entry => ({
      version: entry.version,
      label: entry.label,
      products: Array.from(entry.products),
      runCount: entry.runCount
    })).sort((a, b) => {
      if (a.version === ODH_NIGHTLY_GROUP) return -1
      if (b.version === ODH_NIGHTLY_GROUP) return 1
      if (a.version === UNVERSIONED_GROUP) return 1
      if (b.version === UNVERSIONED_GROUP) return -1
      return b.version.localeCompare(a.version, undefined, { numeric: true })
    })
    return res.json({ versions })
  })

  /**
   * @openapi
   * /api/modules/releases/build-health/report:
   *   get:
   *     summary: Get build health for a release version or stream
   *     tags: [Releases - Build Health]
   *     parameters:
   *       - in: query
   *         name: version
   *         required: true
   *         description: Group key returned by the versions endpoint, such as 3.6 or stream:odh-nightly.
   *         schema: { type: string }
   *       - in: query
   *         name: days
   *         schema: { type: integer, minimum: 1, maximum: 365, default: 14 }
   *     responses:
   *       200: { description: "Latest build, rolling success rate, and daily history" }
   *       400: { description: Missing or invalid query parameters }
   */
  router.get('/build-health/report', requireAuth, requireScope('releases:read'), async function (req, res) {
    const version = String(req.query.version || '').trim()
    const days = Number.parseInt(req.query.days || '14', 10)
    if (!version) return res.status(400).json({ error: 'version query parameter is required' })
    if (!Number.isInteger(days) || days < 1 || days > 365) return res.status(400).json({ error: 'days must be between 1 and 365' })
    const report = makeReport(await readRuns(), version, days)
    return res.json(report)
  })
}

module.exports._private = { dailyTrendFor, enrichRunOwnership, makeReport, matchTeamForTestCase, normalizedRun, rateFor, releaseVersion, reportGroup, runKeyFor, validateAnalysisPayload, validatePayload }
