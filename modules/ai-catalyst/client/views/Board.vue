<script setup>
import { ref, computed, onMounted, watch, inject } from 'vue'
import { apiRequest } from '@shared/client/services/api'
import { isBoardRoute, saveBoardMonth } from '../board-route.js'
import BoardFilters from '../components/BoardFilters.vue'
import CandidateCard from '../components/CandidateCard.vue'

const nav = inject('moduleNav')
const MODULE_API = '/modules/ai-catalyst'

const boards = ref(null)
const selectedMonth = ref('')
const candidates = ref([])
const pillars = ref([])
const totalCount = ref(0)
const loading = ref(true)
const error = ref(null)

const selectedCategory = ref('')
const selectedStatus = ref('')
const selectedSource = ref('')
const selectedSort = ref('impact')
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
  if (!boards.value) return
  const requestId = ++candidateRequestId
  const month = selectedMonth.value
  error.value = null
  if (!month) {
    candidates.value = []
    pillars.value = []
    totalCount.value = 0
    loading.value = false
    return
  }

  loading.value = true
  try {
    const params = new URLSearchParams()
    if (selectedCategory.value) params.set('category', selectedCategory.value)
    if (selectedStatus.value) params.set('status', selectedStatus.value)
    if (selectedSource.value) params.set('source', selectedSource.value)
    if (selectedSort.value) params.set('sort', selectedSort.value)
    const qs = params.toString()
    const data = await apiRequest(`${MODULE_API}/boards/${month}${qs ? '?' + qs : ''}`)
    if (requestId !== candidateRequestId) return
    candidates.value = data.candidates || []
    pillars.value = data.pillars || []
    totalCount.value = data.total || 0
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

watch([selectedMonth, selectedCategory, selectedStatus, selectedSource, selectedSort], (values, previousValues) => {
  const [month, category] = values
  const [previousMonth] = previousValues || []
  if (previousMonth && month !== previousMonth) {
    candidateRequestId += 1
    pillars.value = []
    if (category) {
      selectedCategory.value = ''
      return
    }
  }
  loadCandidates()
})

watch([boards, () => nav.params.value?.month], ([available, month]) => {
  if (!available || !isBoardRoute('board')) return
  selectedMonth.value = month === undefined ? available[0]?.month ?? '' : available.find(board => board.month === month)?.month ?? ''
  if (!selectedMonth.value) loading.value = false
})

onMounted(async () => {
  await loadBoards()
})

const monthLabel = computed(() => {
  if (!selectedMonth.value) return ''
  const [y, m] = selectedMonth.value.split('-')
  const date = new Date(Number(y), Number(m) - 1)
  return date.toLocaleString('default', { month: 'long', year: 'numeric' })
})

const summaryText = computed(() => {
  if (!candidates.value.length && !loading.value) return 'No candidates match filters'
  const parts = []
  if (candidates.value.length !== totalCount.value) {
    parts.push(`${candidates.value.length} of ${totalCount.value} candidates`)
  } else {
    parts.push(`${totalCount.value} candidates`)
  }
  return parts.join(' ')
})
</script>

<template>
  <div data-ai-catalyst-view class="space-y-4">
    <!-- Header -->
    <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div class="min-w-0">
        <h1 class="text-lg font-semibold text-gray-900 dark:text-gray-100">Scout results</h1>
        <p class="text-sm text-gray-500 dark:text-gray-400">AI/ML open-source candidates from the POC Explorer pipeline</p>
      </div>

      <select
        v-if="boards?.length"
        v-model="selectedMonth"
        aria-label="Board month"
        @change="saveBoardMonth(nav, $event.target.value)"
        class="text-sm bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-md px-3 py-1.5 text-gray-700 dark:text-gray-300 shrink-0 max-w-full"
      >
        <option v-for="b in boards" :key="b.month" :value="b.month">
          {{ b.month }} ({{ b.candidateCount }})
        </option>
      </select>
    </div>

    <!-- Filters -->
    <BoardFilters
      :pillars="pillars"
      v-model:selected-category="selectedCategory"
      v-model:selected-status="selectedStatus"
      v-model:selected-source="selectedSource"
      v-model:selected-sort="selectedSort"
    />

    <!-- Summary -->
    <div v-if="selectedMonth" class="flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
      <span>{{ summaryText }}</span>
      <span v-if="monthLabel">{{ monthLabel }}</span>
    </div>

    <!-- Loading -->
    <div v-if="loading" class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
      <div v-for="i in 6" :key="i" class="bg-gray-100 dark:bg-gray-800 rounded-lg h-40 animate-pulse"></div>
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
      <p class="text-gray-500 dark:text-gray-400">No candidates found</p>
      <p v-if="selectedCategory || selectedStatus || selectedSource" class="text-sm text-gray-400 dark:text-gray-500 mt-1">Try adjusting your filters</p>
    </div>

    <!-- Grid -->
    <div v-else class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
      <CandidateCard
        v-for="candidate in candidates"
        :key="candidate.uniqueId || candidate.link"
        :candidate="candidate"
        :pillars="pillars"
        @select="onSelectCandidate"
      />
    </div>
  </div>
</template>
