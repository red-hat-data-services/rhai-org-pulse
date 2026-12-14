<script setup>
import { ref, watch, inject, nextTick } from 'vue'
import { useTestPlans } from '../composables/useTestPlans.js'
import { useAIImpact } from '../composables/useAIImpact.js'
import { PHASES } from '../constants.js'
import TestPlanReviewContent from '../components/TestPlanReviewContent.vue'
import TestPlanDetailPanel from '../components/TestPlanDetailPanel.vue'
import AIImpactGuide from '../components/AIImpactGuide.vue'
import {
  buildTestPlanReviewUrlPatch,
  hydrateTestPlanReviewFromParams,
  syncTestPlanReviewUrlParams
} from '../utils/test-plan-review-url-filters.js'

const moduleNav = inject('moduleNav')
const tracker = inject('usageTracker', null)

const selectedPlan = ref(null)
const searchQuery = ref('')
const verdictFilter = ref('all')
const sortBy = ref('default')
const chartExpanded = ref(true)
const filterRestoreError = ref('')
let applyingFiltersFromUrl = false

const {
  testPlans, testPlanMeta, metrics, trendData, breakdown, reviewStatus,
  testPlanLoading, testPlanError, loadTestPlans, loadTestPlanDetail,
  timeWindow
} = useTestPlans()

// Load RFE data only for jiraHost (used by detail panel links)
const rfeTimeWindow = ref('month')
const { rfeData } = useAIImpact(rfeTimeWindow)

function applyFiltersFromUrl() {
  applyingFiltersFromUrl = true
  const hydrated = hydrateTestPlanReviewFromParams(moduleNav?.params?.value || {})
  filterRestoreError.value = hydrated.error || ''
  timeWindow.value = hydrated.timeWindow
  searchQuery.value = hydrated.search
  verdictFilter.value = hydrated.verdict
  sortBy.value = hydrated.sort
  chartExpanded.value = hydrated.chartsExpanded
  nextTick(() => {
    applyingFiltersFromUrl = false
  })
}

function syncFiltersToUrl() {
  if (applyingFiltersFromUrl || !moduleNav?.updateParams) return
  syncTestPlanReviewUrlParams(
    moduleNav,
    buildTestPlanReviewUrlPatch({
      timeWindow: timeWindow.value,
      search: searchQuery.value,
      verdict: verdictFilter.value,
      sort: sortBy.value,
      chartsExpanded: chartExpanded.value
    })
  )
}

applyFiltersFromUrl()

watch(
  () => moduleNav?.params?.value,
  () => {
    if (applyingFiltersFromUrl) return
    applyFiltersFromUrl()
  },
  { deep: true }
)

watch(
  [timeWindow, searchQuery, verdictFilter, sortBy, chartExpanded],
  syncFiltersToUrl
)

function handleRetry() {
  loadTestPlans()
}

function handleSelectPlan(plan) {
  selectedPlan.value = plan
  if (plan) {
    syncTestPlanReviewUrlParams(moduleNav, { select: plan.key })
    if (tracker) tracker.trackInteraction('ai-impact', 'test-plan-review', 'select', plan.key)
  }
}

function handleCloseModal() {
  selectedPlan.value = null
  syncTestPlanReviewUrlParams(moduleNav, { select: undefined })
}

function handleNavigateToFeature(featureKey) {
  moduleNav.navigateTo('feature-review', { select: featureKey })
}

function handleNavigateToRFE(rfeKey) {
  moduleNav.navigateTo('rfe-review', { select: rfeKey })
}

function handleNavigateToDecomposer(featureKey) {
  moduleNav.navigateTo('feature-decomposer', { select: featureKey })
}

function handleNavigateToDocumentation(featureKey) {
  moduleNav.navigateTo('documentation', { highlight: featureKey })
}

function handleNavigateToBuildRelease(featureKey) {
  moduleNav.navigateTo('build-release', { highlight: featureKey })
}

// Handle incoming select param (cross-link from other views)
watch(() => moduleNav.params.value, (params) => {
  if (params?.select && Object.keys(testPlans.value).length > 0) {
    const plan = Object.values(testPlans.value).find(p => p.key === params.select)
    if (plan && selectedPlan.value?.key !== plan.key) {
      selectedPlan.value = plan
    }
  }
}, { immediate: true })

// Also watch for test plans loading (select param may arrive before data)
watch(() => Object.keys(testPlans.value).length, () => {
  const params = moduleNav.params.value
  if (params?.select && !selectedPlan.value) {
    const plan = Object.values(testPlans.value).find(p => p.key === params.select)
    if (plan) {
      selectedPlan.value = plan
    }
  }
})
</script>

<template>
  <div class="flex flex-col h-full overflow-hidden bg-gray-50 dark:bg-gray-900">
    <p
      v-if="filterRestoreError"
      class="mx-4 mt-2 text-sm text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-md px-3 py-2 shrink-0"
      role="alert"
    >
      {{ filterRestoreError }}
    </p>
    <div class="flex flex-1 overflow-hidden">
    <TestPlanReviewContent
      :loading="testPlanLoading"
      :error="testPlanError"
      :testPlans="testPlans"
      :testPlanMeta="testPlanMeta"
      :metrics="metrics"
      :trendData="trendData"
      :breakdown="breakdown"
      :reviewStatus="reviewStatus"
      :timeWindow="timeWindow"
      :chartExpanded="chartExpanded"
      :searchQuery="searchQuery"
      :verdictFilter="verdictFilter"
      :sortBy="sortBy"
      :selectedPlan="selectedPlan"
      @update:timeWindow="timeWindow = $event; tracker?.trackInteraction('ai-impact', 'test-plan-review', 'filter', `timeWindow:${$event}`)"
      @update:chartExpanded="chartExpanded = $event"
      @update:searchQuery="searchQuery = $event"
      @update:verdictFilter="verdictFilter = $event; tracker?.trackInteraction('ai-impact', 'test-plan-review', 'filter', `verdict:${$event}`)"
      @update:sortBy="sortBy = $event; tracker?.trackInteraction('ai-impact', 'test-plan-review', 'sort', $event)"
      @selectPlan="handleSelectPlan"
      @retry="handleRetry"
    />

    <TestPlanDetailPanel
      :show="!!selectedPlan"
      :plan="selectedPlan"
      :phases="PHASES"
      :jiraHost="rfeData?.jiraHost"
      :loadTestPlanDetail="loadTestPlanDetail"
      @close="handleCloseModal"
      @navigateToFeature="handleNavigateToFeature"
      @navigateToRFE="handleNavigateToRFE"
      @navigateToDecomposer="handleNavigateToDecomposer"
      @navigateToDocumentation="handleNavigateToDocumentation"
      @navigateToBuildRelease="handleNavigateToBuildRelease"
    />

    <AIImpactGuide defaultTab="testplans" />
    </div>
  </div>
</template>
