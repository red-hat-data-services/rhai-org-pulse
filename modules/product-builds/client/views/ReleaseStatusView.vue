<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { apiRequest } from '@shared/client/services/api'
import { useReleaseStatus } from '../composables/useReleaseStatus'

const { data, loading, linksLoading, error, load } = useReleaseStatus()
const collapsedEpics = ref(new Set())
const selectedProducts = ref(new Set())
const selectedStatuses = ref(new Set())
const STATUS_FILTER_OPTIONS = [
  { value: 'planned', label: 'Planned' },
  { value: 'ready', label: 'Ready' },
  { value: 'triggered', label: 'Triggered / in progress' },
  { value: 'released', label: 'Released / completed' },
  { value: 'failed', label: 'Failed' },
  { value: 'skipped', label: 'Skipped' },
]

function toggleInSet(setRef, value) {
  const next = new Set(setRef.value)
  if (next.has(value)) next.delete(value)
  else next.add(value)
  setRef.value = next
}

function toggleProduct(key) {
  toggleInSet(selectedProducts, key)
}

function toggleStatus(state) {
  toggleInSet(selectedStatuses, state)
}

function isEpicExpanded(key) {
  return !collapsedEpics.value.has(key)
}

function toggleEpic(key) {
  const next = new Set(collapsedEpics.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  collapsedEpics.value = next
}

const activeAction = ref(null)
const products = ['agentic-base-images', 'ai-hub', 'base-images', 'docling', 'guidellm', 'rhaiis', 'rhelai', 'torch']
const createProduct = ref('')
const createBranch = ref('')
const createVersion = ref('')
const createReleaseType = ref('')
const createAdvisoryType = ref('RHEA')
const createFeatureMode = ref('auto')
const createFeatureKey = ref('')
const createFeatureSummary = ref('')
const triggerInputType = ref('git-tag')
const releaseEpicOptions = ref(null)
const releaseEpicLoading = ref(false)
const releaseEpicOptionsError = ref(null)
const releaseEpicOptionsCacheKey = 'product-builds:release-epic-options:v2'
const releaseEpicOptionsCacheTtl = 300000
const releaseEpicState = ref({ loading: false, error: null, duplicates: [], features: [], result: null, createdKeys: [] })
const triggerOptions = ref(null)
const triggerOptionsLoading = ref(false)
const triggerOptionsError = ref(null)
const triggerCardKey = ref('')
const triggerTarget = ref('')
const triggerComponents = ref('')
const triggerSkippedComponents = ref('')
const triggerCveList = ref('')
const triggerUserPrompt = ref('')
const triggerInputValue = ref('')
const triggerDecision = ref(null)
const triggerState = ref({ loading: false, error: null, result: null, decision: null, createdKeys: [] })

function selectedTriggerCard() {
  return triggerOptions.value?.cards?.find(card => card.key === triggerCardKey.value) || null
}

function mappedPullspecs(task) {
  return (task.components || []).filter(component => component.pullspec)
}

function componentToken(component) {
  const family = component.config_family && component.config_family !== '—' ? `:${component.config_family}` : ''
  return `${component.name}${family}`
}

function mappedPullspecKey(task, component) {
  return `${task.key}-${component.name}-${component.variant || ''}-${component.config_family || '—'}`
}

function resetTriggerForm(card = selectedTriggerCard()) {
  triggerComponents.value = card?.pipeline_components || 'all'
  triggerSkippedComponents.value = ''
  triggerCveList.value = String(card?.cve_list || '').split(/[\s,;]+/).filter(Boolean).join('\n')
  triggerUserPrompt.value = card?.user_prompt || ''
  triggerInputType.value = card?.input_type || 'git-tag'
  triggerInputValue.value = card?.input_value || ''
  triggerDecision.value = null
  triggerState.value = { loading: false, error: null, result: null, decision: null, createdKeys: [] }
}

async function loadTriggerOptions(force = false, resetForm = true) {
  if (triggerOptions.value && !force) return
  triggerOptionsLoading.value = true
  triggerOptionsError.value = null
  try {
    triggerOptions.value = await apiRequest('/modules/product-builds/release-trigger/options')
    if (!triggerCardKey.value && triggerOptions.value.cards?.length) triggerCardKey.value = triggerOptions.value.cards[0].key
    triggerTarget.value = selectedTriggerCard()?.target || ''
    if (resetForm) resetTriggerForm()
  } catch (err) {
    triggerOptionsError.value = err.message || 'Unable to load release trigger options.'
  } finally {
    triggerOptionsLoading.value = false
  }
}

function selectTriggerCard() {
  triggerTarget.value = selectedTriggerCard()?.target || ''
  resetTriggerForm()
}

async function submitTriggerRelease() {
  const body = {
    card_key: triggerCardKey.value,
    target: triggerTarget.value,
    input_type: triggerInputType.value,
    input_value: triggerInputValue.value,
    components: triggerComponents.value,
    skipped_components: triggerSkippedComponents.value,
    cve_list: triggerCveList.value,
    user_prompt: triggerUserPrompt.value,
    pmc_sha: triggerOptions.value?.sha || '',
  }
  const decision = triggerDecision.value
  if (decision) body.decision = decision
  triggerState.value = { ...triggerState.value, loading: true, error: null, decision: null, createdKeys: [] }
  try {
    const result = await apiRequest('/modules/product-builds/release-trigger', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    triggerState.value = { loading: false, error: null, result, decision: null, createdKeys: [] }
    triggerDecision.value = null
    await Promise.all([load(), loadTriggerOptions(true, false)])
  } catch (err) {
    const data = err.data || {}
    triggerState.value = {
      loading: false,
      error: err.message || 'Release readiness update failed.',
      result: null,
      decision: data.decisions || null,
      createdKeys: data.created_keys || [],
    }
    if (data.code === 'stale-pmc') await loadTriggerOptions(true)
  }
}

function chooseTriggerCandidate(key) {
  triggerDecision.value = { ...(triggerDecision.value || {}), type: 'candidate', task_key: key }
}

function chooseTriggerSplit(choice) {
  triggerDecision.value = { ...(triggerDecision.value || {}), type: 'split', choice }
}

function confirmTriggerDecision(type) {
  triggerDecision.value = { ...(triggerDecision.value || {}), type, confirm: true }
}

function selectedProductMetadata() {
  return releaseEpicOptions.value?.products?.find(product => product.key === createProduct.value) || null
}

function selectedBranchMetadata() {
  return selectedProductMetadata()?.branches?.find(branch => branch.branch === createBranch.value) || null
}

function resetFeatureSelection() {
  createFeatureMode.value = 'auto'
  createFeatureKey.value = ''
  createFeatureSummary.value = ''
}

async function loadReleaseEpicOptions() {
  if (releaseEpicOptions.value || releaseEpicLoading.value) return
  try {
    const cached = JSON.parse(window.localStorage.getItem(releaseEpicOptionsCacheKey) || 'null')
    if (cached?.savedAt && Date.now() - cached.savedAt < releaseEpicOptionsCacheTtl && cached.data?.sha) {
      releaseEpicOptions.value = cached.data
      return
    }
  } catch {
    window.localStorage.removeItem(releaseEpicOptionsCacheKey)
  }
  releaseEpicLoading.value = true
  releaseEpicOptionsError.value = null
  try {
    releaseEpicOptions.value = await apiRequest('/modules/product-builds/release-epic/options')
    window.localStorage.setItem(releaseEpicOptionsCacheKey, JSON.stringify({ savedAt: Date.now(), data: releaseEpicOptions.value }))
  } catch (err) {
    console.error('Failed to load release options', err)
    releaseEpicOptionsError.value = 'Unable to load release data. Please try again.'
  } finally {
    releaseEpicLoading.value = false
  }
}

function selectCreateProduct() {
  resetFeatureSelection()
  createBranch.value = ''
  createVersion.value = ''
}

async function selectCreateBranch() {
  resetFeatureSelection()
  createVersion.value = ''
  if (!createProduct.value || !createBranch.value) return
  releaseEpicLoading.value = true
  releaseEpicOptionsError.value = null
  try {
    const query = new URLSearchParams({ product: createProduct.value, branch: createBranch.value })
    const selected = await apiRequest(`/modules/product-builds/release-epic/options?${query}`)
    const selectedProduct = selected.products?.find(product => product.key === createProduct.value)
    const selectedBranch = selectedProduct?.branches?.find(branch => branch.branch === createBranch.value)
    if (!selectedBranch) throw new Error('The selected PMC branch is no longer available.')
    releaseEpicOptions.value = {
      ...(releaseEpicOptions.value || {}),
      sha: selected.sha,
      ref: selected.ref,
      products: (releaseEpicOptions.value?.products || []).map(product => product.key === createProduct.value
        ? { ...product, branches: product.branches.map(branch => branch.branch === createBranch.value ? selectedBranch : branch) }
        : product),
    }
    window.localStorage.setItem(releaseEpicOptionsCacheKey, JSON.stringify({ savedAt: Date.now(), data: releaseEpicOptions.value }))
  } catch (err) {
    releaseEpicOptionsError.value = err.message || 'Unable to load the selected PMC branch.'
  } finally {
    releaseEpicLoading.value = false
  }
}

watch([createProduct, createBranch, createVersion], () => {
  resetFeatureSelection()
})

watch([createProduct, createBranch, createVersion, createReleaseType, createAdvisoryType], () => {
  if (releaseEpicState.value.loading) return
  releaseEpicState.value = {
    ...releaseEpicState.value,
    error: null,
    duplicates: [],
    features: [],
    result: null,
    createdKeys: [],
  }
})

async function submitCreateEpic(event) {
  const form = new FormData(event.currentTarget)
  releaseEpicState.value = { ...releaseEpicState.value, loading: true, error: null, result: null, createdKeys: [] }
  const body = {
    product: form.get('product'),
    version: form.get('version'),
    branch: form.get('branch'),
    pmc_sha: releaseEpicOptions.value?.sha || '',
    release_type: form.get('release-type'),
    advisory_type: form.get('advisory-type'),
    exclude: form.get('exclude'),
    feature_mode: createFeatureMode.value,
    feature: createFeatureKey.value,
    feature_summary: createFeatureSummary.value,
    confirm_duplicates: releaseEpicState.value.duplicates.length > 0,
  }
  try {
    const result = await apiRequest('/modules/product-builds/release-epic', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    releaseEpicState.value = {
      ...releaseEpicState.value,
      loading: false,
      result,
      error: null,
      duplicates: [],
      features: [],
      createdKeys: result.created_keys || [],
    }
  } catch (err) {
    const data = err.data || {}
    if (data.code === 'stale-pmc') {
      releaseEpicOptions.value = null
      releaseEpicOptionsError.value = 'Release data changed. Reloading the available options...'
      window.localStorage.removeItem(releaseEpicOptionsCacheKey)
    }
    releaseEpicState.value = {
      ...releaseEpicState.value,
      loading: false,
      error: err.message || 'Release Epic creation failed',
      duplicates: data.duplicates || [],
      features: data.features || [],
      createdKeys: data.created_keys || [],
    }
    if (data.feature_key) {
      createFeatureMode.value = 'explicit'
      createFeatureKey.value = data.feature_key
    }
  }
}

function toggleAction(action) {
  activeAction.value = activeAction.value === action ? null : action
  if (action === 'create-epic') loadReleaseEpicOptions()
  if (action === 'trigger-release') loadTriggerOptions()
}

function closeAction() {
  activeAction.value = null
}

onMounted(load)

const LIFECYCLE_STATES = {
  planned: 'planned',
  'not started': 'planned',
  ready: 'ready',
  triggered: 'triggered',
  'in progress': 'triggered',
  released: 'released',
  completed: 'released',
  failed: 'failed',
  skip: 'skipped',
  skipped: 'skipped',
}

const LIFECYCLE_PRECEDENCE = ['planned', 'triggered', 'ready', 'failed', 'released', 'skip']

const STATUS_CLASSES = {
  planned: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-900/20 dark:text-amber-300 dark:border-amber-800',
  ready: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-900/20 dark:text-blue-300 dark:border-blue-800',
  triggered: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-900/20 dark:text-emerald-300 dark:border-emerald-800',
  released: 'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-900/20 dark:text-violet-300 dark:border-violet-800',
  failed: 'bg-red-50 text-red-700 border-red-200 dark:bg-red-900/20 dark:text-red-300 dark:border-red-800',
  skipped: 'bg-gray-100 text-gray-600 border-gray-200 dark:bg-gray-700/40 dark:text-gray-300 dark:border-gray-600',
  unknown: 'bg-gray-50 text-gray-700 border-gray-200 dark:bg-gray-700/30 dark:text-gray-300 dark:border-gray-600',
}

const STATUS_DOT_CLASSES = {
  planned: 'bg-amber-500',
  ready: 'bg-blue-500',
  triggered: 'bg-emerald-500',
  released: 'bg-green-300',
  failed: 'bg-red-500',
  skipped: 'bg-gray-400',
  unknown: 'bg-gray-400',
}

function normalize(value) {
  return String(value || '').trim().toLowerCase().replace(/[_-]+/g, ' ')
}

function lifecycleState(labels) {
  const normalizedLabels = new Set((labels || []).map(normalize))
  for (const label of LIFECYCLE_PRECEDENCE) {
    const state = normalizedLabels.has(label) && LIFECYCLE_STATES[label]
    if (state) return state
  }
  return null
}

function jiraState(status) {
  const name = normalize(status?.name)
  if (['planned', 'not started', 'to do', 'open', 'new'].includes(name)) return 'planned'
  if (name === 'ready') return 'ready'
  if (['triggered', 'in progress'].includes(name)) return 'triggered'
  if (['released', 'completed', 'done', 'closed'].includes(name)) return 'released'
  if (name.includes('fail')) return 'failed'
  if (name.includes('skip')) return 'skipped'

  return {
    new: 'planned',
    indeterminate: 'triggered',
    done: 'released',
  }[normalize(status?.category)] || 'unknown'
}

function statusState(item) {
  return lifecycleState(item?.labels) || jiraState(item?.status)
}

function statusClass(item) {
  return STATUS_CLASSES[statusState(item)]
}

function statusDotClass(item) {
  return STATUS_DOT_CLASSES[statusState(item)]
}

function isCompleted(item) {
  const statusName = normalize(item?.status?.name)
  return ['released', 'completed', 'done', 'closed'].includes(statusName)
    || normalize(item?.status?.category) === 'done'
}

function statusLabel(item) {
  return item.status?.name || 'Unknown'
}

function visibleLabels(labels = []) {
  return labels.filter(label => normalize(label) !== 'release automation')
}

function isReleaseCard(child) {
  return lifecycleState(child?.labels) !== null || /^release\s/i.test(child.summary || '')
}

function isVersionBumpCard(child) {
  return !isReleaseCard(child) && /bump/i.test(child.summary || '')
}

function releaseCards(epic) {
  return (epic.children || []).filter(isReleaseCard)
}

function versionBumpCards(epic) {
  return (epic.children || []).filter(isVersionBumpCard)
}

function checklistCards(epic) {
  return (epic.children || []).filter(child => !isReleaseCard(child) && !isVersionBumpCard(child))
}

function jiraUrl(key) {
  return `https://redhat.atlassian.net/browse/${key}`
}

const filteredGroups = computed(() => {
  const groups = data.value?.groups || []
  const products = selectedProducts.value
  const statuses = selectedStatuses.value
  if (!products.size && !statuses.size) return groups
  return groups
    .filter(group => !products.size || products.has(group.key))
    .map(group => ({
      ...group,
      epics: statuses.size
        ? group.epics.filter(epic => statuses.has(statusState(epic)))
        : group.epics,
    }))
    .filter(group => group.epics.length > 0 || (products.has(group.key) && !statuses.size))
})

function formatDate(value) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString()
}
</script>

<template>
  <div class="space-y-6">
    <div>
      <h1 class="text-xl font-bold text-gray-900 dark:text-gray-100">Release status</h1>
      <p class="text-sm text-gray-500 dark:text-gray-400 mt-1">
        Ongoing release epics and readiness cards from Jira
      </p>
      <div aria-label="Status legend" class="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-[10px] text-gray-500 dark:text-gray-400">
        <span class="inline-flex items-center gap-1.5"><span class="h-2 w-2 rounded-full bg-amber-500"></span>Planned / not started</span>
        <span class="inline-flex items-center gap-1.5"><span class="h-2 w-2 rounded-full bg-blue-500"></span>Ready</span>
        <span class="inline-flex items-center gap-1.5"><span class="h-2 w-2 rounded-full bg-emerald-500"></span>Triggered / in progress</span>
        <span class="inline-flex items-center gap-1.5"><span class="h-2 w-2 rounded-full bg-green-300"></span>Released / completed</span>
        <span class="inline-flex items-center gap-1.5"><span class="h-2 w-2 rounded-full bg-red-500"></span>Failed</span>
        <span class="inline-flex items-center gap-1.5"><span class="h-2 w-2 rounded-full bg-gray-400"></span>Skipped</span>
      </div>
    </div>

    <section
      aria-labelledby="release-actions-heading"
      data-release-actions
      class="rounded-lg border border-gray-200 bg-white p-5 text-center dark:border-gray-700 dark:bg-gray-800 sm:p-6"
    >
      <h2 id="release-actions-heading" class="text-center text-lg font-bold text-gray-900 dark:text-gray-100">Release actions</h2>
      <div class="mt-5 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
        <button
          type="button"
          data-release-action="create-epic"
          :aria-expanded="activeAction === 'create-epic'"
          :aria-pressed="activeAction === 'create-epic'"
          @click="toggleAction('create-epic')"
          class="rounded-lg px-5 py-3 text-sm font-semibold shadow-sm transition focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2 dark:focus:ring-offset-gray-900"
          :class="!activeAction || activeAction === 'create-epic'
            ? 'bg-primary-600 text-white hover:bg-primary-700 dark:bg-primary-500 dark:hover:bg-primary-400'
            : 'bg-gray-100 text-gray-500 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600'"
        >
          Create release epic
        </button>
        <span class="group relative inline-flex" tabindex="0">
          <button
            type="button"
            data-release-action="trigger-release"
            :aria-expanded="activeAction === 'trigger-release'"
            :aria-pressed="activeAction === 'trigger-release'"
            @click="toggleAction('trigger-release')"
            class="rounded-lg px-5 py-3 text-sm font-semibold shadow-sm transition focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:ring-offset-2 dark:focus:ring-offset-gray-900"
            :class="!activeAction || activeAction === 'trigger-release'
              ? 'bg-emerald-600 text-white hover:bg-emerald-700 dark:bg-emerald-500 dark:hover:bg-emerald-400'
              : 'bg-gray-100 text-gray-500 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600'"
          >
            Trigger release
          </button>
        </span>
      </div>

      <Transition name="release-action-form">
        <form
          v-if="activeAction === 'create-epic'"
          data-release-form="create-epic"
          class="mx-auto mt-6 max-w-3xl text-left"
          @submit.prevent="submitCreateEpic"
        >
          <div class="mb-4 flex justify-end">
            <button
              type="button"
              aria-label="Close release action form"
              class="shrink-0 rounded-md px-2 py-1 text-xs font-medium text-gray-500 transition hover:bg-gray-100 hover:text-gray-700 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-gray-200"
              @click="closeAction"
            >
              Close
            </button>
          </div>
          <div v-if="releaseEpicLoading" class="mb-4 rounded-md border border-blue-200 bg-blue-50 p-3 text-sm text-blue-800 dark:border-blue-800 dark:bg-blue-900/20 dark:text-blue-200">
            Fetching release data. Please wait a moment...
          </div>
          <div v-else-if="releaseEpicOptionsError" class="mb-4 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-800 dark:bg-red-900/20 dark:text-red-300">
            {{ releaseEpicOptionsError }}
            <button type="button" class="ml-2 font-semibold underline" @click="loadReleaseEpicOptions">Retry</button>
          </div>
          <fieldset :disabled="releaseEpicLoading || !releaseEpicOptions" class="contents">
            <div class="grid gap-4 sm:grid-cols-2">
            <label class="text-sm font-medium text-gray-700 dark:text-gray-300">
              Product <span class="text-red-600 dark:text-red-400" aria-hidden="true">*</span>
              <select v-model="createProduct" name="product" required :disabled="!releaseEpicOptions" class="mt-1.5 w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900 outline-none transition focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 disabled:cursor-not-allowed disabled:bg-gray-100 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100 dark:disabled:bg-gray-700" @change="selectCreateProduct">
                <option value="" disabled>Choose a product</option>
                <option v-for="product in products" :key="product" :value="product">{{ product }}</option>
              </select>
            </label>
            <label class="text-sm font-medium text-gray-700 dark:text-gray-300">
              Branch <span class="text-red-600 dark:text-red-400" aria-hidden="true">*</span>
              <select v-model="createBranch" name="branch" required :disabled="!selectedProductMetadata()" class="mt-1.5 w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900 outline-none transition focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 disabled:cursor-not-allowed disabled:bg-gray-100 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100 dark:disabled:bg-gray-700" @change="selectCreateBranch">
                <option value="" disabled>Choose a branch</option>
                <option v-for="branch in (selectedProductMetadata()?.branches || [])" :key="branch.branch" :value="branch.branch">{{ branch.branch }}</option>
              </select>
              <span class="mt-1 block text-xs font-normal text-gray-500 dark:text-gray-400">Available release branches, including EA and fast channels.</span>
            </label>
            <label class="text-sm font-medium text-gray-700 dark:text-gray-300">
              Version <span class="text-red-600 dark:text-red-400" aria-hidden="true">*</span>
              <select v-model="createVersion" name="version" required :disabled="!selectedBranchMetadata()" class="mt-1.5 w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900 outline-none transition focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 disabled:cursor-not-allowed disabled:bg-gray-100 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100 dark:disabled:bg-gray-700">
                <option value="" disabled>Choose a version</option>
                <option v-for="version in (selectedBranchMetadata()?.configured_versions || [])" :key="version" :value="version">{{ version }}</option>
              </select>
              <span class="mt-1 block text-xs font-normal text-gray-500 dark:text-gray-400">Versions come directly from the selected branch.</span>
            </label>
            <label class="text-sm font-medium text-gray-700 dark:text-gray-300">
              Release type
              <select v-model="createReleaseType" name="release-type" class="mt-1.5 w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900 outline-none transition focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100">
                <option value="">Use the default or infer automatically</option>
                <option value="GA">GA</option>
                <option value="EA">EA</option>
              </select>
              <span class="mt-1 block text-xs font-normal text-gray-500 dark:text-gray-400">Leave blank to use the configured default or infer GA/EA from the branch.</span>
            </label>
            <label class="text-sm font-medium text-gray-700 dark:text-gray-300">
              Advisory type <span class="text-red-600 dark:text-red-400" aria-hidden="true">*</span>
              <select v-model="createAdvisoryType" name="advisory-type" required class="mt-1.5 w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900 outline-none transition focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100">
                <option value="RHEA">RHEA</option>
                <option value="RHBA">RHBA</option>
                <option value="RHSA">RHSA</option>
              </select>
            </label>
            <label class="text-sm font-medium text-gray-700 dark:text-gray-300 sm:col-span-2">
              Exclude components or variants
              <input name="exclude" type="text" placeholder="Comma-separated names, for example rubin,bootc-gaudi-iso-disk-image" class="mt-1.5 w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900 outline-none transition focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100" />
              <span class="mt-1 block text-xs font-normal text-gray-500 dark:text-gray-400">Optional exact component or variant names from the product configuration.</span>
            </label>
            <label class="text-sm font-medium text-gray-700 dark:text-gray-300 sm:col-span-2">
              Parent feature
              <select v-model="createFeatureMode" name="feature-mode" class="mt-1.5 w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900 outline-none transition focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100">
                <option value="auto">Auto-find a matching feature (default)</option>
                <option value="explicit">Use an explicit RHAISTRAT Feature key</option>
                <option value="create">Create a new RHAISTRAT Feature</option>
                <option value="none">Skip the parent feature</option>
              </select>
              <span class="mt-1 block text-xs font-normal text-gray-500 dark:text-gray-400">Feature lookup is based on Jira. Choose the explicit option only when you know the key.</span>
            </label>
            <label v-if="createFeatureMode === 'explicit'" class="text-sm font-medium text-gray-700 dark:text-gray-300 sm:col-span-2">
              RHAISTRAT Feature key <span class="text-red-600 dark:text-red-400" aria-hidden="true">*</span>
              <input v-model="createFeatureKey" name="feature" type="text" required placeholder="RHAISTRAT-12345" class="mt-1.5 w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900 outline-none transition focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100" />
            </label>
            <label v-if="createFeatureMode === 'create'" class="text-sm font-medium text-gray-700 dark:text-gray-300 sm:col-span-2">
              New Feature summary <span class="text-red-600 dark:text-red-400" aria-hidden="true">*</span>
              <input v-model="createFeatureSummary" name="feature-summary" type="text" required placeholder="RHEL AI 3.5 GA Release" class="mt-1.5 w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900 outline-none transition focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100" />
            </label>
            </div>
          </fieldset>
          <div v-if="releaseEpicState.error" class="mt-4 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-800 dark:bg-red-900/20 dark:text-red-300">
            {{ releaseEpicState.error }}
            <span v-if="releaseEpicState.createdKeys.length" class="mt-2 block">
              Created before the failure: {{ releaseEpicState.createdKeys.join(', ') }}
            </span>
          </div>
          <div v-if="releaseEpicState.duplicates.length" class="mt-4 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-200">
            <p class="font-semibold">Matching release Epics require confirmation:</p>
            <a v-for="duplicate in releaseEpicState.duplicates" :key="duplicate.key" :href="jiraUrl(duplicate.key)" target="_blank" rel="noopener" class="mt-1 block underline">{{ duplicate.key }} — {{ duplicate.summary }}</a>
            <p class="mt-2">Submit again to create another Epic.</p>
          </div>
          <div v-if="releaseEpicState.features.length" class="mt-4 rounded-md border border-blue-200 bg-blue-50 p-3 text-sm text-blue-800 dark:border-blue-800 dark:bg-blue-900/20 dark:text-blue-200">
            <label class="font-semibold">Choose a parent Feature or skip
              <select v-model="createFeatureKey" class="mt-2 block w-full rounded-md border border-blue-300 bg-white px-3 py-2 font-normal text-gray-900 dark:bg-gray-800 dark:text-gray-100" @change="createFeatureMode = createFeatureKey ? 'explicit' : 'none'">
                <option value="">Skip parent Feature</option>
                <option v-for="feature in releaseEpicState.features" :key="feature.key" :value="feature.key">{{ feature.key }} — {{ feature.summary }}</option>
              </select>
            </label>
          </div>
          <div v-if="releaseEpicState.result" class="mt-4 rounded-md border border-green-200 bg-green-50 p-3 text-sm text-green-800 dark:border-green-800 dark:bg-green-900/20 dark:text-green-200">
            Created release Epic <a :href="jiraUrl(releaseEpicState.result.epic.key)" target="_blank" rel="noopener" class="font-semibold underline">{{ releaseEpicState.result.epic.key }}</a>.
            <ul v-if="releaseEpicState.result.cards?.length" class="mt-2 list-disc pl-5">
              <li v-for="card in releaseEpicState.result.cards" :key="card.key">
                <a :href="jiraUrl(card.key)" target="_blank" rel="noopener" class="underline">{{ card.key }}</a> — {{ card.summary }}
              </li>
            </ul>
            <p v-if="releaseEpicState.result.warnings?.length" class="mt-2 font-semibold">{{ releaseEpicState.result.warnings.join(' ') }}</p>
            <p v-if="releaseEpicState.result.not_created?.length" class="mt-2">Not created by rule: {{ releaseEpicState.result.not_created.map(card => card.summary).join('; ') }}</p>
            <div v-if="releaseEpicState.result.failures?.length" class="mt-3 text-red-700 dark:text-red-300">
              <p class="font-semibold">Checklist cards that failed to create:</p>
              <ul class="mt-1 list-disc space-y-2 pl-5">
                <li v-for="failure in releaseEpicState.result.failures" :key="failure.summary">
                  <span class="font-medium">{{ failure.summary }}</span>
                  <span class="block">{{ failure.error || 'No error detail was returned.' }}</span>
                </li>
              </ul>
              <p class="mt-2">For further diagnostics, ask an Org Pulse administrator to check the application logs for <code>[release-epic] Checklist card creation failed</code> and Epic {{ releaseEpicState.result.epic.key }}.</p>
            </div>
          </div>
          <button type="submit" :disabled="releaseEpicState.loading || releaseEpicLoading || !releaseEpicOptions" class="mt-5 rounded-md bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:cursor-wait disabled:opacity-60">
            {{ releaseEpicState.loading ? 'Creating release epic...' : releaseEpicState.duplicates.length ? 'Confirm and create release epic' : 'Create release epic' }}
          </button>
        </form>
      </Transition>

      <Transition name="release-action-form">
        <form
          v-if="activeAction === 'trigger-release'"
          data-release-form="trigger-release"
          class="mx-auto mt-6 max-w-3xl text-left"
          @submit.prevent="submitTriggerRelease"
        >
          <div class="mb-4 flex justify-end">
            <button
              type="button"
              aria-label="Close release action form"
              class="shrink-0 rounded-md px-2 py-1 text-xs font-medium text-gray-500 transition hover:bg-gray-100 hover:text-gray-700 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-gray-200"
              @click="closeAction"
            >
              Close
            </button>
          </div>
           <div v-if="triggerOptionsLoading" class="rounded-md border border-blue-200 bg-blue-50 p-3 text-sm text-blue-800 dark:border-blue-800 dark:bg-blue-900/20 dark:text-blue-200">Loading authorized readiness cards...</div>
          <div v-else-if="triggerOptionsError" class="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-800 dark:bg-red-900/20 dark:text-red-300">{{ triggerOptionsError }} <button type="button" class="font-semibold underline" @click="loadTriggerOptions(true)">Retry</button></div>
          <fieldset v-else :disabled="triggerState.loading || !triggerOptions" class="space-y-4">
            <div class="grid gap-4 sm:grid-cols-2">
               <label class="text-sm font-medium text-gray-700 dark:text-gray-300 sm:col-span-2">
                 Readiness card <span class="text-red-600 dark:text-red-400" aria-hidden="true">*</span>
                 <select v-model="triggerCardKey" required class="mt-1.5 w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100" @change="selectTriggerCard">
                   <option value="" disabled>Choose a planned or failed readiness card</option>
                   <option v-for="card in (triggerOptions?.cards || [])" :key="card.key" :value="card.key">{{ card.key }} — {{ card.summary }} ({{ card.state }})</option>
                 </select>
               </label>
               <div v-if="selectedTriggerCard()" class="grid gap-2 rounded-md border border-gray-200 bg-gray-50/70 p-3 text-xs text-gray-600 dark:border-gray-700 dark:bg-gray-900/30 dark:text-gray-300 sm:col-span-2 sm:grid-cols-2">
                 <div><span class="font-semibold">Parent Epic:</span> <a :href="jiraUrl(selectedTriggerCard().parent.key)" target="_blank" rel="noopener" class="underline">{{ selectedTriggerCard().parent.key }}</a></div>
                 <div><span class="font-semibold">Application:</span> {{ selectedTriggerCard().parent.application }}</div>
                 <div><span class="font-semibold">Version:</span> {{ selectedTriggerCard().parent.version }}</div>
                 <div><span class="font-semibold">Branch:</span> {{ selectedTriggerCard().parent.branch }}</div>
                 <div><span class="font-semibold">Target:</span> {{ selectedTriggerCard().target }}</div>
                  <div><span class="font-semibold">Release type:</span> {{ selectedTriggerCard().parent.advisory_type }} <span class="text-gray-400">({{ selectedTriggerCard().parent.release_type }})</span></div>
               </div>
                <label class="text-sm font-medium text-gray-700 dark:text-gray-300 sm:col-span-2">
                  Input type
                  <select v-model="triggerInputType" class="mt-1.5 w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100">
                    <option value="image-list">image-list</option><option value="git-tag">git-tag</option><option value="commit-sha">commit-sha</option>
                  </select>
                </label>
                <div class="text-sm font-medium text-gray-700 dark:text-gray-300 sm:col-span-2">
                  <label for="trigger-input-value">Input value <span class="text-red-600 dark:text-red-400" aria-hidden="true">*</span></label>
                  <textarea id="trigger-input-value" v-model="triggerInputValue" required rows="3" :placeholder="triggerInputType === 'git-tag' ? 'exact configured Git tag' : triggerInputType === 'commit-sha' ? 'full or abbreviated SHA' : 'pullspecs or component=pullspec, one per line'" class="mt-1.5 w-full resize-y rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100"></textarea>
                  <details class="mt-2 rounded-md border border-gray-200 bg-gray-50 text-xs font-normal text-gray-700 dark:border-gray-700 dark:bg-gray-900/40 dark:text-gray-300">
                    <summary class="cursor-pointer select-none px-3 py-2 font-medium">How to fill the input value</summary>
                    <div class="space-y-3 border-t border-gray-200 px-3 py-3 dark:border-gray-700">
                      <template v-if="triggerInputType === 'image-list'">
                        <div class="grid gap-3">
                          <div class="space-y-1">
                            <p class="font-semibold">Raw pullspecs</p>
                            <p>Use when each repository matches one Ready component. Enter one per line or comma-separated.</p>
                            <pre class="overflow-x-auto rounded bg-white p-2 text-[11px] dark:bg-gray-800"><code>quay.io/aipcc/rhaiis/rocm-ubi9:3.6.0-fast.2-1790234469</code></pre>
                            <pre class="overflow-x-auto rounded bg-white p-2 text-[11px] dark:bg-gray-800"><code>quay.io/aipcc/rhaiis/rocm-ubi9@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef</code></pre>
                          </div>
                          <div class="space-y-1">
                            <p class="font-semibold">Explicit component mappings</p>
                            <p>Use when you want to name the component; add its family if the name is ambiguous.</p>
                            <pre class="overflow-x-auto rounded bg-white p-2 text-[11px] dark:bg-gray-800"><code>rocm=quay.io/aipcc/rhaiis/rocm-ubi9:3.6.0-fast.2-1790234469
bootc-gaudi:containers=&lt;pullspec&gt;</code></pre>
                          </div>
                        </div>
                      </template>
                      <template v-else-if="triggerInputType === 'git-tag'">
                        <p class="font-semibold">Git tag</p>
                        <p>Use one exact tag without spaces.</p>
                        <pre class="overflow-x-auto rounded bg-white p-2 text-[11px] dark:bg-gray-800"><code>3.6.0-fast.2</code></pre>
                      </template>
                      <template v-else>
                        <p class="font-semibold">Commit SHA</p>
                        <p>Use 7–64 hexadecimal characters.</p>
                        <pre class="overflow-x-auto rounded bg-white p-2 text-[11px] dark:bg-gray-800"><code>488e59cf0fdce2ab17f0358fd71cc8136d14aa94</code></pre>
                      </template>
                    </div>
                  </details>
                </div>
                <div class="text-sm font-medium text-gray-700 dark:text-gray-300">
                  <label for="trigger-components">Ready components <span class="text-red-600 dark:text-red-400" aria-hidden="true">*</span></label>
                  <textarea id="trigger-components" v-model="triggerComponents" required rows="2" placeholder="all or cuda, rocm, model-opt" class="mt-1.5 w-full resize-y rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100"></textarea>
                </div>
                <div class="text-sm font-medium text-gray-700 dark:text-gray-300">
                  <label for="trigger-skipped-components">Skipped components <span class="font-normal text-gray-500 dark:text-gray-400">(optional)</span></label>
                  <textarea id="trigger-skipped-components" v-model="triggerSkippedComponents" rows="2" placeholder="cuda, rocm, model-opt" class="mt-1.5 w-full resize-y rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100"></textarea>
                </div>
                <details class="w-full rounded-md border border-gray-200 bg-gray-50 text-xs font-normal text-gray-700 dark:border-gray-700 dark:bg-gray-900/40 dark:text-gray-300 sm:col-span-2">
                  <summary class="cursor-pointer select-none px-3 py-2 font-medium">Component list examples</summary>
                  <div class="space-y-3 border-t border-gray-200 px-3 py-3 dark:border-gray-700">
                    <p class="font-semibold">Ready</p>
                    <div class="flex flex-wrap gap-2"><code>all</code><code>cuda, rocm</code><code>cuda rocm</code><code>cuda, rocm model-opt</code><code>bootc-gaudi:containers</code></div>
                    <p class="font-semibold">Skipped</p>
                    <div class="flex flex-wrap gap-2"><code>bootc-gaudi:containers</code><code>bootc-gaudi-iso-disk-image:disk-images</code><code>bootc-gaudi-qcow2-disk-image:disk-images</code></div>
                  </div>
                </details>
              </div>
              <label v-if="selectedTriggerCard()?.parent.advisory_type === 'RHSA'" class="block text-sm font-medium text-gray-700 dark:text-gray-300">
                CVE list <span class="text-red-600 dark:text-red-400" aria-hidden="true">*</span>
                <textarea v-model="triggerCveList" required rows="3" placeholder="CVE-YYYY-NNNN (one per line)" class="mt-1.5 w-full resize-y rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100"></textarea>
                <span class="mt-1 block text-xs font-normal text-gray-500 dark:text-gray-400">One CVE per line.</span>
              </label>
             <label class="block text-sm font-medium text-gray-700 dark:text-gray-300">
               Additional context <span class="font-normal text-gray-500 dark:text-gray-400">(optional)</span>
               <textarea v-model="triggerUserPrompt" rows="3" placeholder="Additional context or special instructions for the AI agent" class="mt-1.5 w-full resize-y rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100"></textarea>
                <span class="mt-1 block text-xs font-normal text-gray-500 dark:text-gray-400">Additional context or special instructions for the AI agent. Put accelerator-specific CVE mapping here.</span>
             </label>
          </fieldset>
          <div v-if="triggerState.error" class="mt-4 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-800 dark:bg-red-900/20 dark:text-red-300">
            {{ triggerState.error }}
            <span v-if="triggerState.createdKeys?.length" class="mt-2 block">Created before the failure: {{ triggerState.createdKeys.join(', ') }}</span>
          </div>
          <div v-if="triggerState.decision" class="mt-4 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-200">
            <div v-if="triggerState.decision.type === 'candidate'"><p class="font-semibold">Choose the readiness card to use:</p><label v-for="candidate in triggerState.decision.candidates" :key="candidate.key" class="mt-2 block"><input type="radio" name="trigger-candidate" :value="candidate.key" @change="chooseTriggerCandidate(candidate.key)" /> <a :href="jiraUrl(candidate.key)" target="_blank" rel="noopener" class="underline">{{ candidate.key }}</a> — {{ candidate.summary }} ({{ candidate.state }})</label></div>
             <div v-else-if="triggerState.decision.type === 'split'"><p class="font-semibold">The selected card contains more components than this request.</p><button type="button" class="mr-2 mt-2 rounded border border-amber-500 px-2 py-1 font-semibold" @click="chooseTriggerSplit('split')">Split selected subset</button><button type="button" class="mt-2 rounded border border-amber-500 px-2 py-1 font-semibold" @click="chooseTriggerSplit('whole')">Use whole card</button></div>
              <div v-else-if="triggerState.decision.type === 'blocked-candidates'"><p>The selected cards still overlap. Resolve the component overlap in Jira before continuing.</p></div>
             <div v-else-if="['triggered', 'skip-duplicate'].includes(triggerState.decision.type)"><p>This action cannot continue because the selected components are already {{ triggerState.decision.type === 'triggered' ? 'in flight' : 'recorded as skipped' }}. Resolve the existing Jira card first.</p></div>
             <div v-else><p>{{ triggerState.decision.task?.comment || 'This action affects an existing readiness card.' }}</p><button type="button" class="mt-2 rounded border border-amber-500 px-2 py-1 font-semibold" @click="confirmTriggerDecision(triggerState.decision.type)">Confirm and continue</button></div>
          </div>
            <div v-if="triggerState.result" class="mt-4 rounded-md border border-green-200 bg-green-50 p-3 text-sm text-green-800 dark:border-green-800 dark:bg-green-900/20 dark:text-green-200">
              <p>Updated release readiness:</p>
              <span v-for="(task, index) in triggerState.result.tasks" :key="`${task.key}-${task.operation}-${task.state}-${index}`" class="mr-2">
                <a :href="jiraUrl(task.key)" target="_blank" rel="noopener" class="font-semibold underline">{{ task.key }}</a> ({{ task.operation }})
                <span v-for="component in mappedPullspecs(task)" :key="mappedPullspecKey(task, component)" class="mt-1 block text-xs">
                  Mapped <code>{{ component.pullspec }}</code> to <code>{{ componentToken(component) }}</code>
                </span>
              </span>
            </div>
            <button type="submit" :disabled="triggerState.loading || !triggerOptions" class="mt-5 rounded-md bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:cursor-wait disabled:opacity-60">{{ triggerState.loading ? 'Updating readiness...' : 'Apply release readiness' }}</button>
        </form>
      </Transition>
    </section>

    <p v-if="data?.demo" class="mt-6 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-900/20 dark:text-amber-200">
      Sample release and PR links for this local demo. Jira keys and PR numbers are illustrative; no production data is loaded.
    </p>
    <div data-release-filters class="mt-6 rounded-lg border border-gray-200 bg-gray-50/60 px-4 py-3 dark:border-gray-700 dark:bg-gray-800/60">
      <div class="flex items-center justify-between">
        <span class="text-[10px] font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Filters</span>
        <span v-if="linksLoading" class="text-xs text-gray-400 dark:text-gray-500" data-links-loading>Loading PR, PipelineRun, and log links…</span>
      </div>
      <div class="mt-2 flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by product">
        <span class="mr-1 text-xs font-medium text-gray-500 dark:text-gray-400">Product</span>
        <button
          v-for="group in (data?.groups || [])"
          :key="group.key"
          type="button"
          :data-filter-product="group.key"
          :aria-pressed="selectedProducts.has(group.key)"
          class="rounded-full border px-3 py-1 text-xs font-medium transition focus:outline-none focus:ring-2 focus:ring-primary-500"
          :class="selectedProducts.has(group.key)
            ? 'border-primary-600 bg-primary-600 text-white dark:border-primary-500 dark:bg-primary-500'
            : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700'"
          @click="toggleProduct(group.key)"
        >{{ group.label }}</button>
      </div>
      <div class="mt-2 flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by status">
        <span class="mr-1 text-xs font-medium text-gray-500 dark:text-gray-400">Status</span>
        <button
          v-for="state in STATUS_FILTER_OPTIONS"
          :key="state.value"
          type="button"
          :data-filter-status="state.value"
          :aria-pressed="selectedStatuses.has(state.value)"
          class="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition focus:outline-none focus:ring-2 focus:ring-primary-500"
          :class="selectedStatuses.has(state.value)
            ? 'border-primary-600 bg-primary-600 text-white dark:border-primary-500 dark:bg-primary-500'
            : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700'"
          @click="toggleStatus(state.value)"
        ><span class="h-2 w-2 rounded-full" :class="STATUS_DOT_CLASSES[state.value]"></span>{{ state.label }}</button>
      </div>
    </div>

    <div v-if="loading" class="space-y-4">
      <div v-for="i in 3" :key="i" class="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-5 animate-pulse">
        <div class="h-5 bg-gray-200 dark:bg-gray-700 rounded w-32 mb-4"></div>
        <div class="h-16 bg-gray-200 dark:bg-gray-700 rounded"></div>
      </div>
    </div>

    <div v-else-if="error" class="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg p-4">
      <p class="text-sm text-red-700 dark:text-red-300">{{ error }}</p>
    </div>

    <div v-else-if="!data || data.total === 0" class="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-6 text-sm text-gray-500 dark:text-gray-400">
      No ongoing release epics found.
    </div>

    <div v-else-if="filteredGroups.length === 0" class="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-6 text-sm text-gray-500 dark:text-gray-400">
      No releases match the current filters.
    </div>

    <div v-else class="space-y-6">
      <section
        v-for="group in filteredGroups"
        :key="group.key"
        class="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 overflow-hidden"
      >
        <div class="px-4 py-3 bg-gray-50 dark:bg-gray-900/50 border-b border-gray-200 dark:border-gray-700">
          <h2 class="text-base font-semibold text-gray-900 dark:text-gray-100">{{ group.label }}</h2>
        </div>

        <div v-if="group.epics.length === 0" class="px-4 py-5 text-sm text-gray-500 dark:text-gray-400">
          No ongoing releases.
        </div>

        <div v-for="epic in group.epics" :key="epic.key" class="border-b last:border-b-0 border-gray-200 p-4 sm:p-5 dark:border-gray-700">
          <div
            :data-tree-root="epic.key"
            :data-status-state="statusState(epic)"
            :role="epic.children.length > 0 ? 'button' : undefined"
            :tabindex="epic.children.length > 0 ? 0 : undefined"
            :aria-expanded="epic.children.length > 0 ? isEpicExpanded(epic.key) : undefined"
            :aria-controls="epic.children.length > 0 ? `release-cards-${epic.key}` : undefined"
            class="relative cursor-pointer rounded-xl border border-gray-200 bg-gradient-to-br from-white to-gray-50/80 p-4 shadow-sm transition hover:border-gray-300 hover:shadow-md focus:outline-none focus:ring-2 focus:ring-primary-500 dark:border-gray-700 dark:from-gray-800 dark:to-gray-900/50 dark:hover:border-gray-600"
            @click="epic.children.length > 0 && toggleEpic(epic.key)"
            @keydown.enter.prevent="epic.children.length > 0 && toggleEpic(epic.key)"
            @keydown.space.prevent="epic.children.length > 0 && toggleEpic(epic.key)"
          >
            <span :class="statusDotClass(epic)" class="absolute -left-1.5 top-5 h-3 w-3 rounded-full ring-4 ring-white dark:ring-gray-800"></span>
            <div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <a :href="jiraUrl(epic.key)" target="_blank" rel="noopener" class="font-semibold text-primary-600 dark:text-blue-400 hover:underline" @click.stop>
                    {{ epic.key }}
                  </a>
                  <span class="text-gray-900 dark:text-gray-100">{{ epic.summary }}</span>
                </div>
                <div class="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-500 dark:text-gray-400">
                  <span v-if="epic.details.version">Version {{ epic.details.version }}</span>
                  <span v-if="epic.details.target">Target: {{ epic.details.target }}</span>
                  <span>Updated {{ formatDate(epic.updated) }}</span>
                </div>
              </div>
              <div class="flex shrink-0 items-center gap-2 self-start">
                <span v-if="epic.children.length > 0" :data-epic-toggle="epic.key" aria-hidden="true" class="text-lg font-semibold leading-none text-gray-400 dark:text-gray-500">
                  {{ isEpicExpanded(epic.key) ? '-' : '+' }}
                </span>
                <span :data-status-badge="epic.key" class="inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-semibold" :class="statusClass(epic)" :data-status-category="epic.status.category">
                  {{ statusLabel(epic) }}
                </span>
              </div>
            </div>
            <div v-if="visibleLabels(epic.labels).length" class="mt-3 flex flex-wrap gap-1.5">
              <span v-for="label in visibleLabels(epic.labels)" :key="label" class="inline-flex items-center rounded-full bg-gray-100 px-2 py-0.5 text-[10px] text-gray-600 dark:bg-gray-700 dark:text-gray-300">
                {{ label }}
              </span>
            </div>
          </div>

          <div v-if="isEpicExpanded(epic.key) && epic.children.length === 0" class="ml-3 mt-4 text-sm text-gray-500 dark:text-gray-400">
            No child cards found.
          </div>
          <div v-show="isEpicExpanded(epic.key) && epic.children.length > 0" :id="`release-cards-${epic.key}`" class="relative ml-3 mt-4 border-l-2 border-gray-200 pl-5 dark:border-gray-700 sm:ml-5 sm:pl-7" data-tree-branch>
            <div class="space-y-3">
              <div
                v-for="child in releaseCards(epic)"
                :key="child.key"
                :data-tree-child="child.key"
                data-release-card="true"
                :data-status-state="statusState(child)"
                :data-completed="isCompleted(child)"
                :class="isCompleted(child) ? 'opacity-70' : ''"
                class="relative rounded-xl border border-gray-200 bg-gray-50/70 p-3 shadow-sm before:absolute before:-left-5 before:top-5 before:w-5 before:border-t-2 before:border-gray-200 dark:border-gray-700 dark:bg-gray-900/30 dark:before:border-gray-700 sm:p-4"
              >
                <span :class="statusDotClass(child)" class="absolute -left-[1.8125rem] top-3.5 h-3 w-3 rounded-full border-2 border-white dark:border-gray-800"></span>
                <div class="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
                  <div class="min-w-0 text-sm">
                    <a :href="jiraUrl(child.key)" target="_blank" rel="noopener" class="font-medium text-primary-600 dark:text-blue-400 hover:underline">{{ child.key }}</a>
                     <span class="ml-2 break-words text-gray-700 dark:text-gray-300" :class="isCompleted(child) ? 'line-through' : ''">{{ child.summary }}</span>
                  </div>
                  <span :data-status-badge="child.key" class="inline-flex shrink-0 items-center self-start rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap" :class="statusClass(child)" :data-status-category="child.status.category">
                    {{ statusLabel(child) }}
                  </span>
                </div>
                <div class="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-500 dark:text-gray-400">
                  <div class="flex flex-wrap gap-x-2 gap-y-1">
                    <span v-for="label in visibleLabels(child.labels)" :key="label" class="text-gray-600 dark:text-gray-300">{{ label }}</span>
                    <span v-if="visibleLabels(child.labels).length === 0" class="text-gray-400 dark:text-gray-500">—</span>
                  </div>
                  <span class="whitespace-nowrap">Updated {{ formatDate(child.updated) }}</span>
                </div>
                <div v-if="child.pull_requests?.length || child.pipeline_run" class="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
                  <a
                    v-for="pr in child.pull_requests"
                    :key="`${child.key}-pr-${pr.number}`"
                    :href="pr.url"
                    target="_blank"
                    rel="noopener"
                    :data-pr-link="pr.number"
                    class="inline-flex items-center gap-1 rounded-full border border-gray-200 px-2 py-0.5 font-medium text-primary-600 hover:bg-gray-50 dark:border-gray-600 dark:text-blue-400 dark:hover:bg-gray-700/40"
                  >PR #{{ pr.number }} <span class="font-normal text-gray-400 dark:text-gray-500">{{ pr.state }}</span></a>
                  <a
                    v-if="child.pipeline_run"
                    :href="child.pipeline_run.url"
                    target="_blank"
                    rel="noopener"
                    :data-pipelinerun-link="child.pipeline_run.name"
                    :title="`${child.pipeline_run.namespace}/${child.pipeline_run.name}`"
                    class="inline-flex items-center gap-1 rounded-full border border-gray-200 px-2 py-0.5 font-medium text-primary-600 hover:bg-gray-50 dark:border-gray-600 dark:text-blue-400 dark:hover:bg-gray-700/40"
                  >{{ child.pipeline_run.name }}</a>
                  <a
                    v-if="child.pipeline_run?.logs_url"
                    :href="child.pipeline_run.logs_url"
                    target="_blank"
                    rel="noopener"
                    :data-logs-link="child.pipeline_run.name"
                    class="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 font-medium text-amber-700 hover:bg-amber-100 dark:border-amber-700/60 dark:bg-amber-900/30 dark:text-amber-300 dark:hover:bg-amber-900/50"
                  >Logs</a>
                </div>
              </div>
            </div>
            <div v-if="versionBumpCards(epic).length" class="mt-3 space-y-2">
              <div
                v-for="child in versionBumpCards(epic)"
                :key="child.key"
                :data-tree-child="child.key"
                data-release-card="false"
                data-version-bump="true"
                :data-status-state="statusState(child)"
                :data-completed="isCompleted(child)"
                :class="isCompleted(child) ? 'opacity-70' : ''"
                class="relative rounded-lg border border-gray-200 bg-white p-2.5 shadow-sm before:absolute before:-left-5 before:top-4 before:w-5 before:border-t before:border-gray-200 dark:border-gray-700 dark:bg-gray-800 dark:before:border-gray-700"
              >
                <span :class="statusDotClass(child)" class="absolute -left-[1.9rem] top-3 h-2.5 w-2.5 rounded-full border-2 border-white dark:border-gray-800"></span>
                <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <div class="min-w-0 text-sm">
                    <a :href="jiraUrl(child.key)" target="_blank" rel="noopener" class="font-medium text-primary-600 dark:text-blue-400 hover:underline">{{ child.key }}</a>
                    <span class="ml-2 break-words text-gray-700 dark:text-gray-300" :class="isCompleted(child) ? 'line-through' : ''">{{ child.summary }}</span>
                  </div>
                  <span :data-status-badge="child.key" class="inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap" :class="statusClass(child)" :data-status-category="child.status.category">
                    {{ statusLabel(child) }}
                  </span>
                </div>
                <div v-if="child.pull_requests?.length" class="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
                  <a
                    v-for="pr in child.pull_requests"
                    :key="`${child.key}-pr-${pr.number}`"
                    :href="pr.url"
                    target="_blank"
                    rel="noopener"
                    :data-pr-link="pr.number"
                    class="inline-flex items-center gap-1 rounded-full border border-gray-200 px-2 py-0.5 font-medium text-primary-600 hover:bg-gray-50 dark:border-gray-600 dark:text-blue-400 dark:hover:bg-gray-700/40"
                  >PR #{{ pr.number }} <span class="font-normal text-gray-400 dark:text-gray-500">{{ pr.state }}</span></a>
                </div>
              </div>
            </div>
            <div v-if="checklistCards(epic).length" class="mt-1.5 space-y-0.5">
              <div
                v-for="child in checklistCards(epic)"
                :key="child.key"
                :data-tree-child="child.key"
                data-release-card="false"
                :data-status-state="statusState(child)"
                :data-completed="isCompleted(child)"
                :class="isCompleted(child) ? 'opacity-70' : ''"
                class="relative py-0.5 before:absolute before:-left-5 before:top-2.5 before:w-5 before:border-t before:border-gray-200 dark:before:border-gray-700"
              >
                <span :class="statusDotClass(child)" class="absolute -left-[1.8125rem] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-white dark:border-gray-800"></span>
                <div class="flex min-w-0 items-center justify-between gap-x-3">
                  <div class="flex min-w-0 items-baseline gap-2">
                    <a :href="jiraUrl(child.key)" target="_blank" rel="noopener" class="shrink-0 text-xs font-medium text-primary-600 dark:text-blue-400 hover:underline">{{ child.key }}</a>
                    <span class="truncate text-xs text-gray-600 dark:text-gray-400" :class="isCompleted(child) ? 'line-through' : ''">{{ child.summary }}</span>
                  </div>
                  <span :data-status-badge="child.key" class="inline-flex shrink-0 items-center rounded-full border px-1.5 py-0 text-[10px] font-medium whitespace-nowrap" :class="statusClass(child)" :data-status-category="child.status.category">
                    {{ statusLabel(child) }}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.release-action-form-enter-active,
.release-action-form-leave-active {
  transition: opacity 180ms ease, transform 180ms ease;
}

.release-action-form-enter-from,
.release-action-form-leave-to {
  opacity: 0;
  transform: translateY(-12px);
}
</style>
