<template>
  <div class="space-y-5">
    <header class="flex flex-wrap items-start justify-between gap-4">
      <div>
        <h2 class="text-2xl font-bold text-gray-900 dark:text-gray-100">Image to CC List</h2>
        <p class="mt-1 max-w-4xl text-sm text-gray-600 dark:text-gray-400">
          Effective Product Definitions CC lists by image. Overrides replace inherited module defaults.
        </p>
        <p v-if="snapshot" class="mt-1 text-xs text-gray-500 dark:text-gray-400">
          <a
            v-if="!stale"
            :href="commitUrl"
            target="_blank"
            rel="noopener noreferrer"
            class="font-mono text-primary-600 hover:underline dark:text-primary-400"
          >{{ shortSha }}</a>
          <span v-else class="font-mono">{{ shortSha }}</span>
          · fetched {{ formatDate(snapshot.source.fetchedAt) }}
        </p>
      </div>
      <div class="flex flex-wrap gap-2">
        <button
          type="button"
          :disabled="syncing"
          class="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-60 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700"
          @click="loadSnapshot(true)"
        >
          <RefreshCw :size="16" :class="{ 'animate-spin': syncing }" />
          {{ syncing ? 'Syncing…' : 'Refresh from Git' }}
        </button>
        <button
          type="button"
          :disabled="!canEdit"
          :title="editDisabledReason"
          class="inline-flex items-center gap-2 rounded-lg bg-primary-600 px-3 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:cursor-not-allowed disabled:bg-gray-300 disabled:text-gray-500 dark:disabled:bg-gray-700 dark:disabled:text-gray-400"
          @click="openEditor(selectedRow)"
        >
          <GitPullRequest :size="16" />
          Raise merge request
        </button>
      </div>
    </header>

    <div
      v-if="stale"
      class="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-900/20 dark:text-amber-200"
      role="alert"
    >
      <AlertTriangle :size="18" class="mt-0.5 shrink-0" />
      <div>
        <p class="font-semibold">Visible values are stale</p>
        <p>{{ error }} Source links and merge-request creation are disabled until Refresh from Git succeeds.</p>
      </div>
    </div>

    <div v-else-if="error && !snapshot" class="rounded-lg border border-red-300 bg-red-50 p-5 text-sm text-red-800 dark:border-red-800 dark:bg-red-900/20 dark:text-red-200">
      <p class="font-semibold">Product Definitions could not be loaded</p>
      <p class="mt-1">{{ error }}</p>
      <button class="mt-3 font-semibold underline" type="button" @click="loadSnapshot(true)">Try again</button>
    </div>

    <div v-if="loading" class="flex min-h-64 items-center justify-center rounded-xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800">
      <RefreshCw :size="28" class="animate-spin text-primary-600" />
      <span class="ml-3 text-sm text-gray-600 dark:text-gray-300">Reading Product Definitions at one commit…</span>
    </div>

    <template v-else-if="snapshot">
      <section class="rounded-xl border border-gray-200 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-800">
        <div class="border-b border-gray-200 p-4 dark:border-gray-700">
          <div class="inline-flex rounded-lg bg-orange-50 p-1 ring-1 ring-orange-200 dark:bg-orange-950/30 dark:ring-orange-800" role="tablist" aria-label="CC list type">
            <button
              v-for="tab in tabs"
              :key="tab.id"
              type="button"
              role="tab"
              :aria-selected="mode === tab.id"
              class="rounded-md px-4 py-2 text-sm font-semibold transition"
              :class="mode === tab.id
                ? 'bg-orange-600 text-white shadow-sm dark:bg-orange-500 dark:text-gray-950'
                : 'text-orange-800 hover:bg-orange-100 hover:text-orange-950 dark:text-orange-300 dark:hover:bg-orange-900/50 dark:hover:text-orange-100'"
              @click="mode = tab.id"
            >{{ tab.label }}</button>
          </div>
        </div>

        <div class="grid gap-4 p-4 md:grid-cols-3 xl:grid-cols-[1fr_1fr_2fr_auto]">
          <label class="block text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
            Module
            <select v-model="moduleFilter" class="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm normal-case text-gray-900 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100">
              <option value="">All modules</option>
              <option v-for="module in snapshot.filters.modules" :key="module" :value="module">{{ module }}</option>
            </select>
          </label>
          <label class="block text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
            Jira component
            <select v-model="componentFilter" class="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm normal-case text-gray-900 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100">
              <option value="">All components</option>
              <option v-for="component in componentOptions" :key="component" :value="component">{{ component }}</option>
            </select>
          </label>
          <label class="block text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
            Image name
            <span class="relative mt-1 block">
              <Search :size="16" class="pointer-events-none absolute left-3 top-2.5 text-gray-400" />
              <input v-model.trim="imageSearch" type="search" placeholder="Search images…" class="w-full rounded-lg border border-gray-300 bg-white py-2 pl-9 pr-3 text-sm normal-case text-gray-900 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100" />
            </span>
          </label>
          <button type="button" class="self-end rounded-lg border border-gray-300 px-3 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700" @click="clearFilters">
            Clear filters
          </button>
        </div>
      </section>

      <div class="flex flex-wrap items-center justify-between gap-3 text-sm text-gray-500 dark:text-gray-400">
        <div>
          <p>
            Showing {{ pageStart.toLocaleString() }}–{{ pageEnd.toLocaleString() }} of {{ filteredRows.length.toLocaleString() }} entries
            · {{ filteredComponentCount.toLocaleString() }} Jira components
          </p>
          <p v-if="selectedRow" class="mt-1">Selected: <span class="font-mono text-gray-700 dark:text-gray-200">{{ selectedRow.image }}</span></p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <label class="inline-flex items-center gap-2">
            <span>Rows per page</span>
            <select
              v-model.number="pageSize"
              data-testid="page-size"
              class="rounded-md border border-gray-300 bg-white px-2 py-1.5 text-sm text-gray-700 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200"
            >
              <option v-for="size in pageSizes" :key="size" :value="size">{{ size }}</option>
            </select>
          </label>
          <span class="min-w-24 text-center">Page {{ currentPage }} of {{ totalPages }}</span>
          <button
            type="button"
            data-testid="pagination-previous-top"
            :disabled="currentPage === 1"
            class="rounded-md border border-gray-300 p-1.5 text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700"
            aria-label="Previous page"
            @click="currentPage--"
          ><ChevronLeft :size="18" /></button>
          <button
            type="button"
            data-testid="pagination-next-top"
            :disabled="currentPage === totalPages"
            class="rounded-md border border-gray-300 p-1.5 text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700"
            aria-label="Next page"
            @click="currentPage++"
          ><ChevronRight :size="18" /></button>
        </div>
      </div>

      <section class="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-800">
        <div class="overflow-x-auto">
          <table class="min-w-[1180px] w-full text-left text-sm">
            <thead class="sticky top-0 z-10 bg-gray-100 text-xs uppercase tracking-wide text-gray-600 dark:bg-gray-900 dark:text-gray-300">
              <tr>
                <th class="px-4 py-3">Image</th>
                <th class="px-4 py-3">Jira component</th>
                <th class="px-4 py-3">Source</th>
                <th class="px-4 py-3">Stored value</th>
                <th class="px-4 py-3">Expanded people</th>
                <th class="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              <template v-for="group in groupedRows" :key="group.component">
                <tr class="border-y border-gray-200 bg-gray-50 dark:border-gray-700 dark:bg-gray-900/60">
                  <th colspan="6" class="px-4 py-2 text-sm font-bold text-gray-800 dark:text-gray-100">
                    {{ group.component }}
                    <span class="ml-2 font-normal text-gray-500 dark:text-gray-400">{{ group.rows.length }} {{ group.rows.length === 1 ? 'entry' : 'entries' }} on this page</span>
                  </th>
                </tr>
                <tr
                  v-for="row in group.rows"
                  :key="row.id"
                  class="border-b border-gray-100 align-top hover:bg-primary-50/40 dark:border-gray-700/60 dark:hover:bg-primary-900/10"
                  :class="selectedRow?.id === row.id ? 'bg-primary-50 dark:bg-primary-900/20' : ''"
                >
                  <td class="max-w-sm px-4 py-3">
                    <div class="flex flex-wrap items-center gap-2">
                      <p class="break-all font-mono text-xs font-semibold text-gray-900 dark:text-gray-100">{{ row.image }}</p>
                      <span v-if="row.isWildcard" class="rounded-full bg-orange-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-orange-800 dark:bg-orange-900/40 dark:text-orange-200">Wildcard</span>
                    </div>
                    <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">{{ row.module }}</p>
                  </td>
                  <td class="px-4 py-3 text-gray-700 dark:text-gray-200">
                    <p>{{ row.jiraComponent }}</p>
                    <p v-if="row.jiraSubComponent" class="mt-1 text-xs text-gray-500 dark:text-gray-400">Sub-component: {{ row.jiraSubComponent }}</p>
                  </td>
                  <td class="px-4 py-3">
                    <p class="text-xs font-semibold text-gray-700 dark:text-gray-200">{{ row.cc[mode].sourceType }}</p>
                    <a
                      v-if="!stale && row.cc[mode].sourceLocation"
                      :href="row.cc[mode].sourceLocation.url"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="mt-1 inline-flex items-center gap-1 text-xs text-primary-600 hover:underline dark:text-primary-400"
                    >{{ sourceName(row.cc[mode].sourceLocation) }} <ExternalLink :size="12" /></a>
                    <span v-else class="mt-1 block text-xs text-gray-400">Source unavailable while stale</span>
                  </td>
                  <td class="max-w-sm px-4 py-3">
                    <a
                      v-if="!row.cc[mode].storedValue.length && !stale && row.cc[mode].sourceLocation"
                      :href="row.cc[mode].sourceLocation.url"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="italic text-primary-600 hover:underline dark:text-primary-400"
                    >empty</a>
                    <span v-else-if="!row.cc[mode].storedValue.length" class="italic text-gray-400">empty</span>
                    <div v-else class="flex flex-wrap gap-1.5">
                      <template v-for="entry in row.cc[mode].storedValue" :key="entry">
                        <a
                          v-if="!stale"
                          :href="entrySource(row, entry)"
                          target="_blank"
                          rel="noopener noreferrer"
                          class="rounded bg-gray-100 px-2 py-1 font-mono text-xs text-gray-700 hover:bg-primary-100 hover:text-primary-800 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-primary-900/50"
                        >{{ entry }}</a>
                        <span v-else class="rounded bg-gray-100 px-2 py-1 font-mono text-xs text-gray-500 dark:bg-gray-700 dark:text-gray-300">{{ entry }}</span>
                      </template>
                    </div>
                    <details v-if="row.cc[mode].aliasDetails.length" class="mt-2 text-xs text-gray-600 dark:text-gray-300">
                      <summary class="cursor-pointer font-semibold text-primary-600 dark:text-primary-400">Alias details</summary>
                      <div v-for="alias in row.cc[mode].aliasDetails" :key="alias.name" class="mt-2 rounded border border-gray-200 p-2 dark:border-gray-600">
                        <p class="font-mono font-semibold">{{ alias.name }}</p>
                        <p class="mt-1">Stored: {{ alias.entries.join(', ') || 'empty' }}</p>
                        <p class="mt-1">Expanded: {{ alias.expandedPeople.join(', ') || 'empty' }}</p>
                      </div>
                    </details>
                  </td>
                  <td class="max-w-md px-4 py-3">
                    <div class="flex flex-wrap gap-1.5">
                      <span v-for="person in row.cc[mode].expandedPeople" :key="person" class="rounded-full bg-blue-50 px-2 py-1 text-xs text-blue-800 dark:bg-blue-900/30 dark:text-blue-200">{{ person }}</span>
                      <span v-if="!row.cc[mode].expandedPeople.length" class="italic text-gray-400">No people</span>
                    </div>
                    <p v-if="row.cc[mode].unknownAliases.length" class="mt-2 text-xs text-red-600 dark:text-red-400">Unknown: {{ row.cc[mode].unknownAliases.join(', ') }}</p>
                  </td>
                  <td class="px-4 py-3 text-right">
                    <button type="button" :disabled="stale" class="rounded-md border border-gray-300 px-2.5 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700" @click="selectAndEdit(row)">Edit</button>
                  </td>
                </tr>
              </template>
              <tr v-if="!groupedRows.length">
                <td colspan="6" class="px-4 py-16 text-center text-gray-500 dark:text-gray-400">No entries match these filters.</td>
              </tr>
            </tbody>
          </table>
        </div>
        <nav v-if="filteredRows.length" class="flex flex-wrap items-center justify-between gap-3 border-t border-gray-200 px-4 py-3 text-sm text-gray-600 dark:border-gray-700 dark:text-gray-300" aria-label="Image table pagination">
          <span>Showing {{ pageStart.toLocaleString() }}–{{ pageEnd.toLocaleString() }} of {{ filteredRows.length.toLocaleString() }}</span>
          <div class="flex items-center gap-2">
            <button
              type="button"
              data-testid="pagination-previous-bottom"
              :disabled="currentPage === 1"
              class="inline-flex items-center gap-1 rounded-md border border-gray-300 px-3 py-1.5 font-semibold hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-gray-600 dark:hover:bg-gray-700"
              @click="currentPage--"
            ><ChevronLeft :size="16" /> Previous</button>
            <span class="min-w-24 text-center">Page {{ currentPage }} of {{ totalPages }}</span>
            <button
              type="button"
              data-testid="pagination-next-bottom"
              :disabled="currentPage === totalPages"
              class="inline-flex items-center gap-1 rounded-md border border-gray-300 px-3 py-1.5 font-semibold hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-gray-600 dark:hover:bg-gray-700"
              @click="currentPage++"
            >Next <ChevronRight :size="16" /></button>
          </div>
        </nav>
      </section>
    </template>

    <div v-if="drawerOpen" class="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="Raise Product Definitions merge request">
      <button type="button" class="absolute inset-0 bg-black/40" aria-label="Close editor" @click="closeEditor"></button>
      <aside class="relative h-full w-full max-w-2xl overflow-y-auto bg-white p-6 shadow-2xl dark:bg-gray-900">
        <div class="flex items-start justify-between gap-3">
          <div>
            <h3 class="text-xl font-bold text-gray-900 dark:text-gray-100">Raise merge request</h3>
            <p class="mt-1 break-all font-mono text-xs text-gray-500 dark:text-gray-400">{{ editorRow?.image }}</p>
          </div>
          <button type="button" class="rounded p-1 text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800" @click="closeEditor"><X :size="20" /></button>
        </div>

        <div class="mt-6 space-y-5">
          <fieldset>
            <legend class="text-sm font-bold text-gray-900 dark:text-gray-100">Replacement scope</legend>
            <div class="mt-2 grid gap-2 sm:grid-cols-2">
              <label v-for="option in scopeOptions" :key="option.id" class="flex cursor-pointer items-start gap-2 rounded-lg border p-3 dark:border-gray-700" :class="editorScope === option.id ? 'border-primary-500 bg-primary-50 dark:border-primary-500 dark:bg-primary-900/20' : 'border-gray-200'">
                <input v-model="editorScope" type="radio" :value="option.id" class="mt-0.5" />
                <span><span class="block text-sm font-semibold text-gray-800 dark:text-gray-100">{{ option.label }}</span><span class="block text-xs text-gray-500 dark:text-gray-400">{{ option.help }}</span></span>
              </label>
            </div>
          </fieldset>

          <label v-if="editorScope === 'alias'" class="block text-sm font-bold text-gray-900 dark:text-gray-100">
            Existing alias
            <select v-model="editorAlias" class="mt-2 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal dark:border-gray-600 dark:bg-gray-800">
              <option v-for="alias in editableAliases" :key="alias" :value="alias">{{ alias }}</option>
            </select>
          </label>

          <label class="block text-sm font-bold text-gray-900 dark:text-gray-100">
            Replacement entries
            <span class="mt-1 block text-xs font-normal text-amber-700 dark:text-amber-300">One username, email, or existing +alias per line. This list replaces the current value; it is not additive.</span>
            <textarea v-model="editorEntries" rows="8" class="mt-2 w-full rounded-lg border border-gray-300 bg-white p-3 font-mono text-sm font-normal text-gray-900 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100" spellcheck="false"></textarea>
          </label>

          <label class="block text-sm font-bold text-gray-900 dark:text-gray-100">
            GitLab personal access token
            <span class="mt-1 block text-xs font-normal text-gray-500 dark:text-gray-400">Requires <code>api</code> scope. Kept only in this component's memory and cleared when this drawer closes.</span>
            <input v-model="personalToken" type="password" autocomplete="off" class="mt-2 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 font-mono text-sm font-normal dark:border-gray-600 dark:bg-gray-800" />
          </label>

          <div v-if="editorError" class="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800 dark:border-red-800 dark:bg-red-900/20 dark:text-red-200">{{ editorError }}</div>

          <div class="flex flex-wrap gap-2">
            <button type="button" :disabled="previewing || !personalToken" class="rounded-lg bg-primary-600 px-4 py-2 text-sm font-bold text-white hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-50" @click="previewChange">
              {{ previewing ? 'Previewing…' : 'Preview exact diff' }}
            </button>
            <button v-if="preview" type="button" :disabled="submitting" class="rounded-lg bg-green-700 px-4 py-2 text-sm font-bold text-white hover:bg-green-800 disabled:cursor-not-allowed disabled:opacity-50" @click="createMergeRequest">
              {{ submitting ? 'Creating…' : `Create via ${preview.access.strategy}` }}
            </button>
          </div>

          <section v-if="preview" class="space-y-4 rounded-xl border border-gray-200 p-4 dark:border-gray-700">
            <div class="text-sm text-gray-700 dark:text-gray-200">
              <p><strong>GitLab:</strong> {{ preview.identity.name }} (@{{ preview.identity.username }})</p>
              <p><strong>File:</strong> <code>{{ preview.sourceFile }}</code></p>
              <p><strong>Affected entries:</strong> {{ preview.affectedImages.length || 'alias references below' }}</p>
            </div>
            <ul class="list-disc space-y-1 pl-5 text-sm text-amber-800 dark:text-amber-200"><li v-for="warning in preview.warnings" :key="warning">{{ warning }}</li></ul>
            <details v-if="preview.aliasReferences.length" open>
              <summary class="cursor-pointer text-sm font-bold text-gray-800 dark:text-gray-100">Alias references ({{ preview.aliasReferences.length }})</summary>
              <ul class="mt-2 max-h-40 overflow-y-auto text-xs text-gray-600 dark:text-gray-300"><li v-for="reference in preview.aliasReferences" :key="`${reference.file}:${reference.pointer}`">{{ reference.module ? `${reference.module} · ${reference.image || reference.field} · ${reference.mode}` : `${reference.file}:${reference.line || '?'} · ${reference.pointer}` }}</li></ul>
            </details>
            <pre class="max-h-96 overflow-auto rounded-lg bg-gray-950 p-4 text-xs text-gray-100">{{ preview.diff }}</pre>
          </section>

          <div v-if="mergeRequest" class="rounded-lg border border-green-300 bg-green-50 p-4 text-sm text-green-900 dark:border-green-800 dark:bg-green-900/20 dark:text-green-200">
            Merge request {{ mergeRequest.reused ? 'already existed' : 'created' }}.
            <a :href="mergeRequest.url" target="_blank" rel="noopener noreferrer" class="ml-1 font-bold underline">Open merge request</a>
          </div>
        </div>
      </aside>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { AlertTriangle, ChevronLeft, ChevronRight, ExternalLink, GitPullRequest, RefreshCw, Search, X } from 'lucide-vue-next'
import { apiRequest } from '@shared/client/services/api'
import { useImpersonation } from '@shared/client/composables/useImpersonation'

const API_BASE = '/modules/releases/product-definitions/image-cc'
const tabs = [
  { id: 'embargoed', label: 'Embargoed CC' },
  { id: 'nonEmbargoed', label: 'Non-embargoed CC' }
]
const { isImpersonating } = useImpersonation()

const snapshot = ref(null)
const loading = ref(true)
const syncing = ref(false)
const stale = ref(false)
const error = ref('')
const mode = ref('embargoed')
const moduleFilter = ref('')
const componentFilter = ref('')
const imageSearch = ref('')
const selectedRow = ref(null)
const pageSizes = [25, 50, 100]
const pageSize = ref(25)
const currentPage = ref(1)

const drawerOpen = ref(false)
const editorRow = ref(null)
const editorScope = ref('image')
const editorAlias = ref('')
const editorEntries = ref('')
const personalToken = ref('')
const preview = ref(null)
const previewing = ref(false)
const submitting = ref(false)
const editorError = ref('')
const mergeRequest = ref(null)
const clientRequestId = ref('')

const shortSha = computed(() => snapshot.value?.source.commitSha?.slice(0, 10) || '')
const commitUrl = computed(() => `https://gitlab.cee.redhat.com/prodsec/product-definitions/-/tree/${snapshot.value?.source.commitSha || 'master'}`)
const canEdit = computed(() => !!snapshot.value && !!selectedRow.value && !stale.value && !isImpersonating.value && snapshot.value.capabilities?.canCreateMergeRequest !== false)
const editDisabledReason = computed(() => {
  if (!selectedRow.value) return 'Select an image row first'
  if (stale.value) return 'Refresh from Git before editing'
  if (isImpersonating.value) return 'Editing is disabled while impersonating'
  if (snapshot.value?.capabilities?.demoMode) return 'Editing is disabled in demo mode'
  return ''
})

const componentOptions = computed(() => {
  const rows = snapshot.value?.rows || []
  return [...new Set(rows.filter(row => !moduleFilter.value || row.module === moduleFilter.value).map(row => row.jiraComponentDisplay))].sort()
})

function globToRegExp(pattern) {
  let output = '^'
  for (let index = 0; index < pattern.length; index++) {
    const char = pattern[index]
    if (char === '*') {
      output += '.*'
    } else if (char === '?') {
      output += '.'
    } else if (char === '[') {
      const end = pattern.indexOf(']', index + 1)
      if (end === -1) {
        output += '\\['
      } else {
        let body = pattern.slice(index + 1, end)
        if (body.startsWith('!')) body = `^${body.slice(1)}`
        else if (body.startsWith('^')) body = `\\${body}`
        output += `[${body}]`
        index = end
      }
    } else {
      output += char.replace(/[\\^$+.|(){}]/g, '\\$&')
    }
  }
  return new RegExp(`${output}$`)
}

const filteredRows = computed(() => {
  const search = imageSearch.value.toLowerCase()
  return (snapshot.value?.rows || []).filter(row => {
    if (moduleFilter.value && row.module !== moduleFilter.value) return false
    if (componentFilter.value && row.jiraComponentDisplay !== componentFilter.value) return false
    const image = row.image.toLowerCase()
    if (search && !image.includes(search) && !(row.isWildcard && globToRegExp(image).test(search))) return false
    return true
  })
})

const sortedRows = computed(() => [...filteredRows.value].sort((a, b) => (
  a.jiraComponentDisplay.localeCompare(b.jiraComponentDisplay) || a.image.localeCompare(b.image)
)))
const filteredComponentCount = computed(() => new Set(filteredRows.value.map(row => row.jiraComponentDisplay)).size)
const totalPages = computed(() => Math.max(1, Math.ceil(filteredRows.value.length / pageSize.value)))
const pageStart = computed(() => filteredRows.value.length ? ((currentPage.value - 1) * pageSize.value) + 1 : 0)
const pageEnd = computed(() => Math.min(currentPage.value * pageSize.value, filteredRows.value.length))
const paginatedRows = computed(() => sortedRows.value.slice(pageStart.value ? pageStart.value - 1 : 0, pageEnd.value))

const groupedRows = computed(() => {
  const groups = new Map()
  for (const row of paginatedRows.value) {
    const key = row.jiraComponentDisplay
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(row)
  }
  return [...groups.entries()].map(([component, rows]) => ({
    component,
    rows
  }))
})

const editableAliases = computed(() => editorRow.value?.cc[mode.value].storedValue.filter(entry => entry.startsWith('+')) || [])
const scopeOptions = computed(() => [
  editorRow.value?.isWildcard
    ? { id: 'image', label: 'This wildcard pattern', help: 'Replace this existing wildcard override.' }
    : { id: 'image', label: 'This image', help: 'Create or replace the exact image override.' },
  { id: 'component', label: 'This Jira component', help: 'Replace every concrete image in this module with the same Jira component.' },
  { id: 'module', label: 'Whole module', help: 'Replace the module-level default list.' },
  ...(editableAliases.value.length ? [{ id: 'alias', label: 'An alias', help: 'Replace an existing alias and review all repository references.' }] : [])
])

async function loadSnapshot(sync = false) {
  if (sync) syncing.value = true
  else loading.value = true
  error.value = ''
  try {
    snapshot.value = await apiRequest(API_BASE)
    stale.value = false
    if (selectedRow.value) selectedRow.value = snapshot.value.rows.find(row => row.id === selectedRow.value.id) || null
  } catch (err) {
    error.value = err.message || 'Unable to read Product Definitions.'
    stale.value = !!snapshot.value
  } finally {
    loading.value = false
    syncing.value = false
  }
}

function clearFilters() {
  moduleFilter.value = ''
  componentFilter.value = ''
  imageSearch.value = ''
}

function sourceName(location) {
  return `${location.file.split('/').pop()}:L${location.line}`
}

function entrySource(row, entry) {
  if (entry.startsWith('+')) return snapshot.value.aliases[entry]?.sourceLocation?.url || row.cc[mode.value].sourceLocation?.url || '#'
  return row.cc[mode.value].sourceLocation?.url || '#'
}

function selectAndEdit(row) {
  selectedRow.value = row
  openEditor(row)
}

function openEditor(row) {
  if (!row || stale.value || isImpersonating.value || snapshot.value?.capabilities?.demoMode) return
  editorRow.value = row
  editorScope.value = 'image'
  editorAlias.value = row.cc[mode.value].storedValue.find(entry => entry.startsWith('+')) || ''
  editorEntries.value = row.cc[mode.value].storedValue.join('\n')
  personalToken.value = ''
  preview.value = null
  mergeRequest.value = null
  editorError.value = ''
  clientRequestId.value = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`
  drawerOpen.value = true
}

function closeEditor() {
  drawerOpen.value = false
  personalToken.value = ''
  preview.value = null
  editorError.value = ''
}

function replacementEntries() {
  return editorEntries.value.split(/[\n,]/).map(value => value.trim()).filter(Boolean)
}

function proposal() {
  return {
    scope: editorScope.value,
    mode: mode.value,
    module: editorRow.value.module,
    image: editorRow.value.image,
    jiraComponent: editorRow.value.jiraComponentDisplay,
    alias: editorScope.value === 'alias' ? editorAlias.value : undefined,
    entries: replacementEntries()
  }
}

async function previewChange() {
  previewing.value = true
  editorError.value = ''
  mergeRequest.value = null
  try {
    preview.value = await apiRequest(`${API_BASE}/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: personalToken.value, baseSha: snapshot.value.source.commitSha, proposal: proposal() })
    })
  } catch (err) {
    preview.value = null
    editorError.value = err.message || 'Preview failed.'
    if (err.status === 409) stale.value = true
  } finally {
    previewing.value = false
  }
}

async function createMergeRequest() {
  submitting.value = true
  editorError.value = ''
  try {
    mergeRequest.value = await apiRequest(`${API_BASE}/merge-requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: personalToken.value,
        baseSha: preview.value.baseSha,
        clientRequestId: clientRequestId.value,
        proposal: proposal()
      })
    })
    personalToken.value = ''
  } catch (err) {
    editorError.value = err.message || 'Merge request creation failed.'
    if (err.status === 409) stale.value = true
  } finally {
    submitting.value = false
  }
}

watch(moduleFilter, () => {
  if (componentFilter.value && !componentOptions.value.includes(componentFilter.value)) componentFilter.value = ''
})

watch([moduleFilter, componentFilter, imageSearch, mode, pageSize], () => {
  currentPage.value = 1
})

watch(totalPages, pages => {
  if (currentPage.value > pages) currentPage.value = pages
})

watch([editorScope, editorAlias], () => {
  preview.value = null
  mergeRequest.value = null
  if (!editorRow.value) return
  if (editorScope.value === 'alias' && editorAlias.value) {
    editorEntries.value = (snapshot.value.aliases[editorAlias.value]?.entries || []).join('\n')
  } else {
    editorEntries.value = editorRow.value.cc[mode.value].storedValue.join('\n')
  }
})

watch(editorEntries, () => {
  preview.value = null
  mergeRequest.value = null
})

function formatDate(value) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
}

onMounted(() => loadSnapshot(false))
</script>
