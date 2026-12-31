<template>
  <div v-if="breakdown">
    <p v-if="breakdown.incomplete" class="mb-3 text-sm text-amber-800 dark:text-amber-300">
      Some Jira details are unavailable. The charts show verified results.
    </p>
    <div class="mb-4 grid gap-3 lg:grid-cols-3">
      <section v-for="chart in charts" :key="chart.group" :aria-labelledby="`${legendId}-${chart.group}-heading`"
        class="flex min-w-0 flex-col rounded-xl border border-gray-100 bg-white p-3 shadow-sm dark:border-gray-700/60 dark:bg-gray-800">
        <h3 :id="`${legendId}-${chart.group}-heading`" class="font-semibold text-gray-900 dark:text-gray-100">{{ chart.label }}</h3>
        <template v-if="chart.slices.length">
          <div class="relative mx-auto h-28 w-full max-w-64 shrink-0">
            <Pie :data="chart.data" :options="chart.options" aria-hidden="true" />
          </div>
          <ul :id="`${legendId}-${chart.group}`" class="mt-2 text-sm">
            <li v-for="(slice, index) in (expanded[chart.group] ? chart.slices : chart.slices.slice(0, legendLimit))"
              :key="slice.label">
              <JiraSearchLink :url="slice.url"
                :aria-label="slice.url?.jql ? `Show Jira query for ${slice.label}` : slice.label"
                :aria-description="slice.url ? `${slice.count} Jira issues` : undefined"
                class="flex w-full items-center justify-between gap-3 rounded py-1 text-left">
                <span class="flex min-w-0 items-center gap-2">
                  <span class="size-2 shrink-0 rounded-full" :style="{ backgroundColor: chart.data.datasets[0].backgroundColor[index] }" aria-hidden="true" />
                  <span class="break-words">{{ slice.label }}</span>
                </span>
                <span class="tabular-nums">{{ slice.count }}</span>
              </JiraSearchLink>
            </li>
          </ul>
          <button v-if="chart.slices.length > legendLimit" type="button"
            :aria-expanded="Boolean(expanded[chart.group])" :aria-controls="`${legendId}-${chart.group}`"
            class="mt-auto self-start rounded pt-2 text-sm font-medium text-primary-700 underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500 dark:text-primary-300"
            @click="expanded[chart.group] = !expanded[chart.group]">
            {{ expanded[chart.group] ? `Show fewer ${chart.group}` : `Show all ${chart.slices.length} ${chart.group}` }}
          </button>
        </template>
        <p v-else class="mt-3 text-sm text-gray-500 dark:text-gray-400">No matching Jira details.</p>
      </section>
    </div>
    <JiraQueryDialog v-if="selectedQuery" :search="selectedQuery" @close="selectedQuery = null" />
  </div>
</template>

<script setup>
import { computed, reactive, ref, useId } from 'vue'
import { ArcElement, Chart as ChartJS, Tooltip } from 'chart.js'
import { Pie } from 'vue-chartjs'
import { useWorkflowColors } from '../composables/useWorkflowColors'
import { safeExternalUrl } from '../utils/external-url'
import JiraQueryDialog from './JiraQueryDialog.vue'
import JiraSearchLink from './JiraSearchLink.vue'

ChartJS.register(ArcElement, Tooltip)
const props = defineProps({ breakdown: { type: Object, default: null } })
const colors = useWorkflowColors()
const legendId = useId()
const legendLimit = 8
const expanded = reactive({})
const selectedQuery = ref(null)
const categoryTones = ['new', 'existing', 'skip', 'purple', 'info', 'error', 'indigo', 'pass', 'fail']
const knownTones = {
  blocker: 'error', critical: 'fail', major: 'skip', normal: 'new', minor: 'existing', trivial: 'unknown',
  new: 'new', 'to do': 'new', 'in progress': 'info', review: 'purple', testing: 'indigo',
  closed: 'pass', done: 'pass', resolved: 'pass'
}

function sliceColor(group, label) {
  const name = label.toLowerCase()
  if (group === 'components' && name === 'no component') return colors.value.unknown
  const hash = [...label].reduce((value, character) => (value * 31 + character.codePointAt(0)) >>> 0, 0)
  const tone = group !== 'components' && Object.hasOwn(knownTones, name) ? knownTones[name] : undefined
  return colors.value[tone || categoryTones[hash % categoryTones.length]]
}

const charts = computed(() => Object.entries({
  components: 'By Jira component', priorities: 'By priority', statuses: 'By status'
}).map(([group, label]) => {
  const slices = props.breakdown?.[group] || []
  return {
    group, label, slices,
    data: {
      labels: slices.map(slice => slice.label),
      datasets: [{
        data: slices.map(slice => slice.count),
        backgroundColor: slices.map(slice => sliceColor(group, slice.label)),
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.5)'
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      onHover(event, elements) {
        if (event.native?.target) event.native.target.style.cursor = slices[elements[0]?.index]?.url ? 'pointer' : 'default'
      },
      onClick(_event, elements) {
        const search = slices[elements[0]?.index]?.url
        if (search?.jql) {
          selectedQuery.value = search
          return
        }
        const url = safeExternalUrl(search)
        if (url) window.open(url, '_blank', 'noopener,noreferrer')
      }
    }
  }
}))
</script>
