// Run before Core chooses Catalog for old Scout bookmarks.
function normalizeLegacyBookmark() {
  const { hash } = window.location
  const separator = hash.indexOf('?')
  if (!hash.startsWith('#/') || separator < 0) return
  const parts = hash.slice(2, separator).split('/').filter(Boolean)
  if (parts.length !== 1) return
  try {
    if (decodeURIComponent(parts[0]) !== 'ai-catalyst') return
  } catch { return }
  const query = hash.slice(separator)
  // Core's parseHash keeps the last value of a repeated parameter.
  const month = new URLSearchParams(query).getAll('month').at(-1)
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month || '')) return
  // Core splits the hash on every '?', so a literal '?' inside a param value
  // would cut the query and dispatch the wrong month. Escape only that raw
  // character on the rewrite; existing %3F escapes are left untouched.
  const encoded = `?${query.slice(1).replaceAll('?', '%3F')}`
  history.replaceState(history.state, '', `#/ai-catalyst/board${encoded}`)
}

normalizeLegacyBookmark()
window.addEventListener('hashchange', normalizeLegacyBookmark)
window.addEventListener('popstate', normalizeLegacyBookmark)
