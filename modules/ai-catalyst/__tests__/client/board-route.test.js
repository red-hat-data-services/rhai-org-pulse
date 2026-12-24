import { describe, it, expect } from 'vitest'
import { isBoardRoute } from '../../client/board-route.js'
import manifest from '../../module.json'

function setHash(hash) {
  window.location.hash = hash
  // jsdom does not fire hashchange on assignment.
  window.dispatchEvent(new HashChangeEvent('hashchange'))
}

describe('isBoardRoute', () => {
  it('treats the bare module route as the default catalog view', () => {
    setHash('#/ai-catalyst')
    expect(isBoardRoute('board')).toBe(false)
    expect(isBoardRoute('catalog')).toBe(true)
    expect(isBoardRoute('report')).toBe(false)
  })

  it('resolves the bare module route to the default declared in module.json', () => {
    const defaults = manifest.client.navItems.filter(item => item.default)
    expect(defaults).toHaveLength(1)
    setHash('#/ai-catalyst')
    expect(isBoardRoute(defaults[0].id)).toBe(true)
    for (const item of manifest.client.navItems) {
      if (!item.default) expect(isBoardRoute(item.id)).toBe(false)
    }
  })

  it('matches explicit view segments, including legacy double-slash links', () => {
    setHash('#/ai-catalyst/board?month=2026-09')
    expect(isBoardRoute('board')).toBe(true)
    expect(isBoardRoute('catalog')).toBe(false)

    setHash('#/ai-catalyst//board')
    expect(isBoardRoute('board')).toBe(true)

    setHash('#/ai%2Dcatalyst/report')
    expect(isBoardRoute('report')).toBe(true)
  })

  it('ignores other modules and the empty hash', () => {
    setHash('#/ai-impact')
    expect(isBoardRoute('board')).toBe(false)
    expect(isBoardRoute('catalog')).toBe(false)

    setHash('#/')
    expect(isBoardRoute('board')).toBe(false)
  })
})
