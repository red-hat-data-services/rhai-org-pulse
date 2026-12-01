export function isBoardRoute(view) {
  const hash = window.location.hash
  if (!hash) return true
  // Match the shell's decoded path segments, including the default board view.
  const [module, activeView = 'board'] = hash.slice(2).split('?')[0]
    .split('/').map(decodeURIComponent).filter(Boolean)
  return module === 'ai-catalyst' && activeView === view
}
