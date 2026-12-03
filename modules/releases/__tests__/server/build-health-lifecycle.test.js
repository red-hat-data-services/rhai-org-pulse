import { describe, expect, it } from 'vitest'

const express = require('express')
const { isUnsupported, LIFECYCLE_STORAGE_KEY } = require('../../server/build-health/lifecycle')
const registerBuildHealthRoutes = require('../../server/build-health/routes')

const NOW = Date.parse('2026-12-02T12:00:00Z')
const source = releases => ({ shortname: 'rhoai', status: 'ok', fetchedAt: '2026-12-01T12:00:00Z', releases })
const cache = releases => ({ schemaVersion: 1, sources: [source(releases)] })
const row = (name, phase) => ({ name, phase })
const classify = (version, data, products = ['RHOAI'], hasUnknownProduct = false) =>
  isUnsupported(version, products, hasUnknownProduct, data, NOW)

describe('build health lifecycle classification', () => {
  it('uses explicit RHOAI lifecycle phases for the matching release', () => {
    const data = cache([row('rhoai-3.4.z', 1000), row('rhoai-3.5', 600), row('rhelai-3.6', 1000)])
    expect(classify('3.4', data)).toBe(true)
    expect(classify('3.5', data)).toBe(false)
    expect(classify('3.6', data)).toBe(false)
    expect(classify('3.4', data, ['RHELAI'])).toBe(false)
    expect(classify('3.4', data, ['RHOAI', 'ODH'])).toBe(false)
    expect(classify('3.4', data, ['RHOAI'], true)).toBe(false)
    expect(classify('stream:odh-nightly', data)).toBe(false)
    expect(classify('unversioned', data)).toBe(false)
  })

  it('uses exact patch evidence before falling back to the parent release', () => {
    const data = cache([row('rhoai-3.4', 1000), row('3.4.7 GA RHOAI RELEASE', 600)])
    expect(classify('3.4.7', data)).toBe(false)
    expect(classify('3.4.5', data)).toBe(true)
    expect(classify('3.5.1', data)).toBe(false)
  })

  it('keeps EA phases distinct from GA and does not infer unsupported from unfamiliar versions', () => {
    const data = cache([row('rhoai-3.5', 600), row('rhoai-3.5.EA1', 1000)])
    expect(classify('3.5-ea.1', data)).toBe(true)
    expect(classify('3.5-EA2', data)).toBe(false)
    expect(classify('3.5', data)).toBe(false)
    expect(classify('3.5-rc.1', data)).toBe(false)
  })

  it('fails open on conflicts, unknown phases and malformed data', () => {
    expect(classify('3.4', cache([row('rhoai-3.4', 1000), row('3.4 GA RHOAI RELEASE', 600)]))).toBe(false)
    expect(classify('3.4', cache([row('rhoai-3.4', 1000), row('rhoai-3.4', null)]))).toBe(false)
    expect(classify('3.4', cache([row('rhoai-3.4', '1000')]))).toBe(false)
    expect(classify('3.4', cache([row('rhoai-3.4', 1000), {}]))).toBe(false)
    expect(classify('3.4', null)).toBe(false)
  })

  it('treats canceled matches as inconclusive but allows a missing canceled field', () => {
    expect(classify('3.4', cache([{ ...row('rhoai-3.4', 1000), canceled: true }]))).toBe(false)
    expect(classify('3.4', cache([{ ...row('rhoai-3.4', 1000), canceled: null }]))).toBe(true)
    expect(classify('3.4', cache([row('rhoai-3.4', 1000)]))).toBe(true)
    expect(classify('3.4', cache([row('rhoai-3.4', 1000), { ...row('rhoai-3.4', 1000), canceled: true }]))).toBe(false)
  })

  it('uses an umbrella lifecycle only with an explicit matching non-draft RHOAI GA release milestone', () => {
    const umbrella = { ...row('rhai-3.4.z', 1000), milestones: [{ name: '3.4 GA RHOAI RELEASE', draft: false }] }
    expect(classify('3.4', cache([umbrella]))).toBe(true)
    expect(classify('3.4.5', cache([umbrella]))).toBe(true)
    expect(classify('3.4-EA1', cache([umbrella]))).toBe(false)
    expect(classify('3.4-rc.1', cache([umbrella]))).toBe(false)
    expect(classify('3.4', cache([{ ...umbrella, name: 'rhelai-3.4' }]))).toBe(false)
    expect(classify('3.4', cache([{ ...umbrella, milestones: [{ name: '3.4 GA RHELAI RELEASE', draft: false }] }]))).toBe(false)
    expect(classify('3.4', cache([{ ...umbrella, milestones: [{ name: '3.4 EA1 RHOAI RELEASE', draft: false }] }]))).toBe(false)
  })

  it('treats missing, malformed, draft, ambiguous, and mismatched umbrella milestones as unknown', () => {
    const direct = row('rhoai-3.4', 1000)
    const base = row('rhai-3.4', 600)
    const candidate = milestones => ({ ...base, milestones })
    expect(classify('3.4', cache([direct, candidate(null)]))).toBe(false)
    expect(classify('3.4', cache([direct, candidate([{}])]))).toBe(false)
    expect(classify('3.4', cache([direct, candidate([{ name: '3.4 GA RHOAI RELEASE', draft: null }])]))).toBe(false)
    expect(classify('3.4', cache([direct, candidate([{ name: '3.4 GA RHOAI RELEASE', draft: true }])]))).toBe(false)
    expect(classify('3.4', cache([direct, candidate([{ name: '3.4 GA RHOAI RHELAI RELEASE', draft: false }])]))).toBe(false)
    expect(classify('3.4.5', cache([direct, candidate([{ name: '3.4.5 GA RHOAI RELEASE', draft: false }])]))).toBe(false)
    expect(classify('3.4.5', cache([direct, { ...base, name: 'rhai-3.4.5', milestones: null }]))).toBe(false)
    expect(classify('3.4.5', cache([direct, { ...base, name: 'rhai-3.4.5', milestones: [{ name: '3.4.5 GA RHOAI RELEASE???', draft: false }] }]))).toBe(false)
    expect(classify('3.4.5', cache([direct, { ...base, name: 'rhai-3.4.5', milestones: [{ name: '3.4.5 GA RHOAI', draft: false }] }]))).toBe(false)
  })

  it('combines direct and umbrella evidence and prioritizes exact patch matches', () => {
    const umbrella = { ...row('rhai-3.4', 1000), milestones: [{ name: '3.4 GA RHOAI RELEASE', draft: false }] }
    expect(classify('3.4', cache([umbrella, row('rhoai-3.4', 600)]))).toBe(false)
    expect(classify('3.4', cache([umbrella, row('rhoai-3.4', null)]))).toBe(false)
    expect(classify('3.4', cache([{ ...umbrella, canceled: true }, row('rhoai-3.4', 1000)]))).toBe(false)
    expect(classify('3.4.5', cache([umbrella, row('rhoai-3.4.5', 600)]))).toBe(false)
    expect(classify('3.4.5', cache([{ ...umbrella, phase: 600 }, row('rhoai-3.4.5', 1000)]))).toBe(true)
    const patch = { ...row('rhai-3.4.5', 1000), milestones: [{ name: '3.4.5 GA RHOAI RELEASE', draft: false }] }
    expect(classify('3.4.5', cache([{ ...umbrella, phase: 600 }, patch]))).toBe(true)
    expect(classify('3.4.5', cache([umbrella, { ...patch, milestones: [{ name: '3.4.5 GA RHOAI RELEASE', draft: null }] }]))).toBe(false)
  })

  it('requires all sources to be successful, fresh, and not future-dated', () => {
    const releases = [row('rhoai-3.4', 1000)]
    const data = cache(releases)
    data.sources.push({ ...source([]), status: 'failed' })
    expect(classify('3.4', data)).toBe(false)
    data.sources[1] = { ...source([]), fetchedAt: '2026-11-24T12:00:00Z' }
    expect(classify('3.4', data)).toBe(false)
    data.sources[1] = { ...source([]), fetchedAt: '2026-12-03T12:00:00Z' }
    expect(classify('3.4', data)).toBe(false)
    data.sources[1] = { ...source([]), fetchedAt: '2026-11-25T12:00:00Z' }
    expect(classify('3.4', data)).toBe(true)
  })
})

describe('build health versions API lifecycle metadata', () => {
  it('returns unsupported metadata and keeps versions visible if lifecycle storage fails', async () => {
    const runs = ['3.4', '3.5'].map((version, index) => ({
      runKey: `job#${index}`, reporting: { stream: 'release' }, release: { product: 'RHOAI', version },
      jenkins: { buildNumber: index + 1 }, run: { result: 'SUCCESS', completedAt: '2026-12-01T12:00:00Z' }
    }))
    let fail = false
    const storage = { async readFromStorage(key) {
      if (key !== LIFECYCLE_STORAGE_KEY) return { runs }
      if (fail) throw new Error('unavailable')
      return { schemaVersion: 1, sources: [{ ...source([row('rhoai-3.4', 1000), row('rhoai-3.5', 600)]), fetchedAt: new Date().toISOString() }] }
    } }
    const pass = (req, res, next) => next()
    const app = express()
    const router = express.Router()
    registerBuildHealthRoutes(router, { storage, requireAuth: pass, requireScope: () => pass })
    app.use('/api/modules/releases', router)
    const server = await new Promise(resolve => {
      const listener = app.listen(0, '127.0.0.1', () => resolve(listener))
    })
    try {
      const url = `http://127.0.0.1:${server.address().port}/api/modules/releases/build-health/versions`
      const response = await (await fetch(url)).json()
      expect(response.versions.map(v => [v.version, v.unsupported])).toEqual([['3.5', false], ['3.4', true]])
      fail = true
      const fallback = await (await fetch(url)).json()
      expect(fallback.versions.map(v => [v.version, v.unsupported])).toEqual([['3.5', false], ['3.4', false]])
    } finally {
      await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    }
  })
})
