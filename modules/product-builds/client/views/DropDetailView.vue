<script setup>
import { onMounted, inject, ref, computed, reactive, watch, nextTick } from 'vue'
import { useDropDetail } from '../composables/useDrops'
import { useArtifacts } from '../composables/useArtifacts'
import { apiRequest } from '@shared/client/services/api'
import { formatDate, envBadgeClass, archBadgeClass, konfluxStateBadgeClass, testStatusBadgeClass, testStatusLabel, formatDuration, getCommitUrl, getCommitUrlForRepo, getRegistryUrl, getQuayDirectTagUrl, getQuayAllTagsUrl, getDigestUrl } from '../utils/formatting'
import ChiBadge from '../components/ChiBadge.vue'
import DropTimeline from '../components/DropTimeline.vue'
import PersistentSearchBar from '../components/PersistentSearchBar.vue'

const BASE = '/modules/product-builds'
const nav = inject('moduleNav')
const { drop, changelog, metrics, loading, error, loadDrop, loadChangelog, loadMetrics } = useDropDetail()
const { artifacts, hasMore, loading: artifactsLoading, error: artifactsError, loadArtifacts } = useArtifacts()

const currentDropKey = computed(() => nav.params.value.key)
const wheelsData = reactive(new Map())
const wheelsRaw = reactive(new Map())
const packagesPopup = ref(null)
const packagesShowAll = reactive(new Set())

const productKey = computed(() => nav.params.value.product || '')

// Set when the drop is opened from a channel, so its images can be picked out
// of the drop's artifact list.
const channelName = computed(() => nav.params.value.channel || '')

function artifactRepo(key) {
  return String(key || '').split('/').pop().split(':')[0]
}

function isChannelArtifact(art) {
  return !!channelName.value && artifactRepo(art.key) === channelName.value
}

// Which drop the loaded artifact list belongs to. The previous drop's artifacts
// stay loaded until the next page resolves, so the banner and the scroll watcher
// have to know they are not this drop's images.
const artifactsDropKey = ref(null)

const channelArtifacts = computed(() =>
  artifactsDropKey.value === currentDropKey.value
    ? artifacts.value.filter(isChannelArtifact)
    : []
)
const firstChannelArtifactKey = computed(() => channelArtifacts.value[0]?.key || null)

function scrollToChannelArtifact() {
  nextTick(() => {
    document.getElementById('channel-artifact-anchor')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  })
}

function clearChannel() {
  nav.updateParams({ channel: undefined }, { push: false })
}

// Scroll to the channel's first image once per drop, after that drop's own
// artifacts land — not while the previous drop's artifacts are still loaded.
let scrolledTo = null
watch([currentDropKey, channelName, channelArtifacts], ([key, channel, list]) => {
  if (!key || !channel || !list.length) return
  const token = `${key}::${channel}`
  if (scrolledTo === token) return
  scrolledTo = token
  scrollToChannelArtifact()
})

function extractAccelerator(variant) {
  if (!variant) return null
  const first = variant.toLowerCase().split('-')[0]
  const match = first.match(/^[a-z]+/)
  return match ? match[0] : null
}

function isGenericDrop(name) {
  if (!name) return false
  const n = name.toLowerCase()
  if (/^v\d+(\.\d+)*-\d{6,}$/.test(n)) return true
  if (/^v\d+(?:\.\d+)+(?:\.\d{6,})$/.test(n)) return true
  if (/^v\d{6,}$/.test(n)) return true
  if (/^preview-\d{6,}$/.test(n)) return true
  if (/^[A-Z]+-\d+$/i.test(name)) return true
  return false
}

const NO_WARNING_PRODUCTS = new Set(['rhel-ai'])

const dropCommit = computed(() => {
  const first = artifacts.value.find(a => a.commit)
  return first || null
})

const acceleratorWarning = computed(() => {
  if (!drop.value || NO_WARNING_PRODUCTS.has(productKey.value)) return null
  if (isGenericDrop(drop.value.name)) return null
  const accels = new Set(artifacts.value.map(a => extractAccelerator(a.variant)).filter(Boolean))
  if (accels.size <= 1) return null
  return [...accels].join(', ')
})

const NO_WHEELS_PRODUCTS = new Set(['rhel-ai', 'builder-images', 'openshell'])

const wheelsFetched = new Set()

async function fetchWheelsForArtifacts() {
  if (NO_WHEELS_PRODUCTS.has(productKey.value)) return
  await Promise.all(
    artifacts.value
      .filter(a => a.type === 'containers' && !wheelsFetched.has(a.key))
      .map(async (a) => {
        wheelsFetched.add(a.key)
        try {
          const data = await apiRequest(`${BASE}/artifacts/${encodeURIComponent(a.key)}/wheels`)
          const wheels = Array.isArray(data) ? data : []
          if (wheels.length > 0) {
            const parsed = wheels.map(w => {
              try {
                const p = JSON.parse(w.constraints_file || '{}')
                return { key: w.key, main: p.main || [], all: p.all || [] }
              } catch { return { key: w.key, main: [], all: [] } }
            })
            const count = parsed.reduce((sum, w) => sum + w.all.length, 0)
            wheelsData.set(a.key, count)
            wheelsRaw.set(a.key, parsed)
          }
        } catch { /* skip */ }
      })
  )
}

watch(artifacts, (val) => {
  if (val.length > 0) fetchWheelsForArtifacts()
})

// The artifacts endpoint has no text search, so when a channel is in play keep
// paging through the drop until its images are loaded (or there is nothing left).
const MAX_CHANNEL_PAGES = 5

async function loadDropArtifacts(key, channel) {
  artifactsDropKey.value = null
  await loadArtifacts({ drop_key: key })
  // A newer drop took over while this page was in flight; drop it.
  if (currentDropKey.value !== key) return
  artifactsDropKey.value = key
  let pages = 0
  while (channel && currentDropKey.value === key && hasMore.value && pages < MAX_CHANNEL_PAGES && !artifacts.value.some(isChannelArtifact)) {
    await loadArtifacts({ drop_key: key, offset: artifacts.value.length }, { append: true })
    if (currentDropKey.value !== key) return
    pages += 1
  }
}

async function loadAll(key) {
  if (!key) return
  wheelsData.clear()
  wheelsRaw.clear()
  wheelsFetched.clear()
  expandedRows.clear()
  await loadDrop(key)
  loadDropArtifacts(key, channelName.value)
  loadChangelog(key)
  loadMetrics(key)
}

watch(currentDropKey, (key) => loadAll(key))
onMounted(() => loadAll(currentDropKey.value))

function navigateToArtifact(artifactKey) {
  nav.navigateTo('artifact-detail', { key: artifactKey, product: productKey.value })
}

function navigateToDrop(key) {
  nav.navigateTo('drop-detail', { key, product: productKey.value, channel: channelName.value || undefined })
}

function formatRelativeDate(dateString) {
  if (!dateString) return ''
  const diffMs = Date.now() - new Date(dateString)
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24))
  if (diffDays === 0) return 'today'
  if (diffDays === 1) return '1 day ago'
  if (diffDays < 30) return `${diffDays} days ago`
  const diffMonths = Math.floor(diffDays / 30)
  if (diffMonths === 1) return '1 month ago'
  if (diffMonths < 12) return `${diffMonths} months ago`
  const diffYears = Math.floor(diffDays / 365)
  return diffYears === 1 ? '1 year ago' : `${diffYears} years ago`
}

function getProdKey(art) {
  const names = art?.alternative_names
  if (!Array.isArray(names)) return null
  return names.find(n => n.startsWith('registry.redhat.io/')) || null
}

function downloadPackagesAsJson(artifactKey) {
  const parsed = wheelsRaw.get(artifactKey)
  if (!parsed) return
  const grouped = new Map()
  for (const w of parsed) {
    const sorted = [...w.all].sort()
    const k = JSON.stringify(sorted)
    if (grouped.has(k)) {
      grouped.get(k).wheel_keys.push(w.key)
    } else {
      grouped.set(k, { wheel_keys: [w.key], total_packages: sorted.length, packages: sorted })
    }
  }
  const json = JSON.stringify({ artifact_key: artifactKey, collections: [...grouped.values()], exported_at: new Date().toISOString() }, null, 2)
  const blob = new Blob([json], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${artifactKey.replace(/[/:.]/g, '_')}_packages.json`
  a.click()
  URL.revokeObjectURL(url)
}

function showPackages(artifactKey, event) {
  event.stopPropagation()
  const raw = wheelsRaw.get(artifactKey)
  if (!raw) return
  packagesShowAll.clear()
  packagesPopup.value = { artifactKey, wheels: raw }
}

function toggleShowAll(wheelKey) {
  if (packagesShowAll.has(wheelKey)) {
    packagesShowAll.delete(wheelKey)
  } else {
    packagesShowAll.add(wheelKey)
  }
}

const copiedKey = ref(null)
const expandedRows = reactive(new Set())
const copiedJson = ref(null)

function copyKey(key, event) {
  event.stopPropagation()
  navigator.clipboard.writeText(key)
  copiedKey.value = key
  setTimeout(() => { copiedKey.value = null }, 1500)
}

function toggleRow(key, event) {
  event.stopPropagation()
  if (expandedRows.has(key)) {
    expandedRows.delete(key)
  } else {
    expandedRows.add(key)
  }
}

function copyArtifactJson(art, event) {
  event.stopPropagation()
  navigator.clipboard.writeText(JSON.stringify(art, null, 2))
  copiedJson.value = art.key
  setTimeout(() => { copiedJson.value = null }, 1500)
}

function getAcceleratorInfo(artifact) {
  const labels = artifact?.labels || {}
  let accel = artifact?.variant ? artifact.variant.split('-')[0] : 'unknown'
  let runtime = null
  if (accel !== 'unknown') {
    runtime = labels[`com.redhat.aiplatform.${accel}_version`] || null
  }
  return {
    accel: accel || 'unknown',
    runtime: runtime || 'unknown',
    python: labels['com.redhat.aiplatform.python'] || 'unknown',
    baseImage: labels['com.redhat.aiplatform.image'] || null
  }
}

const totalColumns = 7
</script>

<template>
  <div class="space-y-6">
    <!-- Back button -->
    <button
      @click="nav.goBack()"
      class="text-sm text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 transition-colors"
    >&larr; Back</button>

    <!-- Loading / Error -->
    <div v-if="loading && !drop" class="text-sm text-gray-500 dark:text-gray-400">Loading drop…</div>
    <div v-if="error" class="text-sm text-red-600 dark:text-red-400">{{ error }}</div>

    <template v-if="drop">
      <!-- Header -->
      <div class="flex items-start justify-between gap-4">
        <div class="min-w-0">
          <h1 class="text-xl font-bold text-gray-900 dark:text-gray-100">Drop: {{ drop.name }}</h1>
          <div class="flex items-center gap-3 mt-2 text-sm text-gray-500 dark:text-gray-400 flex-wrap">
            <span>Version: <span class="text-gray-900 dark:text-gray-100">{{ drop.product_version }}</span></span>
            <span v-if="drop.git_branch">&middot; Branch: <span class="text-gray-900 dark:text-gray-100">{{ drop.git_branch }}</span></span>
            <span v-if="dropCommit">&middot; Commit:
              <a
                v-if="getCommitUrl(dropCommit)"
                :href="getCommitUrl(dropCommit)"
                target="_blank"
                rel="noopener noreferrer"
                class="font-mono text-primary-600 dark:text-blue-400 hover:underline"
              >{{ dropCommit.commit.slice(0, 8) }}</a>
              <span v-else class="font-mono text-gray-900 dark:text-gray-100">{{ dropCommit.commit.slice(0, 8) }}</span>
            </span>
          </div>
          <div v-if="drop.environments?.length" class="flex gap-1 mt-2">
            <span
              v-for="env in drop.environments"
              :key="env"
              class="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium"
              :class="envBadgeClass(env)"
            >{{ env }}</span>
          </div>
        </div>
        <PersistentSearchBar />
      </div>

      <!-- Release timing -->
      <div v-if="drop.release_timings?.length" class="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-4">
        <h3 class="text-sm font-semibold text-gray-900 dark:text-gray-100 mb-3">Release Timeline</h3>
        <div class="grid grid-cols-2 md:grid-cols-4 gap-4">
          <div v-for="timing in drop.release_timings" :key="timing.phase">
            <p class="text-xs text-gray-500 dark:text-gray-400 uppercase tracking-wider">{{ timing.phase }}</p>
            <p class="text-sm text-gray-900 dark:text-gray-100 mt-0.5">{{ formatDate(timing.timestamp) }}</p>
          </div>
        </div>
      </div>

      <!-- Artifacts -->
      <div>
        <div
          v-if="channelName"
          data-testid="drop-channel-note"
          class="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-primary-200 bg-primary-50 px-4 py-2.5 text-sm text-primary-800 dark:border-blue-800 dark:bg-blue-900/20 dark:text-blue-200"
        >
          <span>
            Channel <span class="font-semibold">{{ channelName }}</span>:
            <template v-if="channelArtifacts.length">
              {{ channelArtifacts.length }} {{ channelArtifacts.length === 1 ? 'image is' : 'images are' }} included in this drop<template v-if="hasMore"> so far</template>.
            </template>
            <template v-else-if="artifactsLoading">looking for its images…</template>
            <template v-else-if="hasMore">no image for this channel in the loaded artifacts.</template>
            <template v-else>no image for this channel in this drop.</template>
          </span>
          <button
            v-if="channelArtifacts.length"
            type="button"
            class="font-medium underline hover:no-underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
            @click="scrollToChannelArtifact"
          >{{ channelArtifacts.length === 1 ? 'Jump to it' : 'Jump to first' }}</button>
          <button
            type="button"
            class="ml-auto rounded text-xs font-medium text-primary-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 dark:text-blue-300"
            aria-label="Clear channel highlight"
            @click="clearChannel"
          >Clear</button>
        </div>
        <div v-if="artifactsLoading" class="text-sm text-gray-500 dark:text-gray-400">Loading artifacts…</div>
        <div v-else-if="artifactsError" class="text-sm text-red-600 dark:text-red-400">{{ artifactsError }}</div>
        <div v-else-if="artifacts.length === 0" class="text-sm text-gray-500 dark:text-gray-400">No artifacts for this drop.</div>
        <div v-else class="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 overflow-hidden">
          <table class="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
            <thead class="bg-gray-50 dark:bg-gray-900/50">
              <tr>
                <th class="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider w-[30%]">Artifact Key</th>
                <th class="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider w-[7%]">Links</th>
                <th class="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider w-[10%]">Architectures</th>
                <th class="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider w-[10%]">Environments</th>
                <th class="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider w-[10%]">Packages</th>
                <th class="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider w-[15%]">Created</th>
                <th class="w-[5%]"></th>
              </tr>
            </thead>
            <tbody class="divide-y divide-gray-200 dark:divide-gray-700">
              <template v-for="art in artifacts" :key="art.key">
                <tr
                  @click="toggleRow(art.key, $event)"
                  class="cursor-pointer transition-colors"
                  :class="isChannelArtifact(art)
                    ? 'bg-primary-50/70 hover:bg-primary-100/70 dark:bg-blue-900/20 dark:hover:bg-blue-900/30'
                    : 'hover:bg-gray-50 dark:hover:bg-gray-700/50'"
                  :id="art.key === firstChannelArtifactKey ? 'channel-artifact-anchor' : undefined"
                  :data-channel-match="isChannelArtifact(art) ? 'true' : undefined"
                >
                  <td class="px-4 py-3">
                    <div class="flex items-center gap-1.5">
                      <span
                        class="text-sm font-medium text-primary-600 dark:text-blue-400 truncate hover:underline"
                        @click.stop="navigateToArtifact(art.key)"
                      >{{ getProdKey(art) || art.key }}</span>
                      <span
                        v-if="isChannelArtifact(art)"
                        class="shrink-0 rounded bg-primary-100 px-1.5 py-0.5 text-[10px] font-medium text-primary-700 dark:bg-blue-900/40 dark:text-blue-300"
                      >Channel</span>
                      <button
                        @click="copyKey(getProdKey(art) || art.key, $event)"
                        class="shrink-0 p-0.5 rounded hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors"
                        title="Copy artifact key"
                      >
                        <svg v-if="copiedKey === (getProdKey(art) || art.key)" class="w-3.5 h-3.5 text-green-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7" /></svg>
                        <svg v-else class="w-3.5 h-3.5 text-gray-400 dark:text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" /></svg>
                      </button>
                    </div>
                  </td>
                  <td class="px-4 py-3" @click.stop>
                    <div class="flex items-center gap-1.5">
                      <template v-if="getProdKey(art)">
                        <a
                          :href="getRegistryUrl(getProdKey(art))"
                          target="_blank"
                          rel="noopener noreferrer"
                          class="text-primary-600 dark:text-blue-400 hover:text-primary-700 dark:hover:text-blue-300"
                          title="View production image in Red Hat Catalog"
                        >
                          <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" /></svg>
                        </a>
                        <a
                          :href="getRegistryUrl(getProdKey(art))"
                          target="_blank"
                          rel="noopener noreferrer"
                          class="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400 hover:bg-green-200 dark:hover:bg-green-900/50"
                          title="View production image in Red Hat Catalog"
                        >prod</a>
                      </template>
                      <template v-else>
                        <a
                          v-if="getQuayDirectTagUrl(art.key)"
                          :href="getQuayDirectTagUrl(art.key)"
                          target="_blank"
                          rel="noopener noreferrer"
                          class="text-primary-600 dark:text-blue-400 hover:text-primary-700 dark:hover:text-blue-300"
                          title="Direct link to this tag"
                        >
                          <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" /></svg>
                        </a>
                        <a
                          v-if="getQuayAllTagsUrl(art.key)"
                          :href="getQuayAllTagsUrl(art.key)"
                          target="_blank"
                          rel="noopener noreferrer"
                          class="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400 hover:bg-blue-200 dark:hover:bg-blue-900/50"
                          title="View all tags (old Quay.io UI)"
                        >all tags</a>
                        <a
                          v-if="!getQuayDirectTagUrl(art.key) && getRegistryUrl(art.key)"
                          :href="getRegistryUrl(art.key)"
                          target="_blank"
                          rel="noopener noreferrer"
                          class="text-primary-600 dark:text-blue-400 hover:text-primary-700 dark:hover:text-blue-300"
                          title="View in registry"
                        >
                          <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" /></svg>
                        </a>
                        <span v-if="!getQuayDirectTagUrl(art.key) && !getQuayAllTagsUrl(art.key) && !getRegistryUrl(art.key)" class="text-gray-400 dark:text-gray-500">—</span>
                      </template>
                    </div>
                  </td>
                  <td class="px-4 py-3">
                    <div class="flex gap-1 flex-wrap">
                      <span
                        v-for="arch in (art.archs || [])"
                        :key="arch"
                        class="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium"
                        :class="archBadgeClass(arch)"
                      >{{ arch }}</span>
                      <span v-if="!(art.archs || []).length" class="text-sm text-gray-400 dark:text-gray-500">—</span>
                    </div>
                  </td>
                  <td class="px-4 py-3">
                    <div class="flex gap-1 flex-wrap">
                      <span
                        v-for="env in (art.environments || [])"
                        :key="env"
                        class="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium"
                        :class="envBadgeClass(env)"
                      >{{ env }}</span>
                      <span v-if="!(art.environments || []).length" class="text-sm text-gray-400 dark:text-gray-500">—</span>
                    </div>
                  </td>
                  <td class="px-4 py-3 text-sm" @click.stop>
                    <div v-if="wheelsData.has(art.key)" class="inline-flex items-center gap-1">
                      <button
                        @click="showPackages(art.key, $event)"
                        class="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400 hover:bg-blue-200 dark:hover:bg-blue-900/50 cursor-pointer transition-colors"
                      >
                        <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" /></svg>
                        {{ wheelsData.get(art.key) }} packages
                      </button>
                      <button
                        @click="downloadPackagesAsJson(art.key)"
                        class="p-0.5 rounded hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors"
                        title="Download packages as JSON"
                      >
                        <svg class="w-3.5 h-3.5 text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" /></svg>
                      </button>
                    </div>
                    <span v-else class="text-gray-400 dark:text-gray-500">—</span>
                  </td>
                  <td class="px-4 py-3 text-sm text-gray-600 dark:text-gray-300">{{ formatDate(art.created_at) }}</td>
                  <td class="px-4 py-3 text-center" @click.stop>
                    <button
                      @click="toggleRow(art.key, $event)"
                      class="p-1 rounded hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors"
                      :aria-label="expandedRows.has(art.key) ? 'Collapse row' : 'Expand row'"
                    >
                      <svg
                        class="w-4 h-4 text-gray-500 dark:text-gray-400 transition-transform"
                        :class="{ 'rotate-90': expandedRows.has(art.key) }"
                        fill="none" stroke="currentColor" viewBox="0 0 24 24"
                      ><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7" /></svg>
                    </button>
                  </td>
                </tr>

                <!-- Expanded detail row -->
                <tr v-if="expandedRows.has(art.key)" class="bg-gray-50/50 dark:bg-gray-900/30">
                  <td :colspan="totalColumns" class="px-6 py-4">
                    <div class="relative">
                      <!-- Copy JSON button -->
                      <button
                        @click="copyArtifactJson(art, $event)"
                        class="absolute top-0 right-0 p-1 rounded hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors"
                        title="Copy raw JSON"
                      >
                        <svg v-if="copiedJson === art.key" class="w-4 h-4 text-green-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7" /></svg>
                        <svg v-else class="w-4 h-4 text-gray-400 dark:text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" /></svg>
                      </button>

                      <div class="grid grid-cols-1 md:grid-cols-2 gap-6 text-sm">
                        <!-- Left column: Platform / Runtime -->
                        <div class="space-y-2">
                          <h4 class="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Platform / Runtime Information</h4>
                          <div class="text-gray-700 dark:text-gray-300"><span class="font-medium text-gray-900 dark:text-gray-100">Variant:</span> {{ art.variant || 'unknown' }}</div>
                          <div class="text-gray-700 dark:text-gray-300"><span class="font-medium text-gray-900 dark:text-gray-100">Accelerator:</span> {{ getAcceleratorInfo(art).accel }}</div>
                          <div class="text-gray-700 dark:text-gray-300"><span class="font-medium text-gray-900 dark:text-gray-100">{{ getAcceleratorInfo(art).accel.toUpperCase() }} Runtime:</span> {{ getAcceleratorInfo(art).runtime }}</div>
                          <div class="text-gray-700 dark:text-gray-300"><span class="font-medium text-gray-900 dark:text-gray-100">Python:</span> {{ getAcceleratorInfo(art).python }}</div>
                          <div v-if="getAcceleratorInfo(art).baseImage" class="text-gray-700 dark:text-gray-300">
                            <span class="font-medium text-gray-900 dark:text-gray-100">Base Image:</span>
                            <span class="text-primary-600 dark:text-blue-400 hover:underline cursor-pointer ml-1" @click.stop="navigateToArtifact(getAcceleratorInfo(art).baseImage)">{{ getAcceleratorInfo(art).baseImage }}</span>
                            <button @click="copyKey(getAcceleratorInfo(art).baseImage, $event)" class="ml-1 p-0.5 rounded hover:bg-gray-200 dark:hover:bg-gray-600 inline-flex align-middle">
                              <svg v-if="copiedKey === getAcceleratorInfo(art).baseImage" class="w-3 h-3 text-green-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7" /></svg>
                              <svg v-else class="w-3 h-3 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" /></svg>
                            </button>
                          </div>
                          <div v-if="art.alternative_names?.length || getProdKey(art)" class="mt-3">
                            <span class="font-medium text-gray-900 dark:text-gray-100">Alternative Names:</span>
                            <div v-if="getProdKey(art)" class="ml-3 text-gray-600 dark:text-gray-400 mt-0.5">
                              - <a v-if="getRegistryUrl(art.key)" :href="getRegistryUrl(art.key)" target="_blank" rel="noopener noreferrer" class="font-mono text-xs text-primary-600 dark:text-blue-400 hover:underline" @click.stop>{{ art.key }}</a>
                              <span v-else class="font-mono text-xs">{{ art.key }}</span>
                              <button @click="copyKey(art.key, $event)" class="ml-1 p-0.5 rounded hover:bg-gray-200 dark:hover:bg-gray-600 inline-flex align-middle">
                                <svg v-if="copiedKey === art.key" class="w-3 h-3 text-green-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7" /></svg>
                                <svg v-else class="w-3 h-3 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" /></svg>
                              </button>
                            </div>
                            <div v-for="name in (art.alternative_names || []).filter(n => n !== getProdKey(art))" :key="name" class="ml-3 text-gray-600 dark:text-gray-400 mt-0.5">
                              - <a v-if="getRegistryUrl(name)" :href="getRegistryUrl(name)" target="_blank" rel="noopener noreferrer" class="font-mono text-xs text-primary-600 dark:text-blue-400 hover:underline" @click.stop>{{ name }}</a>
                              <span v-else class="font-mono text-xs">{{ name }}</span>
                              <button @click="copyKey(name, $event)" class="ml-1 p-0.5 rounded hover:bg-gray-200 dark:hover:bg-gray-600 inline-flex align-middle">
                                <svg v-if="copiedKey === name" class="w-3 h-3 text-green-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7" /></svg>
                                <svg v-else class="w-3 h-3 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" /></svg>
                              </button>
                            </div>
                          </div>
                          <div v-if="art.health_index" class="mt-3">
                            <span class="font-medium text-gray-900 dark:text-gray-100">Health Index:</span>
                            <div class="mt-1">
                              <ChiBadge :health-index="art.health_index" show-details />
                            </div>
                          </div>
                          <div v-if="art.drop_keys?.length" class="mt-3">
                            <span class="font-medium text-gray-900 dark:text-gray-100">Linked Drops:</span>
                            <div v-for="dk in art.drop_keys" :key="dk" class="ml-3 text-gray-600 dark:text-gray-400 mt-0.5">
                              - <span class="text-primary-600 dark:text-blue-400 hover:underline cursor-pointer font-mono text-xs" @click.stop="navigateToDrop(dk)">{{ dk }}</span>
                            </div>
                          </div>
                        </div>

                        <!-- Right column: Build / Technical -->
                        <div class="space-y-2">
                          <h4 class="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Build / Technical Information</h4>
                          <div class="text-gray-700 dark:text-gray-300"><span class="font-medium text-gray-900 dark:text-gray-100">Created:</span> {{ formatDate(art.created_at) }}</div>
                          <div v-if="art.source_branch" class="text-gray-700 dark:text-gray-300"><span class="font-medium text-gray-900 dark:text-gray-100">Source branch:</span> {{ art.source_branch }}</div>
                          <div class="text-gray-700 dark:text-gray-300">
                            <span class="font-medium text-gray-900 dark:text-gray-100">Commit:</span>
                            <template v-if="art.commit">
                              <a v-if="getCommitUrl(art)" :href="getCommitUrl(art)" target="_blank" rel="noopener noreferrer" class="font-mono text-primary-600 dark:text-blue-400 hover:underline ml-1" @click.stop>{{ art.commit }}</a>
                              <span v-else class="font-mono ml-1">{{ art.commit }}</span>
                              <button @click="copyKey(art.commit, $event)" class="ml-1 p-0.5 rounded hover:bg-gray-200 dark:hover:bg-gray-600 inline-flex align-middle">
                                <svg v-if="copiedKey === art.commit" class="w-3 h-3 text-green-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7" /></svg>
                                <svg v-else class="w-3 h-3 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" /></svg>
                              </button>
                            </template>
                            <span v-else class="ml-1">unknown</span>
                          </div>
                          <div class="text-gray-700 dark:text-gray-300">
                            <span class="font-medium text-gray-900 dark:text-gray-100">Digest:</span>
                            <template v-if="art.sha_digest">
                              <a v-if="getDigestUrl(art)" :href="getDigestUrl(art)" target="_blank" rel="noopener noreferrer" class="font-mono text-primary-600 dark:text-blue-400 hover:underline ml-1 break-all" @click.stop>{{ art.sha_digest }}</a>
                              <span v-else class="font-mono ml-1 break-all">{{ art.sha_digest }}</span>
                              <button @click="copyKey(art.sha_digest, $event)" class="ml-1 p-0.5 rounded hover:bg-gray-200 dark:hover:bg-gray-600 inline-flex align-middle">
                                <svg v-if="copiedKey === art.sha_digest" class="w-3 h-3 text-green-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7" /></svg>
                                <svg v-else class="w-3 h-3 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" /></svg>
                              </button>
                            </template>
                            <span v-else class="ml-1">no digest available</span>
                          </div>

                          <!-- SBOM Links -->
                          <template v-if="(art.type === 'containers' || art.type === 'base-images') && art.sbom_links">
                            <div v-if="art.sbom_links.length > 0 && !(art.sbom_links.length === 1 && !art.sbom_links[0].name && !art.sbom_links[0].atlas_url)" class="mt-3">
                              <span class="font-medium text-gray-900 dark:text-gray-100">Atlas SBOMs:</span>
                              <div v-for="(sbom, i) in art.sbom_links" :key="i" class="ml-3 mt-0.5">
                                - <a :href="sbom.atlas_url" target="_blank" rel="noopener noreferrer" class="text-primary-600 dark:text-blue-400 hover:underline" @click.stop>{{ sbom.name || sbom.atlas_url }}</a>
                              </div>
                            </div>
                            <div v-else-if="art.sbom_links.length === 1 && !art.sbom_links[0].name && !art.sbom_links[0].atlas_url" class="mt-3">
                              <span class="font-medium text-gray-900 dark:text-gray-100">Atlas SBOMs:</span>
                              <span class="text-red-600 dark:text-red-400 text-xs ml-1">Incompatible (Legacy SBOM - cannot be resolved)</span>
                            </div>
                            <div v-else-if="art.sbom_links.length === 0" class="mt-3">
                              <span class="font-medium text-gray-900 dark:text-gray-100">Atlas SBOMs:</span>
                              <span class="text-gray-400 dark:text-gray-500 text-xs ml-1">No SBOM links available</span>
                            </div>
                          </template>

                          <!-- Konflux Data -->
                          <template v-if="art.konflux_data">
                            <div v-if="art.konflux_data.component_name" class="mt-3 text-gray-700 dark:text-gray-300">
                              <span class="font-medium text-gray-900 dark:text-gray-100">Konflux Component:</span> {{ art.konflux_data.component_name }}
                            </div>
                            <div v-if="art.konflux_data.pipelinerun_name" class="text-gray-700 dark:text-gray-300">
                              <span class="font-medium text-gray-900 dark:text-gray-100">Konflux Pipeline Run:</span>
                              <a v-if="art.konflux_data.pipelinerun_url" :href="art.konflux_data.pipelinerun_url" target="_blank" rel="noopener noreferrer" class="text-primary-600 dark:text-blue-400 hover:underline ml-1" @click.stop>{{ art.konflux_data.pipelinerun_name }}</a>
                              <span v-else class="ml-1">{{ art.konflux_data.pipelinerun_name }}</span>
                            </div>
                            <div v-if="art.konflux_data.snapshot_name" class="text-gray-700 dark:text-gray-300">
                              <span class="font-medium text-gray-900 dark:text-gray-100">Konflux Snapshot:</span>
                              <a v-if="art.konflux_data.snapshot_url" :href="art.konflux_data.snapshot_url" target="_blank" rel="noopener noreferrer" class="text-primary-600 dark:text-blue-400 hover:underline ml-1" @click.stop>{{ art.konflux_data.snapshot_name }}</a>
                              <span v-else class="ml-1">{{ art.konflux_data.snapshot_name }}</span>
                            </div>
                            <div v-if="art.konflux_data.releases?.length" class="mt-2">
                              <span class="font-medium text-gray-900 dark:text-gray-100">Konflux Releases:</span>
                              <div v-for="(rel, ri) in art.konflux_data.releases" :key="ri" class="ml-3 mt-0.5 flex items-center gap-1.5 flex-wrap">
                                <span>-</span>
                                <a v-if="rel.url" :href="rel.url" target="_blank" rel="noopener noreferrer" class="text-primary-600 dark:text-blue-400 hover:underline" @click.stop>{{ rel.name }}</a>
                                <span v-else>{{ rel.name }}</span>
                                <span v-if="rel.release_plan" class="text-gray-400 dark:text-gray-500 text-xs">({{ rel.release_plan }})</span>
                                <span v-if="rel.state" class="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium" :class="konfluxStateBadgeClass(rel.state)">{{ rel.state }}</span>
                              </div>
                            </div>
                            <div v-if="art.konflux_data.tests?.length" class="mt-2">
                              <span class="font-medium text-gray-900 dark:text-gray-100">Integration Tests:</span>
                              <div v-for="(test, ti) in art.konflux_data.tests" :key="ti" class="ml-3 mt-0.5 flex items-center gap-1.5 flex-wrap">
                                <span>-</span>
                                <a v-if="test.pipelinerun_url" :href="test.pipelinerun_url" target="_blank" rel="noopener noreferrer" class="text-primary-600 dark:text-blue-400 hover:underline" @click.stop>{{ test.scenario }}</a>
                                <span v-else>{{ test.scenario }}</span>
                                <span v-if="test.status" class="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium" :class="testStatusBadgeClass(test.status)">{{ testStatusLabel(test.status) }}</span>
                                <span v-if="test.completion_time && test.start_time" class="text-gray-400 dark:text-gray-500 text-xs">({{ formatDuration(test.start_time, test.completion_time) }})</span>
                              </div>
                            </div>
                          </template>
                        </div>
                      </div>
                    </div>
                  </td>
                </tr>
              </template>
            </tbody>
          </table>
          <div v-if="acceleratorWarning" class="px-4 py-3 flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
            <svg class="w-3.5 h-3.5 text-blue-500 dark:text-blue-400 shrink-0" fill="currentColor" viewBox="0 0 20 20"><path fill-rule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a1 1 0 000 2v3a1 1 0 001 1h1a1 1 0 100-2v-3a1 1 0 00-1-1H9z" clip-rule="evenodd" /></svg>
            <span>This drop includes artifacts built for <span class="font-medium">{{ acceleratorWarning }}</span> accelerators. This can happen when multiple accelerator builds share the same commit.</span>
          </div>
        </div>
      </div>

      <!-- Timeline -->
      <div>
        <h3 class="text-sm font-semibold text-gray-900 dark:text-gray-100 mb-3">Build & Release Timeline</h3>
        <div v-if="!metrics" class="text-sm text-gray-500 dark:text-gray-400">No timeline data available.</div>
        <DropTimeline v-else :metrics="metrics" />
      </div>

      <!-- Changelog -->
      <div>
        <div class="flex items-center gap-2 mb-3">
          <h3 class="text-sm font-semibold text-gray-900 dark:text-gray-100">Changelog</h3>
          <span v-if="changelog?.changelogs?.length" class="bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400 text-xs font-medium px-2 py-0.5 rounded-full">
            {{ changelog.changelogs.reduce((s, cl) => s + cl.total_commits, 0) }} commits
          </span>
          <span v-if="changelog?.git_branch" class="bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300 text-xs font-medium px-2 py-0.5 rounded-full">
            branch: {{ changelog.git_branch }}
          </span>
        </div>
        <div v-if="!changelog?.changelogs?.length" class="text-sm text-gray-500 dark:text-gray-400">
          No changelog available — this may be the first drop or data is still being computed.
        </div>
        <div v-else class="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 divide-y divide-gray-100 dark:divide-gray-700">
          <p class="px-4 py-2 text-xs text-gray-400 dark:text-gray-500">Commits between consecutive drops on the same branch.</p>
          <div v-for="cl in changelog.changelogs" :key="cl.repository_key" class="px-4 py-3">
            <!-- Repo header -->
            <div class="flex items-center gap-2 mb-2">
              <span class="text-sm font-semibold text-gray-900 dark:text-gray-100">{{ cl.repository_key.split('/').pop() }}</span>
              <span class="bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400 text-xs font-medium px-1.5 py-0.5 rounded-full">
                {{ cl.total_commits }} {{ cl.total_commits === 1 ? 'commit' : 'commits' }}
              </span>
              <span v-if="cl.from_drop" class="text-xs text-gray-400 dark:text-gray-500">
                Changes since
                <button @click="navigateToDrop(cl.from_drop)" class="text-primary-600 dark:text-blue-400 hover:underline">{{ cl.from_drop }}</button>
              </span>
            </div>
            <!-- Commit rows -->
            <div class="space-y-0 divide-y divide-gray-100 dark:divide-gray-700/50">
              <div
                v-for="commit in [...cl.commits].sort((a, b) => new Date(b.committed_date) - new Date(a.committed_date))"
                :key="commit.sha"
                class="flex items-baseline gap-3 py-1.5 text-sm"
              >
                <a
                  v-if="cl.repository_url"
                  :href="getCommitUrlForRepo(cl.repository_url, commit.sha)"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="font-mono text-xs text-primary-600 dark:text-blue-400 hover:underline shrink-0"
                >{{ commit.short_id }}</a>
                <span v-else class="font-mono text-xs text-gray-400 dark:text-gray-500 shrink-0">{{ commit.short_id }}</span>
                <span class="flex-1 text-gray-700 dark:text-gray-300 truncate">{{ commit.title }}</span>
                <span class="text-xs text-gray-400 dark:text-gray-500 shrink-0">{{ commit.author_name }}</span>
                <span class="text-xs text-gray-400 dark:text-gray-500 shrink-0">{{ formatRelativeDate(commit.committed_date) }}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </template>

    <!-- Packages popup -->
    <teleport to="body">
      <div v-if="packagesPopup" class="fixed inset-0 z-50 flex items-center justify-center" @click="packagesPopup = null">
        <div class="absolute inset-0 bg-black/40"></div>
        <div class="relative bg-white dark:bg-gray-800 rounded-lg shadow-xl border border-gray-200 dark:border-gray-700 w-full max-w-2xl max-h-[80vh] flex flex-col" @click.stop>
          <div class="flex items-center justify-between px-5 py-4 border-b border-gray-200 dark:border-gray-700">
            <h3 class="text-sm font-semibold text-gray-900 dark:text-gray-100">Package Dependencies</h3>
            <button @click="packagesPopup = null" class="p-1 rounded hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors">
              <svg class="w-4 h-4 text-gray-500 dark:text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" /></svg>
            </button>
          </div>
          <div class="overflow-y-auto px-5 py-4 space-y-5">
            <div v-for="w in packagesPopup.wheels" :key="w.key">
              <div class="text-xs font-semibold text-gray-900 dark:text-gray-100 mb-2">{{ w.key }}</div>
              <div v-if="w.all.length === 0" class="text-xs text-gray-400 dark:text-gray-500">No packages</div>
              <template v-else>
                <div class="flex flex-wrap gap-1">
                  <span
                    v-for="pkg in (packagesShowAll.has(w.key) ? w.all : w.main)"
                    :key="pkg"
                    class="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-medium bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400"
                  >{{ pkg }}</span>
                </div>
                <div v-if="w.all.length > w.main.length" class="flex items-center gap-1.5 mt-2">
                  <button
                    @click="toggleShowAll(w.key)"
                    class="text-xs text-primary-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1"
                  >
                    {{ packagesShowAll.has(w.key) ? 'Show less' : `Show all (${w.all.length} packages)` }}
                    <svg class="w-3 h-3 transition-transform" :class="{ 'rotate-180': packagesShowAll.has(w.key) }" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7" /></svg>
                  </button>
                  <svg class="w-3.5 h-3.5 text-blue-500 dark:text-blue-400 cursor-help" fill="currentColor" viewBox="0 0 20 20" title="Packages shown by default are the key dependencies required for the wheel collection to function properly."><path fill-rule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a1 1 0 000 2v3a1 1 0 001 1h1a1 1 0 100-2v-3a1 1 0 00-1-1H9z" clip-rule="evenodd" /></svg>
                </div>
              </template>
            </div>
          </div>
        </div>
      </div>
    </teleport>
  </div>
</template>
