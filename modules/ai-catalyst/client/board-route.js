export function isBoardRoute(view) {
  const hash = window.location.hash
  if (!hash) return true
  // Match the shell's decoded path segments; the bare module route resolves
  // to the default catalog view, not to the board.
  const [module, activeView = 'catalog'] = hash.slice(2).split('?')[0]
    .split('/').map(decodeURIComponent).filter(Boolean)
  return module === 'ai-catalyst' && activeView === view
}

export function saveBoardMonth(nav, month, { push = true } = {}) {
  if (nav.params.value.month === month) return
  const [path, query] = window.location.hash.split('?')
  if (query) {
    // Core reads with URLSearchParams but its writer expects valid URI escapes.
    const normalized = [...new URLSearchParams(query)]
      .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`).join('&')
    if (normalized !== query) history.replaceState(history.state, '', `${path}?${normalized}`)
  }
  nav.updateParams?.({ month }, { push })
}
