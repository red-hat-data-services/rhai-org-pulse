import { describe, expect, it } from 'vitest'

const { selectReleaseDefault } = require('../../server/release-default')

const release = (id, ga, state = 'active') => ({ id, state, milestones: { ga } })

describe('Workflow Validation release default', () => {
  it('selects the closest upcoming GA and switches after the UTC GA day', () => {
    const registry = { releases: [
      release('rhoai-3.5', '2026-10-07', 'archived'),
      release('rhoai-3.6', '2026-12-02'),
      release('rhoai-3.9', '2027-01-01', 'archived'),
      release('rhoai-3.8', '2027-05-26'),
      release('rhoai-3.7', '2027-02-17'),
      release('rhoai-3.7-ea.1', '2027-01-04'),
      release('rhoai-3.7-ea.2', '2027-01-27'),
      release('rhoai-3.7.1', '2027-03-15'),
      release('rhel-10.2', '2027-02-12')
    ] }
    expect(selectReleaseDefault(registry, new Date('2026-12-02T23:59:59Z'))).toEqual({
      family: '3.6', gaDate: '2026-12-02', switchDate: '2026-10-08'
    })
    expect(selectReleaseDefault(registry, new Date('2026-12-03T00:00:00Z'))).toEqual({
      family: '3.7', gaDate: '2027-02-17', switchDate: '2026-12-03'
    })
    expect(selectReleaseDefault(registry, new Date('2027-02-18')).family).toBe('3.8')
    expect(selectReleaseDefault(registry, new Date('2027-05-27'))).toBeNull()
  })

  it('returns no default without an eligible primary RHOAI GA date', () => {
    const now = new Date('2027-02-09')
    expect(selectReleaseDefault(undefined, now)).toBeNull()
    expect(selectReleaseDefault({ releases: {} }, now)).toBeNull()
    expect(selectReleaseDefault({ releases: [
      release('rhoai-3.6', null), release('rhoai-3.5', '2026-02-31'), release('rhoai-3.7', '2027-02-08')
    ] }, now)).toBeNull()
  })
})
