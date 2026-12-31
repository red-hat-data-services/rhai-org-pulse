import { describe, expect, it, vi } from 'vitest'
const { registerInsightsReport } = require('../../server/insights-report')

function mount(options = {}) {
  const router = { get: vi.fn() }
  const requireAuth = vi.fn()
  registerInsightsReport(router, {
    requireAuth,
    readFromStorage: vi.fn().mockResolvedValue(null),
    fetchImpl: vi.fn().mockRejectedValue(new Error('Pages unavailable')),
    logger: { warn: vi.fn() },
    ...options
  })
  const [path, auth, handle] = router.get.mock.calls[0]
  expect(path).toBe('/insights-report')
  expect(auth).toBe(requireAuth)
  const res = { set: vi.fn(), status: vi.fn().mockReturnThis(), type: vi.fn().mockReturnThis(), send: vi.fn() }
  return { handle, res }
}

describe('Workflow Validation Insights report', () => {
  it('renders the original report with local graph data in a sandbox with no dashboard-origin privileges', async () => {
    const graph = { nodes: [{ label: 'Customer <example>' }], edges: [] }
    const readFromStorage = vi.fn(async key => key === 'workflow-validation-report/report.json' ? { graph } : null)
    const { handle, res } = mount({ readFromStorage })
    await handle({}, res)
    expect(readFromStorage).toHaveBeenCalledWith('workflow-validation-report/report.json')
    const policy = res.set.mock.calls.find(([header]) => header === 'Content-Security-Policy')[1]
    expect(policy).toContain("frame-ancestors 'self'")
    expect(policy).toContain('sandbox allow-scripts')
    expect(policy).not.toContain('allow-same-origin')
    const nonce = policy.match(/script-src 'nonce-([^']+)'/)[1]
    expect(res.set).toHaveBeenCalledWith('Cache-Control', 'private, no-store')
    const html = res.send.mock.calls[0][0]
    expect(html.split(`<script nonce="${nonce}">`)).toHaveLength(4)
    expect(html).toContain('Customer Workflow Validation')
    expect(html).toContain('<style id="org-pulse-theme">')
    expect(html).toContain('const GRAPH_DATA = {"nodes":[{"label":"Customer \\u003cexample\\u003e"}],"edges":[]};')
    expect(html).not.toContain('__WORKFLOW_VALIDATION_INSIGHTS_DATA__')
  })

  it('shows an unavailable message when the graph is missing', async () => {
    const { handle, res } = mount()
    await handle({}, res)
    expect(res.status).toHaveBeenCalledWith(503)
    expect(res.send).toHaveBeenCalledWith(expect.stringContaining('temporarily unavailable'))
  })

  it('registers the hourly background refresh and keeps live data out of demo mode', async () => {
    const registerRefresh = vi.fn()
    const fetchImpl = vi.fn()
    mount({ registerRefresh })
    expect(registerRefresh).toHaveBeenCalledWith('insights-report', expect.objectContaining({
      cadence: '1h',
      handler: expect.any(Function)
    }))

    registerRefresh.mockClear()
    const { handle, res } = mount({ registerRefresh, fetchImpl, demoMode: true })
    await handle({}, res)
    expect(res.status).toHaveBeenCalledWith(503)
    expect(registerRefresh).not.toHaveBeenCalled()
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})
