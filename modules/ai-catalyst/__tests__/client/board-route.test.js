import { describe, it, expect } from 'vitest'
import { isBoardRoute } from '../../client/board-route.js'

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
