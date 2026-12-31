/** Coordinate one background page request, with cancellation when its scope changes. */
export function usePagePrefetch() {
  let pending = null

  function stop() {
    pending?.controller.abort()
    pending = null
  }

  function start(key, read) {
    stop()
    const controller = new AbortController()
    const job = { key, controller, promise: null }
    pending = job
    job.promise = Promise.resolve().then(() => read(controller.signal))
      .finally(() => { if (pending === job) pending = null })
    return job.promise
  }

  return { start, stop, busy: () => pending !== null, current: key => pending && pending.key === key ? pending.promise : null }
}
