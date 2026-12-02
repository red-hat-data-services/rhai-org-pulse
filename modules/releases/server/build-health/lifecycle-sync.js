'use strict'

const productPages = require('../delivery/product-pages')

const LIFECYCLE_KEY = 'releases/build-health/lifecycle.json'
const MAX_PAGES = 100

function parsePage(payload) {
  if (Array.isArray(payload)) return { rows: payload, next: null, count: null }
  if (!payload || typeof payload !== 'object') throw new Error('Invalid response')
  const rows = payload.results || payload.releases || payload.items
  if (!Array.isArray(rows)) throw new Error('Invalid response')
  if (payload.next != null && typeof payload.next !== 'string') throw new Error('Invalid pagination')
  if (payload.count != null && (!Number.isInteger(payload.count) || payload.count < 0)) throw new Error('Invalid count')
  return { rows, next: payload.next || null, count: payload.count ?? null }
}

function normalizeRow(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('Invalid release')
  const name = row.shortname == null || row.shortname === '' ? row.name : row.shortname
  if (typeof name !== 'string' || !name.trim()) throw new Error('Invalid release name')
  const phase = typeof row.phase === 'number' && Number.isFinite(row.phase) ? row.phase : null
  const canceled = typeof row.canceled === 'boolean' ? row.canceled : null
  let milestones = null
  if (Array.isArray(row.major_milestones) && row.major_milestones.every(milestone => milestone && typeof milestone === 'object' && !Array.isArray(milestone) && typeof milestone.name === 'string' && milestone.name.trim())) {
    milestones = row.major_milestones.map(milestone => ({
      name: milestone.name,
      draft: !Object.hasOwn(milestone, 'draft') ? false : typeof milestone.draft === 'boolean' ? milestone.draft : null
    }))
  }
  return { name, phase, canceled, milestones }
}

async function fetchSource(shortname, config, token) {
  const baseUrl = new URL(config.productPagesBaseUrl || 'https://productpages.redhat.com')
  const firstUrl = new URL('/api/v7/releases/', baseUrl)
  firstUrl.searchParams.set('product__shortname', shortname)
  let url = firstUrl
  const seen = new Set()
  const releases = []
  let expectedCount = null
  while (url) {
    if (seen.has(url.href) || seen.size >= MAX_PAGES) throw new Error('Invalid pagination')
    if (url.origin !== firstUrl.origin || url.pathname !== firstUrl.pathname || url.searchParams.getAll('product__shortname').length !== 1 || url.searchParams.get('product__shortname') !== shortname) throw new Error('Invalid pagination URL')
    seen.add(url.href)
    const response = await fetch(url, {
      headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(30000),
      redirect: 'error'
    })
    if (!response.ok) throw new Error('Product Pages request failed')
    const page = parsePage(await response.json())
    if (page.count !== null) {
      if (expectedCount !== null && expectedCount !== page.count) throw new Error('Inconsistent count')
      expectedCount = page.count
    }
    releases.push(...page.rows.map(normalizeRow))
    url = page.next ? new URL(page.next, url) : null
  }
  if (expectedCount !== null && releases.length !== expectedCount) throw new Error('Incomplete result')
  return releases
}

/** Collect lifecycle data independently from the release registry's discovery rules. */
async function syncLifecycle(storage, config = {}) {
  const previous = await storage.readFromStorage(LIFECYCLE_KEY)
  const shortnames = [...new Set((Array.isArray(config.productPagesProductShortnames) ? config.productPagesProductShortnames : [])
    .filter(name => typeof name === 'string' && name.trim())
    .map(name => name.trim().toLowerCase()))]
  const configured = new Set(shortnames)
  const sources = new Map()
  if (previous && previous.schemaVersion === 1 && Array.isArray(previous.sources)) {
    for (const source of previous.sources) {
      if (!source || typeof source.shortname !== 'string') continue
      const shortname = source.shortname.trim().toLowerCase()
      if (configured.has(shortname)) sources.set(shortname, { ...source, shortname })
    }
  }
  const succeeded = []
  const failed = []
  if (!shortnames.length) {
    if (previous && Array.isArray(previous.sources) && previous.sources.length) {
      await storage.writeToStorage(LIFECYCLE_KEY, { schemaVersion: 1, sources: [] })
    }
    return { status: 'skipped', succeeded, failed }
  }
  let token = null
  try { token = await productPages.getProductPagesToken(config) } catch { /* Keep previous data. */ }
  for (const shortname of shortnames) {
    try {
      if (!token) throw new Error('Product Pages authentication unavailable')
      const releases = await fetchSource(shortname, config, token)
      sources.set(shortname, { shortname, fetchedAt: new Date().toISOString(), releases, status: 'ok' })
      succeeded.push(shortname)
    } catch {
      const prior = sources.get(shortname)
      sources.set(shortname, { shortname, fetchedAt: prior?.fetchedAt || null, releases: Array.isArray(prior?.releases) ? prior.releases : [], status: 'failed' })
      failed.push(shortname)
    }
  }
  await storage.writeToStorage(LIFECYCLE_KEY, { schemaVersion: 1, sources: [...sources.values()] })
  const status = !failed.length ? 'ok' : succeeded.length ? 'partial' : 'failed'
  return { status, succeeded, failed }
}

module.exports = { syncLifecycle, LIFECYCLE_KEY }
