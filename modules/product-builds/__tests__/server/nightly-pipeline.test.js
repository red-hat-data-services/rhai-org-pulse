import { afterEach, expect, it, vi } from 'vitest'

const register = require('../../server/nightly-pipeline')

afterEach(() => vi.unstubAllGlobals())

async function request(reply) {
  const routes = {}
  register({ get: (path, fn) => { routes[path] = fn } }, {
    secrets: { GITLAB_TOKEN: 'fixture' },
    resolveSecret: key => key === 'NIGHTLY_PIPELINE_SCHEDULE_ID' ? '4426146' : null,
  })
  vi.stubGlobal('fetch', async url => reply(url.split('/pipeline_schedules')[1]))
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn() }
  await routes['/nightly-pipelines']({ query: { limit: '1' } }, res)
  return res
}

it('keeps the latest run per channel and UTC day despite a removed schedule', async () => {
  const res = await request(path => {
    if (path.startsWith('?scope=active')) return Response.json([
      { id: 1, active: true, description: 'Nightly Builds: cpu [managed by gitlabform]', owner: 'hidden' },
      { id: 2, active: true, description: 'Nightly Builds: cuda' },
      { id: 3, active: true, description: 'Daily CVE Scan' },
      { id: 4, active: false, description: 'Nightly Builds: retired' },
      { id: 4426146, active: true, description: 'Custom schedule' },
    ])
    if (path.startsWith('/4426146/pipelines')) return new Response('Pipeline Schedule Not Found', { status: 404 })
    expect(path).toMatch(/^\/[12]\/pipelines/)
    const id = Number(path.split('/')[1])
    return Response.json([1, 2].map(hour => ({
      id: id * 10 + hour, created_at: `2026-12-19T0${hour}:00:00Z`, status: 'failed',
    })))
  })
  const data = res.json.mock.calls[0][0]
  expect(data.schedules.map(s => s.channel)).toEqual(['cpu', 'cuda'])
  expect(data.pipelines.map(p => p.id)).toEqual([12, 22])
  expect(JSON.stringify(data)).not.toContain('hidden')
})

it('reports missing schedules and preserves GitLab authorization errors', async () => {
  const empty = await request(() => Response.json([]))
  expect(empty.status).toHaveBeenCalledWith(503)
  const denied = await request(() => new Response('Denied', { status: 403 }))
  expect(denied.status).toHaveBeenCalledWith(403)
})

it('keeps the newest running pipeline when history exceeds one page', async () => {
  const runs = Array.from({ length: 101 }, (_, i) => ({
    id: i + 1,
    created_at: new Date(Date.UTC(2026, 0, i + 1)).toISOString(),
    status: i === 100 ? 'running' : 'success',
  }))
  const res = await request(path => {
    if (path.startsWith('?')) return Response.json([{ id: 1, active: true, description: 'Nightly Builds: cpu' }])
    const params = new URLSearchParams(path.split('?')[1])
    const ordered = params.get('sort') === 'desc' ? [...runs].reverse() : runs
    return Response.json(ordered.slice(0, 100))
  })
  expect(res.json.mock.calls[0][0].pipelines).toEqual([expect.objectContaining({ id: 101, status: 'running' })])
})
