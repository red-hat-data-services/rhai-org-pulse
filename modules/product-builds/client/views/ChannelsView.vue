<script setup>
import { ref, computed, onMounted, inject, watch, nextTick } from 'vue'
import {
  buildChannelsUrlPatch,
  hydrateChannelsFromParams,
  syncChannelsUrlParams
} from '../utils/channels-url-filters.js'
import { Search, ArrowUp, ArrowDown, ArrowUpDown } from 'lucide-vue-next'
import { useChannels } from '../composables/useChannels'
import {
  sortChannels,
  filterChannels,
  collectFilterOptions,
  stackLabel,
  osLabel,
  acceleratorMeta,
  NO_TORCH,
} from '../utils/channels'
import { formatShortDate } from '../utils/formatting'
import PersistentSearchBar from '../components/PersistentSearchBar.vue'
import ChannelMatrix from '../components/channels/ChannelMatrix.vue'
import ChannelDrawer from '../components/channels/ChannelDrawer.vue'
import ChannelName from '../components/channels/ChannelName.vue'
import ChannelFilterPill from '../components/channels/ChannelFilterPill.vue'

const nav = inject('moduleNav')
const { channels, source, asOf, loading, error, load } = useChannels()

const query = ref('')
const release = ref('')
const os = ref('')
const selectedAccelerators = ref([])
const selectedTorchVersions = ref([])
const selectedOsVersions = ref([])
const sortField = ref('')
const sortDirection = ref('asc')
const filterRestoreError = ref('')
let applyingFiltersFromUrl = false

function applyFiltersFromUrl() {
  applyingFiltersFromUrl = true
  const hydrated = hydrateChannelsFromParams(nav?.params?.value || {})
  filterRestoreError.value = hydrated.error || ''
  query.value = hydrated.search
  release.value = hydrated.release
  os.value = hydrated.os
  selectedAccelerators.value = [...hydrated.accelerators]
  selectedTorchVersions.value = [...hydrated.torchVersions]
  selectedOsVersions.value = [...hydrated.osVersions]
  sortField.value = hydrated.sort
  sortDirection.value = hydrated.sortDir
  nextTick(() => {
    applyingFiltersFromUrl = false
  })
}

function syncFiltersToUrl() {
  if (applyingFiltersFromUrl || !nav?.updateParams) return
  syncChannelsUrlParams(
    nav,
    buildChannelsUrlPatch({
      search: query.value,
      release: release.value,
      os: os.value,
      accelerators: selectedAccelerators.value,
      torchVersions: selectedTorchVersions.value,
      osVersions: selectedOsVersions.value,
      sort: sortField.value,
      sortDir: sortDirection.value
    })
  )
}

const TABLE_COLUMNS = [
  { field: 'name', label: 'Channel' },
  { field: 'accelerator', label: 'Accelerator' },
  { field: 'torch_version', label: 'Torch' },
  { field: 'rhel_version', label: 'OS' },
  { field: 'compatible_releases', label: 'Compatible releases' },
  { field: 'latest_drop', label: 'Latest RHAIBI drop' },
  { field: 'wheel_count', label: 'Wheels' },
]

const selectedName = computed(() => nav.params.value?.channel || null)

const sortedChannels = computed(() => sortChannels(channels.value, {
  field: sortField.value,
  direction: sortDirection.value,
}))
const filterOptions = computed(() => collectFilterOptions(channels.value))
const visibleChannels = computed(() => filterChannels(sortedChannels.value, {
  query: query.value,
  release: release.value,
  os: os.value,
}))
const visibleNames = computed(() => new Set(visibleChannels.value.map(c => c.name)))
const hasFilters = computed(() => !!(query.value || release.value || os.value))
const tableChannels = computed(() => filterChannels(visibleChannels.value, {
  accelerators: selectedAccelerators.value,
  torchVersions: selectedTorchVersions.value,
  osVersions: selectedOsVersions.value,
}))
const hasTableFilters = computed(() => !!(
  selectedAccelerators.value.length || selectedTorchVersions.value.length || selectedOsVersions.value.length
))
const torchOptions = computed(() => filterOptions.value.torchVersions.map(version => ({
  value: version,
  label: version === NO_TORCH ? 'No torch' : version,
})))
const osOptions = computed(() => filterOptions.value.osVersions.map(version => ({ value: version, label: osLabel(version) })))

// Drop filter values that no longer exist after a catalog reload (skip while empty/loading so URL-hydrated All channels filters survive).
watch(filterOptions, (opts) => {
  if (applyingFiltersFromUrl || loading.value || !channels.value.length) return
  let changed = false
  if (release.value && !opts.releases.includes(release.value)) {
    release.value = ''
    changed = true
  }
  if (os.value && !opts.osVersions.includes(os.value)) {
    os.value = ''
    changed = true
  }
  const nextAccelerators = selectedAccelerators.value.filter(value => opts.accelerators.some(option => option.value === value))
  const nextTorch = selectedTorchVersions.value.filter(value => opts.torchVersions.includes(value))
  const nextOs = selectedOsVersions.value.filter(value => opts.osVersions.includes(value))
  if (nextAccelerators.length !== selectedAccelerators.value.length) {
    selectedAccelerators.value = nextAccelerators
    changed = true
  }
  if (nextTorch.length !== selectedTorchVersions.value.length) {
    selectedTorchVersions.value = nextTorch
    changed = true
  }
  if (nextOs.length !== selectedOsVersions.value.length) {
    selectedOsVersions.value = nextOs
    changed = true
  }
  if (changed) syncFiltersToUrl()
})

onMounted(async () => {
  applyFiltersFromUrl()
  await load()
  applyFiltersFromUrl()
})

watch(
  () => nav?.params?.value,
  () => {
    if (applyingFiltersFromUrl) return
    applyFiltersFromUrl()
  },
  { deep: true, immediate: true }
)

watch(
  [
    query,
    release,
    os,
    selectedAccelerators,
    selectedTorchVersions,
    selectedOsVersions,
    sortField,
    sortDirection
  ],
  () => {
    syncFiltersToUrl()
  },
  { deep: true }
)

function openChannel(name) {
  nav.updateParams({ channel: name }, { push: false })
}

function closeChannel() {
  nav.updateParams({ channel: undefined }, { push: false })
}

function clearFilters() {
  query.value = ''
  release.value = ''
  os.value = ''
  clearTableFilters()
  sortField.value = ''
  sortDirection.value = 'asc'
  syncFiltersToUrl()
}

function clearTableFilters() {
  selectedAccelerators.value = []
  selectedTorchVersions.value = []
  selectedOsVersions.value = []
  syncFiltersToUrl()
}

function toggleSort(field) {
  if (sortField.value === field) {
    sortDirection.value = sortDirection.value === 'asc' ? 'desc' : 'asc'
  } else {
    sortField.value = field
    sortDirection.value = 'asc'
  }
  syncFiltersToUrl()
}

function viewBaseImages() {
  nav.navigateTo('base-images')
}

// Channel drops are RHAIBI base image drops, and a drop's pull spec is the
// artifact key the image is published under, so open that image directly.
function viewDrop(drop) {
  if (!drop?.key) return
  const product = drop.product_key || 'base-images'
  if (drop.pullspec) {
    nav.navigateTo('artifact-detail', { key: drop.pullspec, product })
    return
  }
  nav.navigateTo('drop-detail', { key: drop.key, product })
}
</script>

<template>
  <div class="space-y-6">
    <!-- Header -->
    <div class="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div class="max-w-2xl">
        <h1 class="text-xl font-bold text-gray-900 dark:text-gray-100">Channels</h1>
        <p class="mt-1 text-sm text-gray-500 dark:text-gray-400">
          Find the package channel that matches your accelerator, torch and OS.
        </p>
      </div>
      <PersistentSearchBar />
    </div>

    <p
      v-if="source === 'sample'"
      class="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-300"
      data-testid="channels-sample-note"
    >
      Sample data<template v-if="asOf"> as of {{ formatShortDate(asOf) }}</template>: this page shows a representative demo catalog.
      Index URLs and image pull specs are illustrative.
    </p>
    <p v-else-if="source === 'dashboard'" class="text-sm text-gray-500 dark:text-gray-400" data-testid="channels-source-note">
      Dashboard data<template v-if="asOf"> · Catalog updated {{ formatShortDate(asOf) }}</template>
    </p>

    <!-- Loading -->
    <div v-if="loading" class="space-y-4" aria-live="polite">
      <div class="h-80 rounded-xl border border-gray-100 bg-white p-5 animate-pulse dark:border-gray-700/60 dark:bg-gray-800">
        <div class="mb-4 h-4 w-48 rounded bg-gray-200 dark:bg-gray-700"></div>
        <div class="h-56 rounded bg-gray-100 dark:bg-gray-700/60"></div>
      </div>
    </div>

    <!-- Error -->
    <div v-else-if="error" class="rounded-lg border border-red-200 bg-red-50 p-4 dark:border-red-800 dark:bg-red-900/20">
      <p class="text-sm text-red-700 dark:text-red-300">Could not load channels: {{ error }}</p>
      <button type="button" class="mt-2 text-sm font-medium text-red-700 underline dark:text-red-300" @click="load()">Try again</button>
    </div>

    <div
      v-else-if="!channels.length"
      class="rounded-xl border border-gray-100 bg-white p-8 text-center text-sm text-gray-500 dark:border-gray-700/60 dark:bg-gray-800 dark:text-gray-400"
    >
      No channels are published yet.
    </div>

    <template v-else>
      <!-- Matrix -->
      <section class="rounded-xl border border-gray-100 bg-white p-5 shadow-sm dark:border-gray-700/60 dark:bg-gray-800">
        <div>
          <h2 class="text-base font-semibold text-gray-900 dark:text-gray-100">Accelerator and torch coverage</h2>
          <p class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
            Rows are accelerator stacks, columns are torch versions. Pick a channel to see its RHAIBI drops and wheels.
          </p>
        </div>

        <p
          v-if="filterRestoreError"
          class="mt-4 text-xs text-amber-700 dark:text-amber-300"
        >
          {{ filterRestoreError }}
        </p>

        <!-- Filters -->
        <div class="mt-4 flex flex-wrap items-center gap-2">
          <div class="relative w-full sm:w-64">
            <Search :size="14" class="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              v-model="query"
              type="search"
              placeholder="Search channels, e.g. cuda13.0"
              aria-label="Search channels"
              class="w-full rounded-lg border border-gray-300 bg-white py-1.5 pl-8 pr-3 text-sm text-gray-900 placeholder-gray-400 focus:border-primary-500 focus:ring-2 focus:ring-primary-500 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100 dark:placeholder-gray-500"
            />
          </div>
          <select
            v-model="release"
            aria-label="Compatible release"
            class="rounded-lg border border-gray-300 bg-white py-1.5 pl-2.5 pr-8 text-sm text-gray-700 focus:border-primary-500 focus:ring-2 focus:ring-primary-500 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200"
          >
            <option value="">Any release</option>
            <option v-for="r in filterOptions.releases" :key="r" :value="r">{{ r }}</option>
          </select>
          <select
            v-model="os"
            aria-label="Operating system"
            class="rounded-lg border border-gray-300 bg-white py-1.5 pl-2.5 pr-8 text-sm text-gray-700 focus:border-primary-500 focus:ring-2 focus:ring-primary-500 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200"
          >
            <option value="">Any OS</option>
            <option v-for="o in filterOptions.osVersions" :key="o" :value="o">{{ osLabel(o) }}</option>
          </select>
          <span v-if="hasFilters" class="text-xs text-gray-500 dark:text-gray-400" aria-live="polite">
            {{ visibleChannels.length }} of {{ channels.length }} match
            <button type="button" class="ml-1 font-medium text-primary-700 hover:underline dark:text-blue-400" @click="clearFilters">Clear filters</button>
          </span>
        </div>

        <div class="mt-4">
          <ChannelMatrix
            :channels="channels"
            :visible-names="visibleNames"
            :selected-name="selectedName"
            @select="openChannel"
          />
        </div>
      </section>

      <!-- Channel list -->
      <section class="rounded-xl border border-gray-100 bg-white shadow-sm dark:border-gray-700/60 dark:bg-gray-800" data-testid="all-channels">
        <div class="px-5 pt-5 pb-3">
          <h2 class="text-base font-semibold text-gray-900 dark:text-gray-100">All channels</h2>
          <div class="relative mt-3 flex flex-wrap items-center gap-2">
            <ChannelFilterPill
              id="channel-accelerator-filter"
              v-model="selectedAccelerators"
              label="Accelerator"
              :options="filterOptions.accelerators"
            />
            <ChannelFilterPill
              id="channel-torch-filter"
              v-model="selectedTorchVersions"
              label="Torch"
              :options="torchOptions"
            />
            <ChannelFilterPill
              id="channel-os-filter"
              v-model="selectedOsVersions"
              label="OS"
              :options="osOptions"
            />
            <span class="text-xs text-gray-500 dark:text-gray-400" role="status">
              {{ tableChannels.length }} of {{ visibleChannels.length }} channels
            </span>
            <button
              v-if="hasTableFilters"
              type="button"
              class="rounded text-xs font-medium text-primary-700 hover:underline focus-visible:ring-2 focus-visible:ring-primary-500 dark:text-blue-400"
              aria-label="Clear table filters"
              @click="clearTableFilters"
            >Clear filters</button>
          </div>
        </div>
        <div v-if="tableChannels.length" class="overflow-x-auto">
          <table class="w-full text-sm" data-testid="channels-table">
            <thead>
              <tr class="border-y border-gray-100 bg-gray-50 text-left text-xs text-gray-500 dark:border-gray-700 dark:bg-gray-900/40 dark:text-gray-400">
                <th
                  v-for="col in TABLE_COLUMNS"
                  :key="col.field"
                  scope="col"
                  class="py-2 font-medium"
                  :class="col.field === 'name' || col.field === 'wheel_count' ? 'px-5' : 'px-3'"
                  :aria-sort="sortField === col.field ? (sortDirection === 'asc' ? 'ascending' : 'descending') : undefined"
                >
                  <button
                    type="button"
                    class="flex w-full items-center gap-1 rounded text-left hover:text-gray-900 dark:hover:text-gray-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                    :class="[
                      col.field === 'wheel_count' ? 'justify-end' : '',
                      sortField === col.field ? 'text-primary-700 dark:text-blue-400' : '',
                    ]"
                    :aria-label="`Sort by ${col.label}`"
                    @click="toggleSort(col.field)"
                  >
                    {{ col.label }}
                    <component
                      :is="sortField === col.field ? (sortDirection === 'asc' ? ArrowUp : ArrowDown) : ArrowUpDown"
                      :size="12"
                      class="shrink-0"
                      aria-hidden="true"
                    />
                  </button>
                </th>
              </tr>
            </thead>
            <tbody class="divide-y divide-gray-100 dark:divide-gray-700/60">
              <tr
                v-for="channel in tableChannels"
                :key="channel.name"
                class="cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-700/40"
                :class="channel.name === selectedName ? 'bg-primary-50/60 dark:bg-blue-900/20' : ''"
                data-testid="channel-row"
                @click="openChannel(channel.name)"
              >
                <td class="px-5 py-2.5">
                  <button
                    type="button"
                    class="rounded text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                    @click.stop="openChannel(channel.name)"
                  >
                    <ChannelName :channel="channel" />
                  </button>
                </td>
                <td class="px-3 py-2.5 whitespace-nowrap">
                  <span class="inline-flex items-center gap-1.5">
                    <span class="h-2.5 w-1 rounded-full" :class="acceleratorMeta(channel.accelerator).rule" aria-hidden="true"></span>
                    <span class="text-gray-900 dark:text-gray-100">{{ stackLabel(channel) }}</span>
                  </span>
                </td>
                <td class="px-3 py-2.5 tabular-nums whitespace-nowrap" :class="channel.torch_version ? 'text-gray-900 dark:text-gray-100' : 'text-gray-400 dark:text-gray-500'">
                  {{ channel.torch_version || 'None' }}
                </td>
                <td class="px-3 py-2.5 whitespace-nowrap text-gray-700 dark:text-gray-300">{{ osLabel(channel.rhel_version) }}</td>
                <td class="px-3 py-2.5">
                  <span v-if="channel.compatible_releases?.length" class="text-gray-700 dark:text-gray-300">{{ channel.compatible_releases.join(', ') }}</span>
                  <span v-else class="text-gray-400 dark:text-gray-500">None yet</span>
                </td>
                <td class="px-3 py-2.5 whitespace-nowrap">
                  <template v-if="channel.latest_drop">
                    <span class="text-gray-900 dark:text-gray-100">{{ channel.latest_drop.name }}</span>
                    <span class="ml-1.5 text-xs text-gray-500 dark:text-gray-400">{{ formatShortDate(channel.latest_drop.created_at) }}</span>
                  </template>
                  <span v-else class="text-gray-400 dark:text-gray-500">None yet</span>
                </td>
                <td class="px-5 py-2.5 text-right tabular-nums text-gray-700 dark:text-gray-300">{{ channel.wheel_count }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-else class="px-5 pb-6 text-sm text-gray-500 dark:text-gray-400">
          No channels match these filters.
          <button type="button" class="ml-1 font-medium text-primary-700 hover:underline dark:text-blue-400" @click="clearFilters">Clear filters</button>
        </div>
      </section>
    </template>

    <ChannelDrawer
      :name="selectedName"
      :sample="source === 'sample'"
      @close="closeChannel"
      @view-base-images="viewBaseImages"
      @view-drop="viewDrop"
    />
  </div>
</template>
