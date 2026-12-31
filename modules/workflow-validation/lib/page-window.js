export const PAGE_PREFETCH_DEPTH = 3

/** Return complete page offsets around the current page, within the result set. */
export function pageWindowOffsets(offset, size, total) {
  const start = Math.max(0, offset - PAGE_PREFETCH_DEPTH * size)
  const end = Math.min(Math.max(1, total), offset + PAGE_PREFETCH_DEPTH * size + 1)
  const offsets = []
  for (let next = start; next < end; next += size) offsets.push(next)
  return offsets
}
