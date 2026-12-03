import { describe, it, expect } from 'vitest'
import {
  partitionFpdorItemsForDisplay,
  sortFpdorItemsByImportance,
  fpdorItemDisplayGroup,
  FPDOR_IMPORTANCE_ORDER
} from '../../../client/plan/utils/fpdor-display.js'

describe('fpdor-display', function() {
  it('orders failed items by descending importance (critical before soft)', function() {
    var items = [
      { name: 'PM', pass: false },
      { name: 'Fix Version', pass: false },
      { name: 'Feature Human Signoff', pass: false }
    ]
    var failed = partitionFpdorItemsForDisplay(items).failed
    expect(failed.map(function(i) { return i.name })).toEqual([
      'Fix Version',
      'PM',
      'Feature Human Signoff'
    ])
  })

  it('partitions failed, not-applicable, and passed', function() {
    var items = [
      { name: 'PM', pass: false },
      { name: 'Feature Human Signoff', pass: true, state: 'not-applicable' },
      { name: 'Target Version', pass: true, state: 'passed' },
      { name: 'Fix Version', pass: false }
    ]
    var groups = partitionFpdorItemsForDisplay(items)
    expect(groups.failed.map(function(i) { return i.name })).toEqual(['Fix Version', 'PM'])
    expect(groups.notApplicable.map(function(i) { return i.name })).toEqual(['Feature Human Signoff'])
    expect(groups.passed.map(function(i) { return i.name })).toEqual(['Target Version'])
  })

  it('covers all 7 checklist names in importance order', function() {
    expect(FPDOR_IMPORTANCE_ORDER).toHaveLength(7)
  })

  it('classifies display groups', function() {
    expect(fpdorItemDisplayGroup({ pass: false })).toBe('failed')
    expect(fpdorItemDisplayGroup({ pass: true, state: 'not-applicable' })).toBe('notApplicable')
    expect(fpdorItemDisplayGroup({ pass: true, state: 'passed' })).toBe('passed')
  })

  it('sortFpdorItemsByImportance is stable within list', function() {
    var sorted = sortFpdorItemsByImportance([
      { name: 'Feature Human Signoff' },
      { name: 'Fix Version' },
      { name: 'PM' }
    ])
    expect(sorted.map(function(i) { return i.name })).toEqual([
      'Fix Version',
      'PM',
      'Feature Human Signoff'
    ])
  })
})
