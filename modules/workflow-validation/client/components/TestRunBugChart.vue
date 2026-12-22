<template>
  <div class="rounded-xl border border-gray-100 bg-white p-6 shadow-sm dark:border-gray-700/60 dark:bg-gray-800">
    <h3 class="font-semibold text-gray-900 dark:text-gray-100">Jira Issue Occurrences Over Time</h3>
    <p class="mt-1 text-xs leading-5 text-gray-500 dark:text-gray-400">Each group is one run. Blue bars show new issues. Teal bars show existing issue occurrences. The release appears beneath each date.</p>
    <div v-if="runs.length" class="relative mt-4 h-72"><Bar :data="chartData" :options="chartOptions" /></div>
    <div v-else class="py-16 text-center text-sm text-gray-400">No Jira issue history for these filters</div>
  </div>
</template>
<script setup>
import { useWorkflowColors } from '../composables/useWorkflowColors'
import { computed } from 'vue'
import { Bar } from 'vue-chartjs'
import { BarElement, CategoryScale, Chart as ChartJS, Legend, LinearScale, Tooltip } from 'chart.js'
import { isVisibleJiraIssue } from '../utils/product-bugs'
ChartJS.register(CategoryScale, LinearScale, BarElement, Tooltip, Legend)
const props = defineProps({ runs: { type: Array, default: () => [] } })
const colors = useWorkflowColors()
const emit = defineEmits(['select'])

const bugs = (run) => (run.productBugs || []).filter(isVisibleJiraIssue)
const labels = computed(() => props.runs.map((run) => [
  new Date(run.timestamp).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric' }),
  run.rhoaiVersion || 'Unknown'
]))
const chartData = computed(() => ({ labels: labels.value, datasets: [
  { label: 'New issues opened', data: props.runs.map((run) => bugs(run).filter((bug) => bug.opened === true).length), backgroundColor: colors.value.new, borderRadius: 2 },
  { label: 'Existing issues encountered', data: props.runs.map((run) => bugs(run).filter((bug) => bug.opened !== true).length), backgroundColor: colors.value.existing, borderRadius: 2 }
]}))
const chartOptions = computed(() => ({ responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false }, onClick: (_event, elements) => { if (elements[0]) emit('select', props.runs[elements[0].index]) }, plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 10 } } }, scales: { x: { stacked: false, ticks: { autoSkip: true, maxRotation: 0 } }, y: { beginAtZero: true, ticks: { precision: 0 } } } }))
</script>
