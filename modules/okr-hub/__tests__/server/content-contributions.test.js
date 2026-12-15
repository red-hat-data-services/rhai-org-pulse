import { describe, expect, it } from 'vitest'
import okrHubRoutes from '../../server/index.js'

describe('content contributions fallback', function() {
  it('preserves the Q3 2026 completion snapshot', function() {
    var data = okrHubRoutes.getSampleContentData()
    var q3 = data.quarters.find(function(quarter) { return quarter.label === 'Q3 2026' })

    expect(data.quarters.map(function(quarter) { return quarter.targetDate })).toEqual([
      '12/31/2026',
      '12/31/2026',
      '12/31/2026',
      '12/31/2026'
    ])
    expect(q3.total).toEqual({ associates: 531, completed: 154, pct: 29, performance: 'Behind (21% to go)', endQPct: 29 })
    expect(data.overall).toEqual({ associates: 520, completed: 154, pct: 30 })
    expect(q3.teams.map(function(team) {
      return {
        name: team.name,
        associates: team.associates,
        completed: team.completed,
        pct: team.pct,
        performance: team.performance
      }
    })).toEqual([
      { name: "Steven's Directs", associates: 14, completed: 1, pct: 7, performance: 'Behind (43% to go)' },
      { name: 'Cat Agentics & AI Eng Tooling', associates: 58, completed: 30, pct: 52, performance: 'On Track' },
      { name: 'Sherard AI Platform', associates: 192, completed: 40, pct: 21, performance: 'Behind (29% to go)' },
      { name: 'Taneem Inf Engineering', associates: 59, completed: 27, pct: 45, performance: 'Behind (5% to go)' },
      { name: 'Kai AI Innovation', associates: 13, completed: 2, pct: 15, performance: 'Behind (35% to go)' },
      { name: 'Tom AIPCC', associates: 147, completed: 32, pct: 22, performance: 'Behind (28% to go)' },
      { name: 'Monica watsonx', associates: 48, completed: 22, pct: 46, performance: 'Behind (4% to go)' }
    ])
  })

  it('returns the exact Q4 2026 completion snapshot', function() {
    var data = okrHubRoutes.getSampleContentData()
    var q4 = data.quarters.find(function(quarter) { return quarter.label === 'Q4 2026' })

    expect(q4.teams.map(function(team) {
      return {
        name: team.name,
        associates: team.associates,
        completed: team.completed,
        pct: team.pct,
        status: team.status,
        performance: team.performance
      }
    })).toEqual([
      { name: "Steven's Directs", associates: 12, completed: 2, pct: 17, status: 'Started', performance: 'Behind (33% to go)' },
      { name: 'Cat Agentics & AI Eng Tooling', associates: 56, completed: 31, pct: 55, status: 'In Progress', performance: 'On Track' },
      { name: 'Sherard AI Platform', associates: 183, completed: 26, pct: 14, status: 'Started', performance: 'Behind (36% to go)' },
      { name: 'Taneem Inf Engineering', associates: 70, completed: 36, pct: 51, status: 'In Progress', performance: 'On Track' },
      { name: 'Mustafa AI Innovation', associates: 5, completed: 0, pct: 0, status: 'Not Started', performance: 'Behind (50% to go)' },
      { name: 'Tom AIPCC', associates: 148, completed: 35, pct: 24, status: 'Started', performance: 'Behind (26% to go)' },
      { name: 'Monica watsonx', associates: 46, completed: 24, pct: 52, status: 'In Progress', performance: 'On Track' }
    ])
    expect(q4.total).toEqual({ associates: 520, completed: 154, pct: 30, status: 'Started', performance: 'Behind (20% to go)', endQPct: 30 })
  })
})

describe('technical visibility fallback', function() {
  it('includes Q4 2026 weekly post counts through December 11', function() {
    var data = okrHubRoutes.getSampleTechVisData()
    var q4 = data.quarters.find(function(quarter) { return quarter.label === 'Q4 2026' })

    expect(q4.weeks).toEqual([
      { weekOf: '2026-10-02', count: 2, met: false },
      { weekOf: '2026-10-09', count: 2, met: false },
      { weekOf: '2026-10-16', count: 3, met: false },
      { weekOf: '2026-10-23', count: 1, met: false },
      { weekOf: '2026-10-30', count: 0, met: false },
      { weekOf: '2026-11-06', count: 4, met: false },
      { weekOf: '2026-11-13', count: 1, met: false },
      { weekOf: '2026-11-20', count: 3, met: false },
      { weekOf: '2026-11-27', count: 1, met: false },
      { weekOf: '2026-12-04', count: 1, met: false },
      { weekOf: '2026-12-11', count: 4, met: false }
    ])
    expect(q4).toMatchObject({ weeksMet: 0, totalWeeks: 11, pct: 0 })
    expect(q4.weeks.reduce(function(total, week) { return total + week.count }, 0)).toBe(22)
    expect(data.overall).toEqual({ weeksMet: 9, totalWeeks: 48, pct: 19 })
  })
})
