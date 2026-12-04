<template>
  <div class="space-y-6">
    <div class="flex flex-wrap items-center justify-between gap-4">
      <div>
        <h2 class="text-xl font-bold text-gray-900 dark:text-gray-100">
          AI Engineering OKR Scorecard — {{ data.year }}
        </h2>
        <p class="text-sm text-gray-500 dark:text-gray-400 mt-1">
          Quarter-over-quarter tracking of all engineering OKRs.
        </p>
      </div>
      <div class="flex flex-wrap items-center justify-end gap-4">
        <div
          class="inline-flex rounded-lg bg-orange-50 p-1 ring-1 ring-orange-200 dark:bg-orange-950/30 dark:ring-orange-800"
          aria-label="OKR scorecard year"
        >
          <button
            v-for="year in availableYears"
            :key="year"
            type="button"
            class="rounded-md px-3 py-1.5 text-xs font-semibold transition-colors"
            :class="data.year === year
              ? 'bg-orange-600 text-white shadow-sm dark:bg-orange-500 dark:text-gray-950'
              : 'text-orange-800 hover:bg-orange-100 hover:text-orange-950 dark:text-orange-300 dark:hover:bg-orange-900/50 dark:hover:text-orange-100'"
            :aria-pressed="data.year === year"
            @click="selectYear(year)"
          >
            {{ year }}
          </button>
        </div>
        <div class="flex flex-wrap items-center gap-3">
          <span
            v-for="s in statusList"
            :key="s.key"
            class="inline-flex items-center gap-1.5 text-[11px] font-medium text-gray-600 dark:text-gray-300"
          >
            <span class="inline-block w-2.5 h-2.5 rounded-full" :class="s.dot" />
            {{ s.label }}
          </span>
        </div>
      </div>
    </div>

    <div v-for="category in data.categories" :key="category.name" class="space-y-2">
      <button
        class="w-full flex items-center gap-2 text-left group"
        @click="toggleCategory(category.name)"
      >
        <svg
          class="w-4 h-4 text-gray-400 transition-transform duration-200"
          :class="{ 'rotate-90': isCategoryOpen(category.name) }"
          fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.5"
        >
          <path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7" />
        </svg>
        <h3 class="text-sm font-bold text-gray-800 dark:text-gray-200 uppercase tracking-wide group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors">
          {{ category.name }}
        </h3>
        <span class="text-xs text-gray-400 dark:text-gray-500 font-medium">
          {{ category.objectives.length }} objective{{ category.objectives.length === 1 ? '' : 's' }}
        </span>
      </button>

      <div
        v-show="isCategoryOpen(category.name)"
        class="overflow-x-auto rounded-xl border border-gray-200 dark:border-gray-700 shadow-sm"
      >
        <table class="w-full text-sm border-collapse">
          <thead>
            <tr class="bg-gray-50 dark:bg-gray-800/80 border-b border-gray-200 dark:border-gray-700">
              <th class="px-3 py-3 text-center text-[11px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider w-10">#</th>
              <th class="px-4 py-3 text-left text-[11px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider w-48">Objective</th>
              <th class="px-4 py-3 text-left text-[11px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider w-56">Measure of Success</th>
              <th
                v-for="q in quarters"
                :key="q"
                class="px-4 py-3 text-center text-[11px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider w-40"
              >{{ q }} {{ shortYear }}</th>
            </tr>
          </thead>
          <tbody>
            <template v-for="(obj, objIdx) in category.objectives" :key="obj.id">
              <!-- Single-row objectives (1 KR or no per-KR quarters) -->
              <tr
                v-if="!hasMultiKrRows(obj)"
                class="border-b border-gray-100 dark:border-gray-800 bg-white dark:bg-gray-900 hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors cursor-pointer"
                @click="navigateToDeepDive(obj.id)"
              >
                <td class="px-3 py-3 text-center text-xs font-bold text-gray-400 dark:text-gray-500">{{ obj.displayNumber || objIdx + 1 }}</td>
                <td class="px-4 py-3">
                  <span class="font-semibold text-gray-900 dark:text-gray-100 text-sm">{{ obj.name }}</span>
                </td>
                <td class="px-4 py-3 text-xs text-gray-600 dark:text-gray-400 whitespace-pre-line leading-relaxed">
                  {{ obj.measure }}
                </td>
                <td v-for="q in quarters" :key="q" class="px-3 py-3 text-center">
                  <!-- Editable text input with color picker on focus -->
                  <div
                    v-if="obj.editable && canEdit"
                    class="rounded-lg px-2 py-2"
                    :class="obj.quarters[q] && obj.quarters[q].status !== 'not-started' ? statusConfig[obj.quarters[q].status].bg : 'bg-gray-50 dark:bg-gray-800/30'"
                    @click.stop
                  >
                    <div v-if="editableFocus[obj.id + '-' + q]" class="flex items-center gap-1 mb-1.5 justify-center">
                      <button
                        v-for="s in editableStatuses"
                        :key="s.key"
                        class="w-4 h-4 rounded-full border-2 transition-all"
                        :class="[
                          s.dot,
                          (obj.quarters[q] && obj.quarters[q].status === s.key) || (!obj.quarters[q] && s.key === 'not-started')
                            ? 'border-gray-800 dark:border-white scale-110 ring-1 ring-gray-400'
                            : 'border-transparent opacity-60 hover:opacity-100'
                        ]"
                        :title="s.label"
                        @mousedown.prevent="updateEditableStatus(obj.id, q, s.key)"
                      />
                    </div>
                    <textarea
                      data-editable-status
                      :value="obj.quarters[q] ? obj.quarters[q].summary : ''"
                      @input="updateEditableQuarter(obj.id, q, $event.target.value); autoResize($event.target)"
                      @focus="editableFocus[obj.id + '-' + q] = true"
                      @blur="editableFocus[obj.id + '-' + q] = false; saveEditableData()"
                      class="w-full text-[11px] leading-relaxed text-gray-700 dark:text-gray-300 bg-transparent border border-gray-200 dark:border-gray-700 rounded-lg px-2.5 py-2 min-h-[3rem] resize-none focus:ring-1 focus:ring-primary-500 focus:border-primary-500"
                      style="word-wrap: break-word; overflow-wrap: break-word; white-space: pre-wrap; overflow: hidden;"
                      placeholder="Enter status..."
                    />
                  </div>
                  <!-- Read-only status box (clickable if linked to a report) -->
                  <div
                    v-else-if="obj.quarters[q]"
                    class="rounded-lg px-2 py-2 min-h-[3rem] flex items-center justify-center"
                    :class="[statusConfig[obj.quarters[q].status].bg, reportIdForObjective(obj.id) ? 'cursor-pointer hover:ring-2 hover:ring-primary-400 transition-all' : '']"
                    :role="reportIdForObjective(obj.id) ? 'link' : undefined"
                    :tabindex="reportIdForObjective(obj.id) ? 0 : undefined"
                    @click.stop="reportIdForObjective(obj.id) ? navigateToReport(reportIdForObjective(obj.id)) : null"
                    @keydown.enter.stop="reportIdForObjective(obj.id) ? navigateToReport(reportIdForObjective(obj.id)) : null"
                    @keydown.space.prevent.stop="reportIdForObjective(obj.id) ? navigateToReport(reportIdForObjective(obj.id)) : null"
                  >
                    <span v-if="obj.quarters[q].summary" class="text-[11px] font-medium leading-tight whitespace-pre-line" :class="statusConfig[obj.quarters[q].status].text">{{ obj.quarters[q].summary }}</span>
                    <span v-else class="text-xs text-gray-300 dark:text-gray-600">—</span>
                  </div>
                </td>
              </tr>

              <!-- Multi-row objectives (separate row per KR) -->
              <template v-if="hasMultiKrRows(obj)">
                <tr
                  v-for="(kr, krIdx) in obj.keyResults"
                  :key="kr.id"
                  class="border-b border-gray-100 dark:border-gray-800 bg-white dark:bg-gray-900 hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors cursor-pointer"
                  @click="navigateToDeepDive(obj.id)"
                >
                  <td v-if="krIdx === 0" class="px-3 py-3 text-center align-top text-xs font-bold text-gray-400 dark:text-gray-500" :rowspan="obj.keyResults.length">{{ obj.displayNumber || objIdx + 1 }}</td>
                  <td v-if="krIdx === 0" class="px-4 py-3 align-top" :rowspan="obj.keyResults.length">
                    <span class="font-semibold text-gray-900 dark:text-gray-100 text-sm">{{ obj.name }}</span>
                  </td>
                  <td class="px-4 py-3 text-xs text-gray-600 dark:text-gray-400 leading-relaxed">
                    <p>{{ kr.description }}</p>
                    <p v-if="obj.measure" class="mt-1.5 text-[11px] whitespace-pre-line text-gray-500 dark:text-gray-500">
                      {{ obj.measure }}
                    </p>
                  </td>
                  <td v-for="q in quarters" :key="q" class="px-3 py-3 text-center">
                    <div
                      v-if="kr.editable && canEdit"
                      class="rounded-lg px-2 py-2"
                      :class="kr.quarters[q] && kr.quarters[q].status !== 'not-started' ? statusConfig[kr.quarters[q].status].bg : 'bg-gray-50 dark:bg-gray-800/30'"
                      @click.stop
                    >
                      <div v-if="editableFocus[kr.id + '-' + q]" class="flex items-center gap-1 mb-1.5 justify-center">
                        <button
                          v-for="s in editableStatuses"
                          :key="s.key"
                          class="w-4 h-4 rounded-full border-2 transition-all"
                          :class="[
                            s.dot,
                            (kr.quarters[q] && kr.quarters[q].status === s.key) || (!kr.quarters[q] && s.key === 'not-started')
                              ? 'border-gray-800 dark:border-white scale-110 ring-1 ring-gray-400'
                              : 'border-transparent opacity-60 hover:opacity-100'
                          ]"
                          :title="s.label"
                          @mousedown.prevent="updateEditableKeyResultStatus(kr.id, q, s.key)"
                        />
                      </div>
                      <textarea
                        data-editable-status
                        :value="kr.quarters[q] ? kr.quarters[q].summary : ''"
                        @input="updateEditableKeyResultQuarter(kr.id, q, $event.target.value); autoResize($event.target)"
                        @focus="editableFocus[kr.id + '-' + q] = true"
                        @blur="editableFocus[kr.id + '-' + q] = false; saveEditableData()"
                        class="w-full text-[11px] leading-relaxed text-gray-700 dark:text-gray-300 bg-transparent border border-gray-200 dark:border-gray-700 rounded-lg px-2.5 py-2 min-h-[3rem] resize-none focus:ring-1 focus:ring-primary-500 focus:border-primary-500"
                        style="word-wrap: break-word; overflow-wrap: break-word; white-space: pre-wrap; overflow: hidden;"
                        placeholder="Enter status..."
                      />
                    </div>
                    <div
                      v-else-if="kr.quarters && kr.quarters[q]"
                      class="rounded-lg px-2 py-2 min-h-[3rem] flex items-center justify-center"
                      :class="[statusConfig[kr.quarters[q].status].bg, reportIdForObjective(obj.id) ? 'cursor-pointer hover:ring-2 hover:ring-primary-400 transition-all' : '']"
                      :role="reportIdForObjective(obj.id) ? 'link' : undefined"
                      :tabindex="reportIdForObjective(obj.id) ? 0 : undefined"
                      @click.stop="reportIdForObjective(obj.id) ? navigateToReport(reportIdForObjective(obj.id)) : null"
                      @keydown.enter.stop="reportIdForObjective(obj.id) ? navigateToReport(reportIdForObjective(obj.id)) : null"
                      @keydown.space.prevent.stop="reportIdForObjective(obj.id) ? navigateToReport(reportIdForObjective(obj.id)) : null"
                    >
                      <span v-if="kr.quarters[q].summary" class="text-[11px] font-medium leading-tight whitespace-pre-line" :class="statusConfig[kr.quarters[q].status].text">{{ kr.quarters[q].summary }}</span>
                      <span v-else class="text-xs text-gray-300 dark:text-gray-600">—</span>
                    </div>
                    <div
                      v-if="obj.id === 'support-cases'"
                      class="mt-1.5 min-h-[1.25rem] text-center"
                      @click.stop
                    >
                      <template v-if="canEdit">
                        <input
                          v-if="dataAsOfEditorOpen[kr.id + '-' + q]"
                          data-testid="support-case-data-as-of-input"
                          :data-quarter="q"
                          :data-year="data.year"
                          :aria-label="'Support case data as of date for ' + q + ' ' + data.year"
                          type="date"
                          :value="supportCaseDataAsOf[q] || ''"
                          class="w-[7.75rem] rounded border border-primary-300 bg-white px-1.5 py-0.5 text-[10px] text-gray-700 focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500 dark:border-primary-700 dark:bg-gray-800 dark:text-gray-200"
                          @change="updateSupportCaseDataAsOf(q, $event.target.value)"
                          @blur="closeSupportCaseDataAsOfEditor(kr.id, q)"
                          @keydown.esc.prevent="closeSupportCaseDataAsOfEditor(kr.id, q)"
                        />
                        <button
                          v-else
                          data-testid="support-case-data-as-of"
                          :data-quarter="q"
                          :data-year="data.year"
                          type="button"
                          class="rounded px-1 py-0.5 text-[9px] leading-tight text-gray-400 transition-colors hover:bg-primary-50 hover:text-primary-700 focus:outline-none focus:ring-1 focus:ring-primary-500 dark:text-gray-500 dark:hover:bg-primary-950/40 dark:hover:text-primary-300"
                          :title="supportCaseDataAsOf[q] ? 'Edit data date' : 'Set data date'"
                          @click.stop="openSupportCaseDataAsOfEditor(kr.id, q, $event)"
                        >
                          {{ supportCaseDataAsOf[q] ? formatSupportCaseDataAsOf(supportCaseDataAsOf[q]) : 'Set data date' }}
                        </button>
                      </template>
                      <p
                        v-else-if="supportCaseDataAsOf[q]"
                        data-testid="support-case-data-as-of"
                        :data-quarter="q"
                        :data-year="data.year"
                        class="text-[9px] leading-tight text-gray-400 dark:text-gray-500"
                      >
                        {{ formatSupportCaseDataAsOf(supportCaseDataAsOf[q]) }}
                      </p>
                    </div>
                  </td>
                </tr>
              </template>
            </template>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>

<script setup>
import { reactive, inject, onMounted, nextTick, computed, watch } from 'vue'
import {
  AVAILABLE_OKR_YEARS,
  DEFAULT_OKR_YEAR,
  getOkrData,
  STATUS_CONFIG,
  QUARTERS
} from '../constants/mock-okrs.js'
import { useOkrPermissions } from '../composables/useOkrPermissions.js'

var nav = inject('moduleNav', null)
var { canEdit } = useOkrPermissions()

function normalizeYear(value) {
  var parsed = parseInt(value, 10)
  return AVAILABLE_OKR_YEARS.indexOf(parsed) !== -1 ? parsed : DEFAULT_OKR_YEAR
}

var initialYear = normalizeYear(nav && nav.params && nav.params.value ? nav.params.value.year : null)
var data = reactive(JSON.parse(JSON.stringify(getOkrData(initialYear))))
var availableYears = AVAILABLE_OKR_YEARS
var statusConfig = STATUS_CONFIG
var quarters = QUARTERS
var shortYear = computed(function() {
  return String(data.year).slice(-2)
})

var statusList = [
  { key: 'green', label: 'On Track', dot: statusConfig.green.dot },
  { key: 'yellow', label: 'Partial', dot: statusConfig.yellow.dot },
  { key: 'red', label: 'At Risk', dot: statusConfig.red.dot },
  { key: 'not-started', label: 'Not Started', dot: statusConfig['not-started'].dot }
]

var editableFocus = reactive({})
var dataAsOfEditorOpen = reactive({})
var openCategories = reactive({})
for (var i = 0; i < data.categories.length; i++) {
  openCategories[data.categories[i].name] = true
}

function isCategoryOpen(name) {
  return !!openCategories[name]
}

function toggleCategory(name) {
  openCategories[name] = !openCategories[name]
}

function hasMultiKrRows(obj) {
  if (!obj.keyResults || obj.keyResults.length < 2) return false
  for (var i = 0; i < obj.keyResults.length; i++) {
    if (obj.keyResults[i].quarters) return true
  }
  return false
}

var reportMap = {
  'on-time-releases': 'on-time-releases',
  'cve-sla': 'cve-sla',
  'support-cases': 'support-cases',
  'tech-visibility': 'tech-visibility'
}

function defaultSupportCaseDates(year) {
  if (year === 2026) {
    return { Q1: '2026-04-01', Q2: '2026-07-01', Q3: '2026-10-01', Q4: null }
  }
  return { Q1: null, Q2: null, Q3: null, Q4: null }
}

var supportCaseDataAsOf = reactive(defaultSupportCaseDates(data.year))
var supportCaseDataAsOfByYear = reactive({})
var savedEditableEntries = {}
var editableStatusLoaded = false
var yearLoadToken = 0
var loadedYear = null

function reportIdForObjective(objectiveId) {
  return reportMap[objectiveId] || null
}

function navigateToReport(reportId) {
  if (data.year === 2026 && reportId === 'cve-sla') {
    window.location.hash = '#/releases/reports?report=cve-sustaining'
    return
  }
  if (nav) nav.navigateTo('reports', { report: reportId, year: String(data.year) })
}

function navigateToDeepDive(objectiveId) {
  if (nav) nav.navigateTo('deep-dive', { okr: objectiveId, year: String(data.year) })
}

function selectYear(year) {
  var normalizedYear = normalizeYear(year)
  if (nav && nav.updateParams) {
    nav.updateParams({ year: String(normalizedYear) }, { push: true })
    return
  }
  loadYear(normalizedYear)
}

var editableStatuses = [
  { key: 'green', label: 'On Track', dot: statusConfig.green.dot },
  { key: 'yellow', label: 'Partial', dot: statusConfig.yellow.dot },
  { key: 'red', label: 'At Risk', dot: statusConfig.red.dot },
  { key: 'not-started', label: 'Not Started', dot: statusConfig['not-started'].dot }
]

function updateEditableQuarter(objId, q, text) {
  var obj = findObjective(objId)
  if (!obj) return
  if (!obj.quarters[q]) obj.quarters[q] = { status: 'not-started', summary: '' }
  obj.quarters[q].summary = text
}

function updateEditableStatus(objId, q, statusKey) {
  var obj = findObjective(objId)
  if (!obj) return
  if (!obj.quarters[q]) obj.quarters[q] = { status: 'not-started', summary: '' }
  obj.quarters[q].status = statusKey
  saveEditableData()
}

function updateEditableKeyResultQuarter(krId, q, text) {
  var kr = findKeyResult(krId)
  if (!kr) return
  if (!kr.quarters[q]) kr.quarters[q] = { status: 'not-started', summary: '' }
  kr.quarters[q].summary = text
}

function updateEditableKeyResultStatus(krId, q, statusKey) {
  var kr = findKeyResult(krId)
  if (!kr) return
  if (!kr.quarters[q]) kr.quarters[q] = { status: 'not-started', summary: '' }
  kr.quarters[q].status = statusKey
  saveEditableData()
}

function autoResize(el) {
  if (!el.value) {
    el.style.height = ''
    return
  }
  el.style.height = 'auto'
  el.style.height = el.scrollHeight + 'px'
}

function resizeAllTextareas() {
  nextTick(function() {
    var areas = document.querySelectorAll('[data-editable-status]')
    for (var i = 0; i < areas.length; i++) {
      autoResize(areas[i])
    }
  })
}

function formatSupportCaseDataAsOf(value) {
  if (!value) return ''
  var date = new Date(value + 'T00:00:00.000Z')
  if (Number.isNaN(date.getTime())) return ''
  return 'Data as of ' + new Intl.DateTimeFormat('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC'
  }).format(date)
}

function openSupportCaseDataAsOfEditor(krId, q, event) {
  var key = krId + '-' + q
  var container = event.currentTarget.parentElement
  dataAsOfEditorOpen[key] = true
  nextTick(function() {
    var input = container && container.querySelector('[data-testid="support-case-data-as-of-input"]')
    if (!input) return
    input.focus()
    if (typeof input.showPicker === 'function') {
      try {
        input.showPicker()
      } catch {
        // Some browsers require a stricter user-activation context. The focused
        // native date input remains fully usable when showPicker is unavailable.
      }
    }
  })
}

function closeSupportCaseDataAsOfEditor(krId, q) {
  dataAsOfEditorOpen[krId + '-' + q] = false
  saveEditableData()
}

function updateSupportCaseDataAsOf(q, value) {
  supportCaseDataAsOf[q] = value || null
  saveEditableData()
}

var saveTimer = null

function saveEditableData() {
  if (!editableStatusLoaded) return
  if (saveTimer) clearTimeout(saveTimer)
  var payload = buildEditablePayload()
  saveTimer = setTimeout(function() {
    persistEditableData(payload)
  }, 500)
}

function editableEntryKey(id, q, year) {
  return year === 2026 ? id + '|' + q : year + '|' + id + '|' + q
}

function collectEditableEntries(year) {
  var entries = JSON.parse(JSON.stringify(savedEditableEntries))
  for (var ci = 0; ci < data.categories.length; ci++) {
    var cat = data.categories[ci]
    for (var oi = 0; oi < cat.objectives.length; oi++) {
      var obj = cat.objectives[oi]
      if (obj.editable) {
        for (var qi = 0; qi < quarters.length; qi++) {
          var q = quarters[qi]
          var qd = obj.quarters[q]
          var key = editableEntryKey(obj.id, q, year)
          delete entries[key]
          if (qd && (qd.summary || qd.status !== 'not-started')) {
            entries[key] = { status: qd.status, summary: qd.summary }
          }
        }
      }
      if (obj.keyResults) {
        for (var kri = 0; kri < obj.keyResults.length; kri++) {
          var kr = obj.keyResults[kri]
          if (!kr.editable) continue
          for (var krqi = 0; krqi < quarters.length; krqi++) {
            var krq = quarters[krqi]
            var krqd = kr.quarters[krq]
            var krKey = editableEntryKey(kr.id, krq, year)
            delete entries[krKey]
            if (krqd && (krqd.summary || krqd.status !== 'not-started')) {
              entries[krKey] = { status: krqd.status, summary: krqd.summary }
            }
          }
        }
      }
    }
  }
  return entries
}

function buildEditablePayload() {
  var year = data.year
  var datesByYear = JSON.parse(JSON.stringify(supportCaseDataAsOfByYear))
  datesByYear[String(year)] = {}
  for (var qi = 0; qi < quarters.length; qi++) {
    var q = quarters[qi]
    datesByYear[String(year)][q] = supportCaseDataAsOf[q] || null
  }
  return {
    entries: collectEditableEntries(year),
    supportCaseDataAsOf: datesByYear
  }
}

async function persistEditableData(payload) {
  try {
    var res = await fetch('/api/modules/okr-hub/editable-status', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    })
    if (!res.ok) throw new Error('Save failed: ' + res.status)
    savedEditableEntries = JSON.parse(JSON.stringify(payload.entries))
    Object.assign(supportCaseDataAsOfByYear, payload.supportCaseDataAsOf)
  } catch (err) {
    console.warn('[okr-hub] Failed to save editable status:', err.message)
  }
}

function applySavedEditableData(year) {
  var dates = defaultSupportCaseDates(year)
  var savedDates = supportCaseDataAsOfByYear[String(year)]
  for (var qi = 0; qi < quarters.length; qi++) {
    var dateQuarter = quarters[qi]
    supportCaseDataAsOf[dateQuarter] = savedDates && Object.prototype.hasOwnProperty.call(savedDates, dateQuarter)
      ? savedDates[dateQuarter] || null
      : dates[dateQuarter]
  }

  for (var ci = 0; ci < data.categories.length; ci++) {
    var cat = data.categories[ci]
    for (var oi = 0; oi < cat.objectives.length; oi++) {
      var obj = cat.objectives[oi]
      if (obj.editable) applySavedEntriesToItem(obj, year)
      var keyResults = obj.keyResults || []
      for (var kri = 0; kri < keyResults.length; kri++) {
        if (keyResults[kri].editable) applySavedEntriesToItem(keyResults[kri], year)
      }
    }
  }
  resizeAllTextareas()
}

function applySavedEntriesToItem(item, year) {
  for (var qi = 0; qi < quarters.length; qi++) {
    var q = quarters[qi]
    var entry = savedEditableEntries[editableEntryKey(item.id, q, year)]
    if (!entry) continue
    if (!item.quarters[q]) item.quarters[q] = { status: 'not-started', summary: '' }
    item.quarters[q].status = entry.status || 'not-started'
    item.quarters[q].summary = entry.summary || ''
  }
}

async function loadEditableData(token) {
  if (editableStatusLoaded) {
    if (token === yearLoadToken) applySavedEditableData(data.year)
    return
  }
  try {
    var res = await fetch('/api/modules/okr-hub/editable-status')
    if (!res.ok) return
    var saved = await res.json()
    if (!saved) return
    if (token !== yearLoadToken) return
    if (saved.supportCaseDataAsOf && typeof saved.supportCaseDataAsOf === 'object' && !Array.isArray(saved.supportCaseDataAsOf)) {
      Object.assign(supportCaseDataAsOfByYear, saved.supportCaseDataAsOf)
    }
    savedEditableEntries = saved.entries && typeof saved.entries === 'object' && !Array.isArray(saved.entries)
      ? saved.entries
      : {}
    editableStatusLoaded = true
    applySavedEditableData(data.year)
  } catch (err) {
    console.warn('[okr-hub] Failed to load editable status:', err.message)
  }
}

function findObjective(id) {
  for (var ci = 0; ci < data.categories.length; ci++) {
    var cat = data.categories[ci]
    for (var oi = 0; oi < cat.objectives.length; oi++) {
      if (cat.objectives[oi].id === id) return cat.objectives[oi]
    }
  }
  return null
}

function findKeyResult(id) {
  for (var ci = 0; ci < data.categories.length; ci++) {
    var cat = data.categories[ci]
    for (var oi = 0; oi < cat.objectives.length; oi++) {
      var keyResults = cat.objectives[oi].keyResults || []
      for (var ki = 0; ki < keyResults.length; ki++) {
        if (keyResults[ki].id === id) return keyResults[ki]
      }
    }
  }
  return null
}

function pctToStatus(pct) {
  if (pct === 100) return 'green'
  if (pct >= 50) return 'yellow'
  return 'red'
}

async function fetchOnTimeReleases(token) {
  try {
    var res = await fetch('/api/modules/okr-hub/reports/on-time-releases')
    if (!res.ok) return
    var result = await res.json()
    if (token !== yearLoadToken || data.year !== 2026) return
    if (!result.releases) return

    var obj = findObjective('on-time-releases')
    if (!obj) return

    var qMap = {}
    for (var i = 0; i < result.releases.length; i++) {
      var rel = result.releases[i]
      var d = new Date(rel.plannedGa + 'T00:00:00')
      var qNum = Math.floor(d.getMonth() / 3) + 1
      var qKey = 'Q' + qNum
      if (!qMap[qKey]) qMap[qKey] = { released: 0, onTime: 0, total: 0 }
      qMap[qKey].total++
      if (rel.released) {
        qMap[qKey].released++
        if (rel.onTime) qMap[qKey].onTime++
      }
    }

    for (var qi = 0; qi < quarters.length; qi++) {
      var q = quarters[qi]
      var stats = qMap[q]
      if (stats && stats.released > 0) {
        var pct = Math.round((stats.onTime / stats.released) * 100)
        obj.quarters[q] = { status: pctToStatus(pct), summary: pct + '%\n' + stats.onTime + ' of ' + stats.released + ' on time' }
      } else if (stats && stats.total > 0) {
        obj.quarters[q] = { status: 'not-started', summary: stats.total + ' upcoming' }
      }
    }
  } catch (err) {
    console.warn('[okr-hub] Failed to fetch on-time-releases for timeline:', err.message)
  }
}

async function fetchCveSla(token) {
  try {
    var res = await fetch('/api/modules/releases/cve-sustaining')
    if (!res.ok) return
    var result = await res.json()
    if (token !== yearLoadToken || data.year !== 2026) return
    if (!result.slaCompliance || !result.slaCompliance.quarters) return

    var obj = findObjective('cve-sla')
    if (!obj) return

    var slaQuarters = result.slaCompliance.quarters
    var targetYear = String(data.year)
    for (var i = 0; i < slaQuarters.length; i++) {
      var sq = slaQuarters[i]
      var match = sq.label.match(/Q(\d)\s+(\d{4})/)
      if (!match) continue
      if (match[2] !== targetYear) continue
      var qKey = 'Q' + match[1]
      if (sq.total > 0) {
        obj.quarters[qKey] = {
          status: pctToStatus(sq.pct),
          summary: sq.pct + '%\n' + sq.metSla + ' met, ' + sq.missedSla + ' missed'
        }
      }
    }
  } catch (err) {
    console.warn('[okr-hub] Failed to fetch cve-sla for timeline:', err.message)
  }
}

var productKrMap = {
  'RHOAI': 'kr-sc-rhoai',
  'RHEL-AI': 'kr-sc-rhelai',
  'RHAII': 'kr-sc-rhaii'
}

function scStatus(defectRate, avgRes) {
  var defectOk = parseFloat(defectRate) <= 10
  var resOk = avgRes != null && parseFloat(avgRes) <= 14
  return (defectOk && resOk) ? 'green' : (defectOk || resOk) ? 'yellow' : 'red'
}

async function fetchSupportCases(token) {
  try {
    var res = await fetch('/api/modules/okr-hub/reports/support-cases')
    if (!res.ok) return
    var result = await res.json()
    if (token !== yearLoadToken || data.year !== 2026) return
    if (!result.quarters || !result.products) return

    var obj = findObjective('support-cases')
    if (!obj || !obj.keyResults) return

    for (var qi = 0; qi < quarters.length; qi++) {
      var q = quarters[qi]
      var qData = result.quarters[q]
      if (!qData) continue

      for (var pi = 0; pi < result.products.length; pi++) {
        var productName = result.products[pi]
        var krId = productKrMap[productName]
        if (!krId) continue

        var kr = null
        for (var ki = 0; ki < obj.keyResults.length; ki++) {
          if (obj.keyResults[ki].id === krId) { kr = obj.keyResults[ki]; break }
        }
        if (!kr) continue

        var pd = qData[productName]
        if (!pd || pd.totalCases == null || pd.totalCases === 0) continue

        var defectRate = ((pd.defects || 0) / pd.totalCases * 100).toFixed(1)
        var avgRes = pd.avgResolutionDays != null ? pd.avgResolutionDays.toFixed(1) : null
        var summary = defectRate + '% defect rate\n——————\n' + (avgRes != null ? avgRes + ' avg days' : '0 avg days')
        if (!kr.quarters) kr.quarters = {}
        kr.quarters[q] = { status: scStatus(defectRate, avgRes), summary: summary }
      }
    }
  } catch (err) {
    console.warn('[okr-hub] Failed to fetch support-cases for timeline:', err.message)
  }
}

async function fetchTechnicalVisibility(token) {
  try {
    if (token !== yearLoadToken || data.year !== 2026) return
    var obj = findObjective('tech-visibility')
    if (!obj || !obj.keyResults) return

    var kr1 = null
    var kr2 = null
    for (var ki = 0; ki < obj.keyResults.length; ki++) {
      if (obj.keyResults[ki].id === 'kr-tv-1') kr1 = obj.keyResults[ki]
      if (obj.keyResults[ki].id === 'kr-tv-2') kr2 = obj.keyResults[ki]
    }

    var [tvRes, ccRes] = await Promise.all([
      fetch('/api/modules/okr-hub/reports/tech-visibility'),
      fetch('/api/modules/okr-hub/reports/content-contributions')
    ])
    if (token !== yearLoadToken || data.year !== 2026) return

    if (kr1 && tvRes.ok) {
      var tvData = await tvRes.json()
      if (tvData.quarters) {
        for (var tvi = 0; tvi < tvData.quarters.length; tvi++) {
          var tvQ = tvData.quarters[tvi]
          var qMatch = tvQ.label.match(/Q(\d)/i)
          if (!qMatch) continue
          var qKey = 'Q' + qMatch[1]
          if (!kr1.quarters) kr1.quarters = {}
          kr1.quarters[qKey] = {
            status: pctToStatus(tvQ.pct),
            summary: tvQ.pct + '%\n' + tvQ.weeksMet + ' of ' + tvQ.totalWeeks + ' weeks met'
          }
        }
      }
    }

    if (kr2 && ccRes.ok) {
      var ccData = await ccRes.json()
      if (ccData.quarters) {
        for (var cci = 0; cci < ccData.quarters.length; cci++) {
          var ccQ = ccData.quarters[cci]
          var ccMatch = ccQ.label.match(/Q(\d)/i)
          if (!ccMatch) continue
          var ccKey = 'Q' + ccMatch[1]
          if (!kr2.quarters) kr2.quarters = {}
          var completed = ccQ.total ? ccQ.total.completed : 0
          var associates = ccQ.total ? ccQ.total.associates : 0
          var pct = ccQ.total ? ccQ.total.pct : 0
          kr2.quarters[ccKey] = {
            status: pctToStatus(pct),
            summary: pct + '%\n' + completed + ' of ' + associates + ' completed'
          }
        }
      }
    }
  } catch (err) {
    console.warn('[okr-hub] Failed to fetch tech-visibility for timeline:', err.message)
  }
}

function resetReactiveMap(target) {
  var keys = Object.keys(target)
  for (var i = 0; i < keys.length; i++) delete target[keys[i]]
}

function replaceScorecard(year) {
  var replacement = JSON.parse(JSON.stringify(getOkrData(year)))
  var dataKeys = Object.keys(data)
  for (var i = 0; i < dataKeys.length; i++) delete data[dataKeys[i]]
  Object.assign(data, replacement)

  resetReactiveMap(openCategories)
  for (var ci = 0; ci < data.categories.length; ci++) {
    openCategories[data.categories[ci].name] = true
  }
  resetReactiveMap(editableFocus)
  resetReactiveMap(dataAsOfEditorOpen)
  Object.assign(supportCaseDataAsOf, defaultSupportCaseDates(year))
}

function loadYear(year) {
  var normalizedYear = normalizeYear(year)
  if (loadedYear === normalizedYear) return
  loadedYear = normalizedYear
  yearLoadToken++
  var token = yearLoadToken
  replaceScorecard(normalizedYear)
  loadEditableData(token)

  if (normalizedYear === 2026) {
    fetchOnTimeReleases(token)
    fetchCveSla(token)
    fetchSupportCases(token)
    fetchTechnicalVisibility(token)
  }
}

watch(
  function() {
    return nav && nav.params && nav.params.value ? nav.params.value.year : null
  },
  function(year) {
    loadYear(year)
  },
  { immediate: true }
)

onMounted(function() {
  var rawYear = nav && nav.params && nav.params.value ? nav.params.value.year : null
  if (String(normalizeYear(rawYear)) !== String(rawYear) && nav && nav.updateParams) {
    nav.updateParams({ year: String(DEFAULT_OKR_YEAR) }, { push: false })
  }
})
</script>
