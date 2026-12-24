import { describe, it, expect } from 'vitest'
import { showcasePermalink } from '../../client/url-guards.js'

const PERMALINK = 'https://showcase.redhataicatalyst.com/p/'

describe('showcasePermalink', () => {
  it('links safe single-segment slugs, exact case preserved', () => {
    expect(showcasePermalink('kagenti')).toBe(`${PERMALINK}kagenti`)
    expect(showcasePermalink('demo_v2')).toBe(`${PERMALINK}demo_v2`)
    expect(showcasePermalink('Demo_v2')).toBe(`${PERMALINK}Demo_v2`)
    expect(showcasePermalink('A-b_C-9')).toBe(`${PERMALINK}A-b_C-9`)
  })

  it('rejects non-string types', () => {
    for (const value of [null, undefined, 42, true, {}, ['demo_v2']]) {
      expect(showcasePermalink(value)).toBeNull()
    }
  })

  it('rejects whitespace anywhere, including a terminal newline', () => {
    for (const value of [' demo_v2', 'demo_v2 ', 'demo_v2\n', 'demo\n_v2', 'demo\tv2', 'demo v2']) {
      expect(showcasePermalink(value)).toBeNull()
    }
  })

  it('rejects URL syntax and path traversal', () => {
    for (const value of [
      '',
      'https://evil.test/p/demo_v2',
      'demo_v2?x=1',
      'demo_v2#f',
      'demo%20v2',
      'a/b',
      '../demo_v2',
      '..%2F..',
      'a:b',
      'demo_v2;rm',
    ]) {
      expect(showcasePermalink(value)).toBeNull()
    }
  })
})
