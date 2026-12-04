import { describe, expect, it } from 'vitest'
import okrHubRoutes from '../../server/index.js'

var normalizeSupportCaseDataAsOf = okrHubRoutes.normalizeSupportCaseDataAsOf
var buildEditableStatusValue = okrHubRoutes.buildEditableStatusValue

describe('OKR Hub editable status data dates', function() {
  it('normalizes valid year-scoped quarter dates and null values', function() {
    expect(normalizeSupportCaseDataAsOf({
      2026: {
        Q1: '2026-04-01',
        Q2: '2026-07-01',
        Q3: '2026-10-01',
        Q4: null
      }
    })).toEqual({
      value: {
        2026: {
          Q1: '2026-04-01',
          Q2: '2026-07-01',
          Q3: '2026-10-01',
          Q4: null
        }
      }
    })
  })

  it('rejects invalid calendar dates, years, and quarter keys', function() {
    expect(normalizeSupportCaseDataAsOf({ 2026: { Q1: '2026-02-30' } }).error).toBe('Dates must be valid calendar dates')
    expect(normalizeSupportCaseDataAsOf({ FY26: { Q1: '2026-04-01' } }).error).toBe('Data-as-of years must use YYYY')
    expect(normalizeSupportCaseDataAsOf({ 2026: { Q5: '2026-04-01' } }).error).toBe('Data-as-of quarters must be Q1, Q2, Q3, or Q4')
  })

  it('preserves data dates when an older client saves entries only', function() {
    var existingDates = { 2026: { Q1: '2026-04-01', Q4: null } }
    expect(buildEditableStatusValue(
      { entries: { 'objective|Q1': { status: 'green', summary: 'On track' } } },
      { entries: {}, supportCaseDataAsOf: existingDates }
    )).toEqual({
      value: {
        entries: { 'objective|Q1': { status: 'green', summary: 'On track' } },
        supportCaseDataAsOf: existingDates
      }
    })
  })

  it('validates new data dates and rejects malformed entries', function() {
    expect(buildEditableStatusValue({
      entries: {},
      supportCaseDataAsOf: { 2026: { Q4: '2026-12-15' } }
    }, null)).toEqual({
      value: {
        entries: {},
        supportCaseDataAsOf: { 2026: { Q4: '2026-12-15' } }
      }
    })
    expect(buildEditableStatusValue({ entries: [] }, null).error).toBe('Invalid payload: requires entries object')
    expect(buildEditableStatusValue({ entries: {}, supportCaseDataAsOf: [] }, null).error).toBe('supportCaseDataAsOf must be an object keyed by year')
  })
})
