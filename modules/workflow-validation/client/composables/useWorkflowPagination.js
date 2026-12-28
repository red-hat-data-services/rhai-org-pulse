import { computed, ref, shallowRef, toValue, watch } from 'vue'

export const WORKFLOW_PAGE_SIZE = 20

function pageRange(offset, count, total, previousCursor, nextCursor) {
  return { start: count ? offset + 1 : 0, end: count ? offset + count : 0, total, previousCursor, nextCursor }
}

/** Adapt APIs that return the next offset as a cursor. */
export function offsetPagination(cursor, count, total, size, nextCursor) {
  const offset = Math.max(0, Number.parseInt(cursor, 10) || 0)
  const previousCursor = offset > 0 ? String(count ? Math.max(0, offset - size) : 0) : null
  return pageRange(offset, count, total, previousCursor, nextCursor ?? null)
}

/** Keep a previous-page trail for APIs that only return a next cursor. */
export function useCursorPagination() {
  const first = { cursor: '', offset: 0, previous: null }
  let current = first
  const page = shallowRef(pageRange(0, 0, 0, null, null))

  function accept(request, count, total, nextCursor) {
    current = request
    page.value = pageRange(request.offset, count, total, request.previous?.cursor ?? null, nextCursor ?? null)
  }

  function next() {
    if (page.value.nextCursor == null) return null
    return { cursor: page.value.nextCursor, offset: page.value.end || current.offset, previous: current }
  }

  function reset() {
    accept(first, 0, 0, null)
  }

  return { page, accept, reset, next, previous: () => current.previous, current: () => current }
}

/** Page a complete, already filtered and sorted result without changing its source. */
export function useListPagination(items, resetOn = []) {
  const offset = ref(0)
  const total = computed(() => toValue(items).length)
  const lastOffset = computed(() => Math.floor(Math.max(0, total.value - 1) / WORKFLOW_PAGE_SIZE) * WORKFLOW_PAGE_SIZE)
  const rows = computed(() => toValue(items).slice(offset.value, offset.value + WORKFLOW_PAGE_SIZE))
  const page = computed(() => {
    const nextOffset = offset.value + WORKFLOW_PAGE_SIZE
    return offsetPagination(offset.value, rows.value.length, total.value, WORKFLOW_PAGE_SIZE, nextOffset < total.value ? String(nextOffset) : null)
  })

  function goTo(cursor) {
    offset.value = Math.min(Math.max(0, Number.parseInt(cursor, 10) || 0), lastOffset.value)
  }

  watch(lastOffset, () => goTo(offset.value), { flush: 'sync' })
  if (resetOn.length) watch(resetOn, () => goTo(0), { flush: 'sync' })

  return { rows, page, goTo }
}
