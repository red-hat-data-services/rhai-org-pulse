const day = 86400000
const utcDay = date => Math.floor(new Date(date).getTime() / day)
export const age = (date, now) => utcDay(now) - utcDay(date)
export const dateLabel = (date, year = true) => new Date(date).toLocaleDateString('en-US', {
  timeZone: 'UTC', month: 'short', day: 'numeric', year: year ? 'numeric' : undefined,
})

export function summarize(component, channel, now) {
  const history = component.releases.filter(r => Date.parse(r.date) <= now)
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
  const selected = history.filter(r => channel === 'All' ||
    (channel === 'Stable' ? r.kind === 'Stable' : r.kind !== 'Stable'))
  if (!selected.length) return null
  // Count a batch of maintenance releases on one UTC day as a single release day.
  const days = [...new Set(selected.map(r => utcDay(r.date)))]
  const gaps = days.slice(1, 11).map((day, i) => days[i] - day).sort((a, b) => a - b)
  const mid = Math.floor(gaps.length / 2)
  const cadence = gaps.length ? (gaps[mid] + gaps[Math.floor((gaps.length - 1) / 2)]) / 2 : null
  const estimate = gaps.length >= 3 ? (days[0] + Math.round(cadence)) * day : null
  return { ...component, history, selected, channel, estimate, gapCount: gaps.length,
    latest: selected[0], previous: selected[1],
    days: age(selected[0].date, now), cadence }
}

export function monthlyActivity(rows, now) {
  const today = new Date(now)
  const months = Array.from({ length: 12 }, (_, i) => {
    const date = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + i - 11, 1))
    const label = date.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' })
    return { label, key: date.toISOString().slice(0, 7), stable: 0, preview: 0 }
  })
  for (const { selected } of rows) {
    for (const r of selected) {
      const month = months.find(m => m.key === new Date(r.date).toISOString().slice(0, 7))
      if (month) month[r.kind === 'Stable' ? 'stable' : 'preview']++
    }
  }
  return months
}
