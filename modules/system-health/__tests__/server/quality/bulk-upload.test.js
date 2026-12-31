import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'module'

const require = createRequire(import.meta.url)
const express = require('express')
const registerQualityRoutes = require('../../../server/quality/routes')

const NIGHTLY_FILE = 'system-health/test-execution/nightly_health.json'
const run = (id, fields = {}) => ({ run_id: id, components: [{ id: 'platform', state: 'ready' }], ...fields })
const upload = (...runs) => ({
  nightly_health: { schema_version: 1, days: [{ date: '2026-12-01', latest_run_id: runs[0].run_id, runs }] }
})

describe('POST /test-execution/bulk with nightly gate results', () => {
  let server
  let stored

  beforeEach(async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    stored = {}
    const allow = (req, res, next) => next()
    const router = express.Router()
    registerQualityRoutes(router, {
      storage: {
        readFromStorage: async (key) => stored[key] ?? null,
        writeToStorage: async (key, data) => { stored[key] = data }
      },
      requireAuth: allow,
      requireAdmin: allow,
      requireScope: () => allow
    })
    const app = express().use(router)
    await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve) })
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await new Promise((resolve) => server.close(resolve))
  })

  const post = async (body) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/test-execution/bulk`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    })
    return { status: response.status, body: await response.json() }
  }

  it('stores valid gate results unchanged, without warnings', async () => {
    const body = upload(run('run-a', { quality_gates: [] }), run('run-b'))
    const response = await post(body)

    expect(response.status).toBe(200)
    expect(response.body).not.toHaveProperty('warnings')
    expect(stored[NIGHTLY_FILE]).toEqual(body.nightly_health)
    expect(console.warn).not.toHaveBeenCalled()
  })

  it('stores a run with malformed gate results without them, and says so', async () => {
    const response = await post(upload(run('run-a', { quality_gates: [{}] }), run('run-b', { quality_gates: [] })))

    expect(response.status).toBe(200)
    expect(response.body.stored).toEqual(['nightly_health'])
    expect(response.body.warnings).toEqual([expect.stringContaining('Run run-a was stored without')])
    expect(stored[NIGHTLY_FILE]).toEqual(upload(run('run-a'), run('run-b', { quality_gates: [] })).nightly_health)
    expect(console.warn).toHaveBeenCalledWith(expect.any(String), expect.stringContaining('run-a'))
  })

  it('refuses broken BVT data and stores nothing', async () => {
    const response = await post(upload(run('run-a', { quality_gates: [{}], components: null })))

    expect(response.status).toBe(400)
    expect(response.body.error).toMatch(/components must be an array/)
    expect(stored).toEqual({})
  })
})
