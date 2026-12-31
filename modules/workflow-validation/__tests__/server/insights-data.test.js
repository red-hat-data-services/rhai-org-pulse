import { describe, expect, it, vi } from 'vitest'
const { createInsightsData } = require('../../server/insights-data')

const CACHE_KEY = 'workflow-validation-report-cache/report.json'
const SEED_KEY = 'workflow-validation-report/report.json'
const oldGraph = { nodes: [{ id: 'customer:first', label: 'First customer' }], edges: [] }
const newGraph = { nodes: [{ id: 'customer:latest', label: 'Latest customer' }], edges: [] }

function publishedGraph(graph, etag = '"version-2"') {
  return new Response(
    `<script>const ignored = 42;</script>
     <script>const GRAPH_DATA = ${JSON.stringify(graph)};</script>`,
    { headers: { 'Content-Type': 'text/html; charset=utf-8', ETag: etag } }
  )
}

describe('Workflow Validation Insights data refresh', () => {
  it('coalesces cold requests and saves only the latest graph and its ETag', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(publishedGraph(newGraph))
    const writeToStorage = vi.fn()
    const data = createInsightsData({ fetchImpl, writeToStorage })

    expect(await Promise.all([data.getGraph(), data.getGraph()])).toEqual([newGraph, newGraph])
    expect(fetchImpl).toHaveBeenCalledExactlyOnceWith(
      'https://workflow-validation-insights-91b4f9.pages.redhat.com/',
      expect.objectContaining({ redirect: 'error', headers: { Accept: 'text/html' } })
    )
    expect(writeToStorage).toHaveBeenCalledExactlyOnceWith(CACHE_KEY, { graph: newGraph, etag: '"version-2"' })
  })

  it('keeps serving the saved copy during a refresh and returns the new graph when it finishes', async () => {
    const readFromStorage = vi.fn(async key => key === SEED_KEY ? { graph: oldGraph } : null)
    let finishFetch
    const fetchImpl = vi.fn(() => new Promise(resolve => { finishFetch = resolve }))
    const data = createInsightsData({ readFromStorage, fetchImpl })

    expect(await data.getGraph()).toEqual(oldGraph)
    const refresh = data.refresh()
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(1))
    finishFetch(publishedGraph(newGraph))
    await refresh
    expect(await data.getGraph()).toEqual(newGraph)
  })

  it('uses the stored ETag and skips rewriting an unchanged report', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response(null, { status: 304 }))
    const readFromStorage = vi.fn().mockResolvedValue({ graph: oldGraph, etag: '"version-1"' })
    const writeToStorage = vi.fn()
    const data = createInsightsData({ readFromStorage, writeToStorage, fetchImpl })

    await data.refresh()
    expect(await data.getGraph()).toEqual(oldGraph)
    expect(fetchImpl).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
      headers: { Accept: 'text/html', 'If-None-Match': '"version-1"' }
    }))
    expect(writeToStorage).not.toHaveBeenCalled()
  })

  it('retries persisting a fresh graph after a storage failure and an unchanged Pages response', async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(publishedGraph(newGraph))
      .mockResolvedValueOnce(new Response(null, { status: 304 }))
    const writeToStorage = vi.fn().mockRejectedValueOnce(new Error('Storage unavailable'))
    const data = createInsightsData({ writeToStorage, fetchImpl, logger: { warn: vi.fn() } })

    await expect(data.refresh()).rejects.toThrow('Storage unavailable')
    expect(await data.getGraph()).toEqual(newGraph)
    await data.refresh()
    expect(writeToStorage).toHaveBeenCalledTimes(2)
    expect(writeToStorage).toHaveBeenLastCalledWith(CACHE_KEY, { graph: newGraph, etag: '"version-2"' })
  })

  it('keeps a saved graph when the upstream response is invalid and retries after five minutes', async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(new Response('<h1>Sign in</h1>', { headers: { 'Content-Type': 'text/html' } }))
      .mockResolvedValueOnce(publishedGraph(newGraph))
    const readFromStorage = vi.fn().mockResolvedValue({ graph: oldGraph })
    const writeToStorage = vi.fn()
    let time = 0
    const data = createInsightsData({ readFromStorage, writeToStorage, fetchImpl, now: () => time, logger: { warn: vi.fn() } })

    await expect(data.refresh()).rejects.toThrow('does not contain a graph')
    expect(await data.getGraph()).toEqual(oldGraph)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(writeToStorage).not.toHaveBeenCalled()

    time += 5 * 60 * 1000
    expect(await data.getGraph()).toEqual(oldGraph)
    await data.refresh()
    expect(await data.getGraph()).toEqual(newGraph)
    expect(writeToStorage).toHaveBeenCalledTimes(1)
  })

  it('bounds the streamed response and keeps the stored graph even without a Content-Length header', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response(' '.repeat(5 * 1024 * 1024 + 1), {
      headers: { 'Content-Type': 'text/html' }
    }))
    const readFromStorage = vi.fn().mockResolvedValue({ graph: oldGraph })
    const writeToStorage = vi.fn()
    const data = createInsightsData({ readFromStorage, writeToStorage, fetchImpl, logger: { warn: vi.fn() } })

    await expect(data.refresh()).rejects.toThrow('exceeds the size limit')
    expect(await data.getGraph()).toEqual(oldGraph)
    expect(writeToStorage).not.toHaveBeenCalled()
  })
})
