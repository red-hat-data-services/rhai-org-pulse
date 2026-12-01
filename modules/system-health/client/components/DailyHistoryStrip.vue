<script setup>
import { computed } from 'vue'

const props = defineProps({
  dailyStatus: { type: Array, default: () => [] },
  suite: { type: String, default: 'all' }
})

function getSuiteData(dayEntry) {
  if (!dayEntry) return null

  if (props.suite === 'all') {
    const odhJobs = dayEntry.odh?.totalJobs || 0
    const rhoaiJobs = dayEntry.rhoai?.totalJobs || 0
    const totalJobs = odhJobs + rhoaiJobs
    if (totalJobs === 0) return null
    const passedJobs = (dayEntry.odh?.passedJobs || 0) + (dayEntry.rhoai?.passedJobs || 0)
    return { totalJobs, passedJobs, passRate: passedJobs / totalJobs }
  }

  const suiteData = dayEntry[props.suite]
  if (!suiteData || !suiteData.totalJobs) return null
  return {
    totalJobs: suiteData.totalJobs,
    passedJobs: suiteData.passedJobs,
    passRate: suiteData.passRate ?? suiteData.passedJobs / suiteData.totalJobs
  }
}

function classifyOutcome(data) {
  if (!data) return 'no-run'
  if (data.passRate >= 0.7) return 'success'
  if (data.passRate >= 0.5) return 'mixed'
  return 'unsuccessful'
}

const dailyHistory = computed(() => {
  if (!props.dailyStatus?.length) return []

  const sorted = [...props.dailyStatus].sort(
    (a, b) => new Date(a.date) - new Date(b.date)
  )
  const dateMap = new Map(sorted.map(d => [d.date, d]))

  const startDate = new Date(sorted[0].date + 'T00:00:00')
  const endDate = new Date(sorted[sorted.length - 1].date + 'T00:00:00')

  const days = []
  const current = new Date(startDate)
  while (current <= endDate) {
    const dateStr = current.toISOString().slice(0, 10)
    const dayEntry = dateMap.get(dateStr)
    const data = getSuiteData(dayEntry)
    const outcome = classifyOutcome(data)
    days.push({
      date: dateStr,
      outcome,
      passRate: data?.passRate ?? null,
      totalJobs: data?.totalJobs ?? 0,
      passedJobs: data?.passedJobs ?? 0
    })
    current.setDate(current.getDate() + 1)
  }

  return days
})

const summaryCounts = computed(() => {
  const counts = { success: 0, mixed: 0, unsuccessful: 0, 'no-run': 0 }
  for (const day of dailyHistory.value) {
    counts[day.outcome]++
  }
  return counts
})

const windowLabel = computed(() => {
  const days = dailyHistory.value
  if (!days.length) return ''
  const fmt = { month: 'short', day: 'numeric' }
  const start = new Date(days[0].date + 'T00:00:00')
  const end = new Date(days[days.length - 1].date + 'T00:00:00')
  return `${start.toLocaleDateString('en-US', fmt)} – ${end.toLocaleDateString('en-US', fmt)}`
})

const accessibleSummary = computed(() => {
  const c = summaryCounts.value
  const total = dailyHistory.value.length
  return `Daily E2E history: ${total} days. ${c.success} passed, ${c.mixed} mixed, ${c.unsuccessful} failed, ${c['no-run']} with no runs. ${windowLabel.value}`
})

function cellClass(outcome) {
  switch (outcome) {
    case 'success':
      return 'bg-emerald-500'
    case 'mixed':
      return 'bg-amber-400'
    case 'unsuccessful':
      return 'bg-red-500'
    case 'no-run':
      return 'bg-gray-200 dark:bg-gray-600 border border-dashed border-gray-300 dark:border-gray-500'
    default:
      return 'bg-gray-200 dark:bg-gray-600'
  }
}

function cellTooltip(day) {
  const label = new Date(day.date + 'T00:00:00').toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric'
  })
  if (day.outcome === 'no-run') return `${label}: No runs`
  const pct = Math.round(day.passRate * 100)
  return `${label}: ${pct}% pass rate (${day.passedJobs}/${day.totalJobs})`
}
</script>

<template>
  <div v-if="dailyHistory.length" class="space-y-3" data-testid="daily-history-strip">
    <div class="flex gap-0.5 flex-wrap" role="img" :aria-label="accessibleSummary">
      <div
        v-for="day in dailyHistory"
        :key="day.date"
        :class="['w-4 h-4 rounded-sm flex-shrink-0', cellClass(day.outcome)]"
        :title="cellTooltip(day)"
        role="presentation"
      />
    </div>

    <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-600 dark:text-gray-400">
      <span>{{ windowLabel }} · {{ dailyHistory.length }} days</span>
      <div class="flex items-center gap-1">
        <span class="w-3 h-3 rounded-sm bg-emerald-500 inline-block flex-shrink-0" aria-hidden="true"></span>
        <span>Passed: {{ summaryCounts.success }}</span>
      </div>
      <div class="flex items-center gap-1">
        <span class="w-3 h-3 rounded-sm bg-amber-400 inline-block flex-shrink-0" aria-hidden="true"></span>
        <span>Mixed: {{ summaryCounts.mixed }}</span>
      </div>
      <div class="flex items-center gap-1">
        <span class="w-3 h-3 rounded-sm bg-red-500 inline-block flex-shrink-0" aria-hidden="true"></span>
        <span>Failed: {{ summaryCounts.unsuccessful }}</span>
      </div>
      <div class="flex items-center gap-1">
        <span class="w-3 h-3 rounded-sm bg-gray-200 dark:bg-gray-600 border border-dashed border-gray-300 dark:border-gray-500 inline-block flex-shrink-0" aria-hidden="true"></span>
        <span>No runs: {{ summaryCounts['no-run'] }}</span>
      </div>
    </div>
  </div>
</template>
