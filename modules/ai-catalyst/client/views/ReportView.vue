<script setup>
import { ref, computed, onMounted, watch, inject } from 'vue'
import { apiRequest } from '@shared/client/services/api'
import { isBoardRoute, saveBoardMonth } from '../board-route.js'
import ReportHighlightCards from '../components/ReportHighlightCards.vue'
import CategoryDonutChart from '../components/CategoryDonutChart.vue'
import SourceBarChart from '../components/SourceBarChart.vue'
import LanguageBarChart from '../components/LanguageBarChart.vue'

const nav = inject('moduleNav')
const MODULE_API = '/modules/ai-catalyst'

const boards = ref(null)
const selectedMonth = ref('')
const candidates = ref([])
const pillars = ref([])
const loading = ref(true)
const error = ref(null)
let candidateRequestId = 0

async function loadBoards() {
  try {
    const data = await apiRequest(`${MODULE_API}/boards`)
    boards.value = data.boards || []
  } catch (err) {
    error.value = err.message || 'Failed to load boards'
    loading.value = false
  }
}

async function loadCandidates() {
  const requestId = ++candidateRequestId
  const month = selectedMonth.value
  error.value = null
  if (!month) {
    candidates.value = []
    pillars.value = []
    loading.value = false
    return
  }

  loading.value = true
  pillars.value = []
  try {
    const data = await apiRequest(`${MODULE_API}/boards/${month}`)
    if (requestId !== candidateRequestId) return
    candidates.value = data.candidates || []
    pillars.value = data.pillars || []
  } catch (err) {
    if (requestId !== candidateRequestId) return
    error.value = err.message || 'Failed to load candidates'
    candidates.value = []
  } finally {
    if (requestId === candidateRequestId) loading.value = false
  }
}

function onSelectCandidate(candidate) {
  saveBoardMonth(nav, selectedMonth.value, { push: false })
  nav.navigateTo('candidate-detail', { id: candidate.uniqueId || candidate.link, month: selectedMonth.value })
}

watch([boards, () => nav.params.value?.month], ([available, month]) => {
  if (!available || !isBoardRoute('report')) return
  selectedMonth.value = month === undefined ? available[0]?.month ?? '' : available.find(board => board.month === month)?.month ?? ''
  if (!selectedMonth.value) loading.value = false
})

watch(selectedMonth, (month, previousMonth) => {
  if (previousMonth && month !== previousMonth) pillars.value = []
  loadCandidates()
})

onMounted(async () => {
  await loadBoards()
})

const _monthLabel = computed(() => {
  if (!selectedMonth.value) return ''
  const [y, m] = selectedMonth.value.split('-')
  const date = new Date(Number(y), Number(m) - 1)
  return date.toLocaleString('default', { month: 'long', year: 'numeric' })
})
</script>

<template>
  <div data-ai-catalyst-view class="space-y-6">
    <!-- Header -->
    <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div class="min-w-0">
        <h1 class="text-lg font-semibold text-gray-900 dark:text-gray-100">Report overview</h1>
        <p class="text-sm text-gray-500 dark:text-gray-400">Visual overview of AI/ML candidate evaluation</p>
      </div>

      <select
        v-if="boards?.length"
        v-model="selectedMonth"
        aria-label="Report month"
        @change="saveBoardMonth(nav, $event.target.value)"
        class="text-sm bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-md px-3 py-1.5 text-gray-700 dark:text-gray-300 shrink-0 max-w-full"
      >
        <option v-for="b in boards" :key="b.month" :value="b.month">
          {{ b.month }} ({{ b.candidateCount }})
        </option>
      </select>
    </div>

    <!-- Loading -->
    <div v-if="loading" class="grid grid-cols-1 md:grid-cols-3 gap-4">
      <div v-for="i in 3" :key="i" class="bg-gray-100 dark:bg-gray-800 rounded-lg h-24 animate-pulse"></div>
    </div>

    <!-- Error -->
    <div v-else-if="error" class="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg p-4">
      <p class="text-sm text-red-700 dark:text-red-400">{{ error }}</p>
    </div>

    <!-- Empty state -->
    <p v-else-if="!selectedMonth && nav.params.value?.month !== undefined" class="text-sm text-gray-500 dark:text-gray-400">
      Board for {{ nav.params.value.month }} is unavailable.
    </p>
    <div v-else-if="!candidates.length" class="text-center py-12">
      <p class="text-gray-500 dark:text-gray-400">No candidates for this month</p>
    </div>

    <!-- Report content -->
    <template v-else>
      <ReportHighlightCards
        :candidates="candidates"
        :pillars="pillars"
        @select="onSelectCandidate"
      />

      <!-- Distribution charts -->
      <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
        <CategoryDonutChart :candidates="candidates" :pillars="pillars" />
        <SourceBarChart :candidates="candidates" />
        <LanguageBarChart :candidates="candidates" />
      </div>
    </template>
  </div>
</template>
