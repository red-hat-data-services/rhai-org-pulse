<template>
  <div data-ai-catalyst-view class="max-w-5xl mx-auto px-4 py-6">
    <!-- Loading -->
    <div v-if="loading" class="space-y-4" aria-busy="true">
      <div class="h-6 w-24 bg-gray-200 dark:bg-gray-700 rounded animate-pulse" />
      <div class="h-8 w-2/3 bg-gray-200 dark:bg-gray-700 rounded animate-pulse" />
      <div class="h-4 w-full bg-gray-200 dark:bg-gray-700 rounded animate-pulse" />
    </div>

    <!-- Error -->
    <div v-else-if="error" class="text-center py-12">
      <component :is="AlertCircleIcon" :size="40" class="mx-auto text-red-400 mb-3" />
      <p v-if="isNotFound" class="text-gray-600 dark:text-gray-400">Entry not found.</p>
      <p v-else class="text-gray-600 dark:text-gray-400 break-words">{{ error.message }}</p>
      <div class="mt-4 flex items-center justify-center gap-4">
        <button
          v-if="!isNotFound"
          class="px-4 py-2 text-sm font-medium text-white bg-primary-600 hover:bg-primary-700 rounded-lg"
          @click="load"
        >
          Retry
        </button>
        <button
          class="text-primary-600 dark:text-primary-400 hover:underline text-sm"
          @click="nav.goBack()"
        >
          Back to catalog
        </button>
      </div>
    </div>

    <!-- Entry detail -->
    <template v-else-if="entry">
      <!-- Back button -->
      <button
        class="inline-flex items-center gap-1 text-sm text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300 mb-4"
        @click="nav.goBack()"
      >
        <component :is="ArrowLeftIcon" :size="14" />
        Back to catalog
      </button>

      <!-- Title + summary -->
      <h1 class="text-2xl font-bold text-gray-900 dark:text-gray-100 mb-2 break-words">{{ entry.title }}</h1>
      <p
        v-if="publishedLabel"
        class="text-xs text-gray-500 dark:text-gray-400 mb-2"
      >Published {{ publishedLabel }}</p>
      <p v-if="summaryText" class="text-gray-600 dark:text-gray-400 mb-4 break-words">{{ summaryText }}</p>

      <!-- Links row: Showcase permalink and demo, compact and up front -->
      <div class="flex flex-wrap items-center gap-x-5 gap-y-2 mb-6">
        <a
          v-if="permalink"
          :href="permalink"
          target="_blank"
          rel="noopener noreferrer"
          class="inline-flex items-center gap-1.5 text-sm text-primary-600 dark:text-primary-400 hover:underline"
        >
          <component :is="ExternalLinkIcon" :size="14" />
          View on the AI Catalyst Showcase
        </a>
        <a
          v-if="safeDemoVideoUrl"
          :href="safeDemoVideoUrl"
          target="_blank"
          rel="noopener noreferrer"
          class="inline-flex items-center gap-1.5 text-sm text-primary-600 dark:text-primary-400 hover:underline"
        >
          <component :is="PlayCircleIcon" :size="14" />
          Open demo
        </a>
        <button
          v-if="embedUrl && !showEmbed"
          class="inline-flex items-center gap-1.5 text-sm text-primary-600 dark:text-primary-400 border border-primary-200 dark:border-primary-800 rounded-lg px-3 py-1 hover:bg-primary-50 dark:hover:bg-primary-900/20"
          @click="showEmbed = true"
        >
          <component :is="PlayCircleIcon" :size="14" />
          Play demo here
        </button>
      </div>

      <!-- Embedded player, only after an explicit click -->
      <div v-if="showEmbed && embedUrl" class="aspect-video rounded-xl overflow-hidden bg-black mb-6">
        <iframe
          :src="embedUrl"
          class="w-full h-full"
          frameborder="0"
          sandbox="allow-scripts allow-same-origin allow-popups"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
          allowfullscreen
          :title="`Demo video for ${entry.title}`"
        />
      </div>

      <!-- Problem + Solution panels -->
      <div v-if="prose.problem || prose.solution" class="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
        <div v-if="prose.problem" class="bg-white dark:bg-gray-800 rounded-xl border border-gray-100 dark:border-gray-700/60 p-5">
          <h2 class="text-sm font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-2">Customer Problem</h2>
          <p class="text-gray-700 dark:text-gray-300 text-sm break-words">{{ prose.problem.text }}</p>
        </div>
        <div v-if="prose.solution" class="bg-white dark:bg-gray-800 rounded-xl border border-gray-100 dark:border-gray-700/60 p-5">
          <h2 class="text-sm font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-2">Solution</h2>
          <p class="text-gray-700 dark:text-gray-300 text-sm break-words">{{ prose.solution.text }}</p>
        </div>
      </div>

      <!-- Architecture diagram, right after the solution -->
      <div v-if="entry.diagram" class="bg-white dark:bg-gray-800 rounded-xl border border-gray-100 dark:border-gray-700/60 p-5 mb-6">
        <h2 class="text-sm font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-3">Architecture</h2>
        <ArchitectureFlow :diagram="entry.diagram" />
      </div>

      <!-- Ancillary stories -->
      <div
        v-if="prose.openshift || prose.opensource || prose.ubi || prose.sales"
        class="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6"
      >
        <div v-for="section in storySections" :key="section.title" class="bg-white dark:bg-gray-800 rounded-xl border border-gray-100 dark:border-gray-700/60 p-5">
          <h2 class="text-sm font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-2">{{ section.title }}</h2>
          <p class="text-gray-700 dark:text-gray-300 text-sm break-words">{{ section.text }}</p>
        </div>
      </div>

      <!-- Known good with -->
      <div v-if="entry.knownGoodWith && entry.knownGoodWith.length" class="mb-6">
        <h2 class="text-sm font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-2">Known Good With</h2>
        <div class="flex flex-wrap gap-2">
          <PillBadge v-for="item in entry.knownGoodWith" :key="item" :label="item" variant="default" />
        </div>
      </div>

      <!-- Tags -->
      <div class="mb-6">
        <h2 class="text-sm font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-2">Tags</h2>
        <div class="flex flex-wrap gap-2">
          <PillBadge v-if="pillar" :label="pillar.title" :color="pillar.color" variant="strategy" />
          <PillBadge v-if="lineageLabel" :label="lineageLabel" variant="lineage" />
          <PillBadge v-for="tag in entry.customerNeedTags" :key="'n-' + tag" :label="tag" variant="need" />
          <PillBadge v-for="tag in entry.capabilityTags" :key="'c-' + tag" :label="tag" variant="capability" />
        </div>
      </div>

      <!-- Resources -->
      <div v-if="resourceLinks.length" class="bg-white dark:bg-gray-800 rounded-xl border border-gray-100 dark:border-gray-700/60 p-5">
        <h2 class="text-sm font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-3">Resources</h2>
        <ul class="space-y-2">
          <li v-for="link in resourceLinks" :key="link.url">
            <a
              :href="link.url"
              target="_blank"
              rel="noopener noreferrer"
              class="flex items-center gap-2 text-sm text-primary-600 dark:text-primary-400 hover:underline min-w-0"
            >
              <component :is="link.iconComponent" :size="14" class="shrink-0" />
              <span class="shrink-0">{{ link.label }}</span>
              <span class="truncate text-gray-500 dark:text-gray-400 text-xs min-w-0">{{ link.url }}</span>
            </a>
          </li>
        </ul>
      </div>
    </template>

    <!-- Missing or unfetchable without an error response -->
    <div v-else class="text-center py-12">
      <p class="text-gray-500 dark:text-gray-400">Entry not found.</p>
      <button
        class="mt-4 text-primary-600 dark:text-primary-400 hover:underline text-sm"
        @click="nav.goBack()"
      >
        Back to catalog
      </button>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, watch, inject } from 'vue'
import {
  ArrowLeft as ArrowLeftIcon,
  AlertCircle as AlertCircleIcon,
  PlayCircle as PlayCircleIcon,
  Github as GithubIcon,
  ExternalLink as ExternalLinkIcon,
  BookOpen as BookOpenIcon,
  Package as PackageIcon,
} from 'lucide-vue-next'
import { apiRequest } from '@shared/client/services/api'
import { useCategories } from '../composables/useCategories.js'
import { safeHttpUrl, videoEmbedUrl, showcasePermalink, formatPublishedDate } from '../url-guards.js'
import PillBadge from '../components/PillBadge.vue'
import ArchitectureFlow from '../components/ArchitectureFlow.vue'

const nav = inject('moduleNav')
const MODULE_API = '/modules/ai-catalyst/showcase'

const { cleanText } = useCategories()

const slug = computed(() => nav.params.value?.slug || '')

// Detail state is component-local: every mount refetches, a slug change
// invalidates earlier requests, and a catalog refresh can never leave a
// superseded entry on screen.
const entry = ref(null)
const pillar = ref(null)
const loading = ref(false)
const error = ref(null)
let requestId = 0

const showEmbed = ref(false)

async function load() {
  const id = ++requestId
  const value = slug.value
  // A new slug must never briefly show the previous entry.
  entry.value = null
  error.value = null
  showEmbed.value = false
  if (!value) {
    loading.value = false
    return
  }
  loading.value = true
  try {
    const data = await apiRequest(`${MODULE_API}/entries/${encodeURIComponent(value)}`)
    if (id !== requestId) return
    entry.value = data.entry || null
    pillar.value = data.pillar || null
  } catch (e) {
    if (id !== requestId) return
    error.value = e
  } finally {
    if (id === requestId) loading.value = false
  }
}

watch(slug, load, { immediate: true })

const isNotFound = computed(() => error.value?.status === 404)

const lineageLabels = {
  'pure-open-source': 'Open Source',
  'openshift-oriented': 'OpenShift',
  both: 'Open Source + OpenShift',
}

const lineageLabel = computed(() => entry.value ? lineageLabels[entry.value.lineage] || '' : '')

const permalink = computed(() => showcasePermalink(entry.value?.slug))

const publishedLabel = computed(() => formatPublishedDate(entry.value?.publishedAt))

const safeDemoVideoUrl = computed(() => safeHttpUrl(entry.value?.demoVideoUrl))
const embedUrl = computed(() => videoEmbedUrl(entry.value?.demoVideoUrl))

// Prose sections render only when non-blank, non-placeholder, and not a
// duplicate of an earlier section — feed rows repeat identical story text.
// Deduplication starts at the cleaned summary shown under the title.
const summaryText = computed(() => cleanText(entry.value?.shortSummary))

const prose = computed(() => {
  if (!entry.value) return {}
  const defs = [
    ['problem', 'Customer Problem', 'customerProblem'],
    ['solution', 'Solution', 'solutionSummary'],
    ['openshift', 'OpenShift Story', 'openshiftStory'],
    ['opensource', 'Open Source Story', 'openSourceStory'],
    ['ubi', 'UBI Story', 'ubiStory'],
    ['sales', 'Sales Notes', 'salesNotes'],
  ]
  const seen = new Set(summaryText.value ? [summaryText.value] : [])
  const result = {}
  for (const [key, title, field] of defs) {
    const text = cleanText(entry.value[field])
    if (!text || seen.has(text)) continue
    seen.add(text)
    result[key] = { title, text }
  }
  return result
})

const storySections = computed(() =>
  [prose.value.openshift, prose.value.opensource, prose.value.ubi, prose.value.sales].filter(Boolean)
)

function parseUrls(value) {
  if (!value) return []
  if (Array.isArray(value)) return value.filter(Boolean)
  return String(value).split('|').map(s => s.trim()).filter(Boolean)
}

const resourceLinks = computed(() => {
  if (!entry.value) return []
  const icons = { github: GithubIcon, package: PackageIcon, book: BookOpenIcon, external: ExternalLinkIcon }
  const links = []
  const add = (label, value, icon) => {
    for (const raw of parseUrls(value)) {
      const url = safeHttpUrl(raw)
      if (url) links.push({ label, url, iconComponent: icons[icon] })
    }
  }
  add('GitHub', entry.value.githubUrl, 'github')
  add('Quay', entry.value.quayUrl, 'package')
  add('Blog', entry.value.blogUrl, 'book')
  add('Org Pulse', entry.value.orgPulseUrl, 'external')
  add('Resource', entry.value.otherResourceUrls, 'external')
  return links
})
</script>
