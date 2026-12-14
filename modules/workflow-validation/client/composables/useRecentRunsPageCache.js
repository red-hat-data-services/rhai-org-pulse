import { RECENT_RUNS_PAGE_SIZE } from './useWorkflowValidation'

const ADJACENT_PAGE_COUNT = 3

function validPage(data) {
  return Array.isArray(data?.rows) && data.rows.length <= RECENT_RUNS_PAGE_SIZE
    && Number.isInteger(data.start) && Number.isInteger(data.end)
    && [data.nextCursor, data.previousCursor].every(cursor => cursor === null || typeof cursor === 'string')
}

/** Keep the pages linked to the visible page for one set of filters and sorting. */
export function useRecentRunsPageCache(getRecentRuns) {
  let byCursor
  let visible
  let pending
  const incompatibleCursors = new Set()

  function get(cursor) {
    return byCursor?.get(cursor)
  }

  function link(before, after) {
    if (before.end + 1 !== after.start) return
    // Each direction has a different cursor for the same page.
    if (before.nextCursor && (after.rows.length === RECENT_RUNS_PAGE_SIZE || after.end === after.total)) {
      byCursor.set(before.nextCursor, after)
    }
    if (after.previousCursor && (before.rows.length === RECENT_RUNS_PAGE_SIZE || before.start === 1)) {
      byCursor.set(after.previousCursor, before)
    }
  }

  function saveWindow(page, cursor, adjacentPages) {
    incompatibleCursors.clear()
    if (!Array.isArray(adjacentPages) || adjacentPages.length > 2 * ADJACENT_PAGE_COUNT || !adjacentPages.every(validPage)) {
      byCursor = null
      return
    }
    const shared = { total: page.total, options: page.options, summary: page.summary,
      bugFilterIncomplete: page.bugFilterIncomplete, snapshot: page.snapshot }
    const pages = [page, ...adjacentPages.map(neighbor => ({ ...shared, ...neighbor }))].sort((a, b) => a.start - b.start)
    byCursor = new Map([[cursor, page]])
    for (let index = 1; index < pages.length; index++) link(pages[index - 1], pages[index])
  }

  /** Walk the same cursors used by the navigation controls and locate the first missing page. */
  function nearby(page, direction) {
    const saved = []
    for (let depth = 0; depth < ADJACENT_PAGE_COUNT && page[direction]; depth++) {
      const cursor = page[direction]
      const neighbor = get(cursor)
      if (!neighbor) return { saved, missing: { cursor, anchor: page, direction } }
      saved.push(neighbor)
      page = neighbor
    }
    return { saved }
  }

  function show(page) {
    visible = page
    if (!byCursor) return
    const retained = new Set([page, ...nearby(page, 'nextCursor').saved, ...nearby(page, 'previousCursor').saved])
    for (const [cursor, saved] of byCursor) {
      if (!retained.has(saved)) byCursor.delete(cursor)
    }
  }

  async function read(query, { refresh, signal, includeAdjacent = false }) {
    const { datePreset: _preset, bugsOnly, suiteRunsOnly, ...params } = query
    const data = await getRecentRuns({ ...params, ...(bugsOnly ? { bugsOnly: true } : {}),
      ...(suiteRunsOnly ? { suiteRunsOnly: true } : {}), ...(refresh ? { refresh: true } : {}),
      ...(includeAdjacent ? { includeAdjacent: true, adjacentPageCount: ADJACENT_PAGE_COUNT } : {}) }, { signal })
    if (!validPage(data) || !Number.isInteger(data.total)
      || !Array.isArray(data.options?.versions) || !Array.isArray(data.options?.suites)) {
      throw new Error('The run service returned an invalid page. Please retry.')
    }
    const { adjacentPages, pageCacheMs: _backendCacheLifetime, ...page } = data
    return { page, adjacentPages }
  }

  function prefetch(query) {
    if (pending || !byCursor || !visible?.snapshot) return
    const target = [nearby(visible, 'nextCursor').missing, nearby(visible, 'previousCursor').missing]
      .find(edge => edge && !incompatibleCursors.has(edge.cursor))
    if (!target) return
    const controller = new AbortController()
    const job = { controller, cursor: target.cursor, promise: null }
    pending = job
    function rejectEdge() {
      incompatibleCursors.add(job.cursor)
      return true
    }
    job.promise = read({ ...query, cursor: job.cursor }, { signal: controller.signal })
      .then(({ page }) => {
        if (controller.signal.aborted) return false
        const forward = target.direction === 'nextCursor'
        const joinsAnchor = forward ? target.anchor.end + 1 === page.start : page.end + 1 === target.anchor.start
        if (page.snapshot !== target.anchor.snapshot || !joinsAnchor) return rejectEdge()
        byCursor.set(job.cursor, page)
        if (forward) link(target.anchor, page)
        else link(page, target.anchor)
        show(visible)
        return Boolean(get(job.cursor))
      }, error => !controller.signal.aborted && error.data?.code === 'STALE_CURSOR' ? rejectEdge() : false)
      .finally(() => { if (pending === job) pending = null })
    return job.promise
  }

  function stopPrefetch() {
    pending?.controller.abort()
    pending = null
  }

  async function load(query, { refresh, paginate, signal }) {
    if (paginate && pending?.cursor === query.cursor) {
      await pending.promise
      if (signal.aborted) return
      const prefetched = get(query.cursor)
      if (prefetched) return prefetched
    }
    stopPrefetch()
    const { page, adjacentPages } = await read(query, { refresh, signal, includeAdjacent: true })
    if (!signal.aborted) saveWindow(page, query.cursor, adjacentPages)
    return page
  }

  function reset() {
    stopPrefetch()
    incompatibleCursors.clear()
    byCursor = null
    visible = null
  }

  return { get, load, prefetch, reset, show }
}
