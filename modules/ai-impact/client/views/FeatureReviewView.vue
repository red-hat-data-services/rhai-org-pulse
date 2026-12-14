<script setup>
import { ref, watch, inject, nextTick } from 'vue'
import { useFeatures } from '../composables/useFeatures.js'
import { useAIImpact } from '../composables/useAIImpact.js'
import { useModuleLink } from '@shared/client/composables/useModuleLink.js'
import { PHASES } from '../constants.js'
import FeatureReviewContent from '../components/FeatureReviewContent.vue'
import FeatureDetailPanel from '../components/FeatureDetailPanel.vue'
import AIImpactGuide from '../components/AIImpactGuide.vue'
import {
  buildFeatureReviewUrlPatch,
  hydrateFeatureReviewFromParams,
  syncFeatureReviewUrlParams
} from '../utils/feature-review-url-filters.js'

const moduleNav = inject('moduleNav')
const tracker = inject('usageTracker', null)
const { navigateTo: crossNavigate } = useModuleLink()

const selectedFeature = ref(null)
const searchQuery = ref('')
const recommendationFilter = ref('all')
const priorityFilter = ref('all')
const humanReviewFilter = ref('all')
const sortBy = ref('default')
const chartExpanded = ref(true)
const filterRestoreError = ref('')
let applyingFiltersFromUrl = false

const {
  features, featureMeta, metrics, trendData, breakdown, reviewStatus,
  featureLoading, featureError, loadFeatures, loadFeatureDetail,
  timeWindow
} = useFeatures()

// Load RFE data only for jiraHost (used by detail panel links)
const rfeTimeWindow = ref('month')
const { rfeData } = useAIImpact(rfeTimeWindow)

function applyFiltersFromUrl() {
  applyingFiltersFromUrl = true
  const hydrated = hydrateFeatureReviewFromParams(moduleNav?.params?.value || {})
  filterRestoreError.value = hydrated.error || ''
  timeWindow.value = hydrated.timeWindow
  searchQuery.value = hydrated.search
  recommendationFilter.value = hydrated.recommendation
  priorityFilter.value = hydrated.priority
  humanReviewFilter.value = hydrated.humanReview
  sortBy.value = hydrated.sort
  chartExpanded.value = hydrated.chartsExpanded
  nextTick(() => {
    applyingFiltersFromUrl = false
  })
}

function syncFiltersToUrl() {
  if (applyingFiltersFromUrl || !moduleNav?.updateParams) return
  syncFeatureReviewUrlParams(
    moduleNav,
    buildFeatureReviewUrlPatch({
      timeWindow: timeWindow.value,
      search: searchQuery.value,
      recommendation: recommendationFilter.value,
      priority: priorityFilter.value,
      humanReview: humanReviewFilter.value,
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
  [timeWindow, searchQuery, recommendationFilter, priorityFilter, humanReviewFilter, sortBy, chartExpanded],
  syncFiltersToUrl
)

function handleRetry() {
  loadFeatures()
}

function handleSelectFeature(feature) {
  if (feature) {
    selectedFeature.value = feature
    syncFeatureReviewUrlParams(moduleNav, { select: feature.key })
    if (tracker) tracker.trackInteraction('ai-impact', 'feature-review', 'select', feature.key)
  }
}

function handleCloseModal() {
  selectedFeature.value = null
  syncFeatureReviewUrlParams(moduleNav, { select: undefined })
}

function handleNavigateToRFE(rfeKey) {
  moduleNav.navigateTo('rfe-review', { select: rfeKey })
}

function handleNavigateToTestPlan(sourceKey) {
  moduleNav.navigateTo('test-plan-review', { select: sourceKey })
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

function handleViewInReleases(featureKey) {
  crossNavigate('releases', 'feature-detail', {
    key: featureKey,
    fromFeatureReview: '1'
  })
  if (tracker) tracker.trackInteraction('ai-impact', 'feature-review', 'navigate', 'releases:feature-detail')
}

// Handle incoming select param (cross-link from RFE Review)
watch(() => moduleNav.params.value, (params) => {
  if (params?.select && Object.keys(features.value).length > 0) {
    const feature = Object.values(features.value).find(f => f.key === params.select)
    if (feature && selectedFeature.value?.key !== feature.key) {
      selectedFeature.value = feature
    }
  }
}, { immediate: true })

// Also watch for features loading (select param may arrive before data)
watch(() => Object.keys(features.value).length, () => {
  const params = moduleNav.params.value
  if (params?.select && !selectedFeature.value) {
    const feature = Object.values(features.value).find(f => f.key === params.select)
    if (feature) {
      selectedFeature.value = feature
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
    <FeatureReviewContent
      :loading="featureLoading"
      :error="featureError"
      :features="features"
      :featureMeta="featureMeta"
      :metrics="metrics"
      :trendData="trendData"
      :breakdown="breakdown"
      :reviewStatus="reviewStatus"
      :timeWindow="timeWindow"
      :chartExpanded="chartExpanded"
      :searchQuery="searchQuery"
      :recommendationFilter="recommendationFilter"
      :priorityFilter="priorityFilter"
      :humanReviewFilter="humanReviewFilter"
      :sortBy="sortBy"
      :selectedFeature="selectedFeature"
      @update:timeWindow="timeWindow = $event; tracker?.trackInteraction('ai-impact', 'feature-review', 'filter', `timeWindow:${$event}`)"
      @update:chartExpanded="chartExpanded = $event"
      @update:searchQuery="searchQuery = $event"
      @update:recommendationFilter="recommendationFilter = $event; tracker?.trackInteraction('ai-impact', 'feature-review', 'filter', `recommendation:${$event}`)"
      @update:priorityFilter="priorityFilter = $event; tracker?.trackInteraction('ai-impact', 'feature-review', 'filter', `priority:${$event}`)"
      @update:humanReviewFilter="humanReviewFilter = $event; tracker?.trackInteraction('ai-impact', 'feature-review', 'filter', `humanReview:${$event}`)"
      @update:sortBy="sortBy = $event; tracker?.trackInteraction('ai-impact', 'feature-review', 'sort', $event)"
      @selectFeature="handleSelectFeature"
      @retry="handleRetry"
    />

    <FeatureDetailPanel
      :show="!!selectedFeature"
      :feature="selectedFeature"
      :phases="PHASES"
      :jiraHost="rfeData?.jiraHost"
      :loadFeatureDetail="loadFeatureDetail"
      @close="handleCloseModal"
      @navigateToRFE="handleNavigateToRFE"
      @navigateToTestPlan="handleNavigateToTestPlan"
      @navigateToDecomposer="handleNavigateToDecomposer"
      @navigateToDocumentation="handleNavigateToDocumentation"
      @navigateToBuildRelease="handleNavigateToBuildRelease"
      @viewInReleases="handleViewInReleases"
    />

    <AIImpactGuide />
    </div>
  </div>
</template>
