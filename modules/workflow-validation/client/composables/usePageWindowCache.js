import { pageWindowOffsets } from '../../lib/page-window'
import { usePagePrefetch } from './usePagePrefetch'

/** Cache one filter scope and the server's bounded page window for each list. */
export function usePageWindowCache(readWindow) {
  let scope
  let version
  let expiresAt = 0
  const background = usePagePrefetch()
  const pages = new Map()

  function reset() {
    background.stop()
    pages.clear()
    scope = undefined
    version = undefined
    expiresAt = 0
  }

  function pageKey(bucket, cursor) {
    return JSON.stringify([bucket, cursor || ''])
  }

  function get(key, bucket, cursor) {
    if (scope === key && Date.now() < expiresAt) return pages.get(pageKey(bucket, cursor))?.data
  }

  function accept(key, query, data, offset) {
    if (scope !== key || data.cacheVersion !== version) reset()
    if (!data.cacheMs || data.cacheVersion == null) return
    scope = key
    version = data.cacheVersion
    expiresAt = Date.now() + data.cacheMs
    pages.set(pageKey(query.bucket, query.cursor), { data, offset })
  }

  function covers(query, offset, buckets) {
    const available = new Set([...pages.values()].map(({ data, offset: position }) => JSON.stringify([data.bucket, position])))
    return Object.entries(buckets).every(([bucket, { count }]) => count == null ||
      pageWindowOffsets(bucket === query.bucket ? offset : 0, query.size, count)
        .every(position => available.has(JSON.stringify([bucket, position]))))
  }

  function warm(key, query, offset, data) {
    if (scope !== key || Date.now() >= expiresAt || !data.buckets) return
    const target = pageKey(query.bucket, query.cursor)
    if (background.current(target)) return
    background.stop()
    if (covers(query, offset, data.buckets)) return
    const snapshot = version
    void background.start(target, async signal => {
      if (signal.aborted) return
      const { views, issues, cacheMs, cacheVersion, ...shared } = await readWindow({ ...query, includeAdjacent: true }, { signal })
      if (signal.aborted || snapshot !== version || cacheVersion !== snapshot || !cacheMs || !views?.length) return
      const next = new Map()
      for (const { pages: neighbors, ...view } of views) {
        for (const { cursor, nextCursor, offset: position, issues: keys } of neighbors) {
          const bugs = keys.map(issue => issues[issue])
          if (bugs.some(issue => !issue)) return
          const page = { ...shared, ...view, cacheMs, cacheVersion, bugs, nextCursor }
          next.set(pageKey(view.bucket, cursor), { data: page, offset: position })
        }
      }
      pages.clear()
      for (const [key, value] of next) pages.set(key, value)
      expiresAt = Date.now() + cacheMs
    }).catch(() => { /* A cache miss still uses the normal page request. */ })
  }

  return { get, accept, warm, reset }
}
