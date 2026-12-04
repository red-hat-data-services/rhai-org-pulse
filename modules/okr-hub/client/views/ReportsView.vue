<template>
  <div class="space-y-6">
    <div class="flex flex-wrap items-start justify-between gap-4">
      <div class="flex items-center gap-3">
        <button
          v-if="activeReport"
          type="button"
          class="inline-flex items-center gap-1.5 text-sm font-medium text-primary-600 transition-colors hover:text-primary-700 dark:text-primary-400 dark:hover:text-primary-300"
          @click="closeReport"
        >
          <svg class="h-4 w-4" viewBox="0 0 20 20" fill="currentColor"><path fill-rule="evenodd" d="M17 10a.75.75 0 01-.75.75H5.612l4.158 3.96a.75.75 0 11-1.04 1.08l-5.5-5.25a.75.75 0 010-1.08l5.5-5.25a.75.75 0 111.04 1.08L5.612 9.25H16.25A.75.75 0 0117 10z" clip-rule="evenodd" /></svg>
          All Reports
        </button>
        <div>
          <h2 class="text-xl font-bold text-gray-900 dark:text-gray-100">
            {{ activeReport ? activeReportDef.title : selectedYear + ' Reports' }}
          </h2>
          <p class="mt-0.5 text-sm text-gray-500 dark:text-gray-400">
            {{ activeReport ? activeReportDef.description : 'OKR analytics and reporting dashboards for the ' + selectedYear + ' scorecard.' }}
          </p>
        </div>
      </div>

      <div class="inline-flex rounded-lg bg-orange-50 p-1 ring-1 ring-orange-200 dark:bg-orange-950/30 dark:ring-orange-800" aria-label="OKR reports year">
        <button
          v-for="year in availableYears"
          :key="year"
          type="button"
          class="rounded-md px-3 py-1.5 text-xs font-semibold transition-colors"
          :class="selectedYear === year
            ? 'bg-orange-600 text-white shadow-sm dark:bg-orange-500 dark:text-gray-950'
            : 'text-orange-800 hover:bg-orange-100 hover:text-orange-950 dark:text-orange-300 dark:hover:bg-orange-900/50 dark:hover:text-orange-100'"
          :aria-pressed="selectedYear === year"
          @click="selectYear(year)"
        >
          {{ year }}
        </button>
      </div>
    </div>

    <div v-if="!activeReport" class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <button
        v-for="report in reports"
        :key="report.id"
        type="button"
        class="group rounded-xl border border-gray-200 bg-white p-5 text-left shadow-sm transition-all duration-200 hover:border-primary-300 hover:shadow-md dark:border-gray-700 dark:bg-gray-900 dark:hover:border-primary-600"
        @click="openReport(report.id)"
      >
        <div class="flex items-start gap-3">
          <div class="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg text-lg" :class="report.iconBg">{{ report.icon }}</div>
          <div class="min-w-0 flex-1">
            <div class="font-semibold text-gray-900 transition-colors group-hover:text-primary-600 dark:text-gray-100 dark:group-hover:text-primary-400">{{ report.title }}</div>
            <div class="mt-1 text-xs text-gray-500 dark:text-gray-400">{{ report.description }}</div>
            <span v-if="report.comingSoon" class="mt-2 inline-flex rounded-full bg-gray-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-gray-500 dark:bg-gray-800 dark:text-gray-400">Coming soon</span>
          </div>
          <svg class="mt-1 h-4 w-4 flex-shrink-0 text-gray-300 transition-colors group-hover:text-primary-400 dark:text-gray-600 dark:group-hover:text-primary-400" viewBox="0 0 20 20" fill="currentColor"><path fill-rule="evenodd" d="M3 10a.75.75 0 01.75-.75h10.638L10.23 5.29a.75.75 0 111.04-1.08l5.5 5.25a.75.75 0 010 1.08l-5.5 5.25a.75.75 0 11-1.04-1.08l4.158-3.96H3.75A.75.75 0 013 10z" clip-rule="evenodd" /></svg>
        </div>
        <div v-if="report.measure" class="mt-3 border-t border-gray-100 pt-3 dark:border-gray-800">
          <span class="text-[10px] font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500">Measure of Success</span>
          <p class="mt-1 whitespace-pre-line text-xs font-bold" :class="report.measureColor">{{ report.measure }}</p>
        </div>
      </button>
    </div>

    <div v-if="selectedYear === 2027 && activeReport" class="rounded-xl border border-dashed border-gray-300 bg-gray-50 px-6 py-12 text-center dark:border-gray-700 dark:bg-gray-800/30">
      <div class="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary-50 text-2xl dark:bg-primary-900/30">📊</div>
      <h3 class="mt-4 text-lg font-bold text-gray-900 dark:text-gray-100">2027 report coming soon</h3>
      <p class="mx-auto mt-2 max-w-2xl whitespace-pre-line text-sm text-gray-600 dark:text-gray-300">{{ activeReportDef.measure }}</p>
      <p class="mt-3 text-xs text-gray-400 dark:text-gray-500">The 2027 data source is not connected yet. No 2026 report data is reused here.</p>
    </div>

    <template v-if="selectedYear === 2026">
      <OnTimeReleasesReport v-if="activeReport === 'on-time-releases'" />
      <CveSlaReport v-if="activeReport === 'cve-sla'" />
      <PostReleaseDefectsReport v-if="activeReport === 'post-release-defects'" />
      <CommitmentTrackingReport v-if="activeReport === 'commitment-tracking'" />
      <TechVisibilityReport v-if="activeReport === 'tech-visibility'" />
      <SupportCaseReport v-if="activeReport === 'support-cases'" />
      <FeatureDeliveryReport v-if="activeReport === 'feature-delivery'" />
    </template>
  </div>
</template>

<script setup>
import { computed, inject, onMounted } from 'vue'
import OnTimeReleasesReport from '../components/OnTimeReleasesReport.vue'
import CveSlaReport from '../components/CveSlaReport.vue'
import PostReleaseDefectsReport from '../components/post-release-defects/PostReleaseDefectsReport.vue'
import CommitmentTrackingReport from '../components/commitment-tracking/CommitmentTrackingReport.vue'
import TechVisibilityReport from '../components/TechVisibilityReport.vue'
import SupportCaseReport from '../components/SupportCaseReport.vue'
import FeatureDeliveryReport from '../components/FeatureDeliveryReport.vue'
import { AVAILABLE_OKR_YEARS, DEFAULT_OKR_YEAR } from '../constants/mock-okrs.js'

var nav = inject('moduleNav', null)
var availableYears = AVAILABLE_OKR_YEARS

var reports2026 = [
  {
    id: 'on-time-releases',
    title: 'On Time Releases',
    description: 'Did we hit the planned GA date? Tracks all point and major RHAI releases GA\'d after January 1, 2026.',
    icon: '🚀',
    iconBg: 'bg-blue-50 dark:bg-blue-900/30',
    measure: 'Number of Releases On Time - 100%',
    measureColor: 'text-gray-600 dark:text-gray-300'
  },
  {
    id: 'cve-sla',
    title: 'CVE SLA Compliance',
    description: 'Number of escalations & on-time responses. Tracks CVE met vs missed across all products per quarter.',
    icon: '🛡️',
    iconBg: 'bg-purple-50 dark:bg-purple-900/30',
    measure: 'Number of Escalations and On Time Response - 100%',
    measureColor: 'text-gray-600 dark:text-gray-300'
  },
  {
    id: 'post-release-defects',
    title: 'Post-Release Defects',
    description: 'Cumulative bug trends across releases. Compare defect rates by version, product, and component.',
    icon: '🐛',
    iconBg: 'bg-red-50 dark:bg-red-900/30',
    measure: '90% reduction in bugs (Functional, UX, Regressions) discovered post-release by the field',
    measureColor: 'text-gray-600 dark:text-gray-300'
  },
  {
    id: 'commitment-tracking',
    title: 'Commitment Tracking',
    description: 'Track committed vs. delivered features per release phase. Monitor >90% delivery OKR.',
    icon: '🎯',
    iconBg: 'bg-emerald-50 dark:bg-emerald-900/30',
    measure: '>90% of planned features for a release are delivered in the target release',
    measureColor: 'text-gray-600 dark:text-gray-300'
  },
  {
    id: 'tech-visibility',
    title: 'Technical Visibility',
    description: 'Red Hat AI technical visibility across internal and external sources. Tracks weekly article output.',
    icon: '📝',
    iconBg: 'bg-amber-50 dark:bg-amber-900/30',
    measure: 'KR1: >5 posts/week | KR2: 1 piece of content from each AI Eng associate',
    measureColor: 'text-gray-600 dark:text-gray-300'
  },
  {
    id: 'support-cases',
    title: 'Support Case Time To Resolution',
    description: 'Track defect rates and resolution times across products. Monitor support case closure efficiency per quarter.',
    icon: '🔧',
    iconBg: 'bg-orange-50 dark:bg-orange-900/30',
    measure: 'Defect Rate for Product: 10% | Time to Resolution Target: 10-14 days',
    measureColor: 'text-gray-600 dark:text-gray-300'
  },
  {
    id: 'feature-delivery',
    title: 'Feature Delivery Accuracy',
    description: 'Committed vs delivered features per release. Compares Target Version (before freeze) to Fix Version at release.',
    icon: '📊',
    iconBg: 'bg-indigo-50 dark:bg-indigo-900/30',
    measure: '>90% of committed features delivered per release',
    measureColor: 'text-gray-600 dark:text-gray-300'
  }
]

var reports2027 = [
  {
    id: 'on-time-releases',
    title: 'On Time Releases',
    description: '2027 release-timing scorecard for Major, Minor, and z-stream releases.',
    icon: '🚀',
    iconBg: 'bg-blue-50 dark:bg-blue-900/30',
    measure: 'Number of Releases On Time - 100%\nIncludes Major, Minor and z-stream releases. Track days late per release when a release misses its target.'
  },
  {
    id: 'cve-sla',
    title: 'CVE SLA Compliance',
    description: '2027 CVE SLA compliance by release.',
    icon: '🛡️',
    iconBg: 'bg-purple-50 dark:bg-purple-900/30',
    measure: 'CVE SLA Compliance per Release Goal - 100%\nIncludes Major, Minor and z-stream releases.'
  },
  {
    id: 'support-cases',
    title: 'Support Case Time To Resolution',
    description: '2027 product defect rate and support-case SLA scorecard.',
    icon: '🔧',
    iconBg: 'bg-orange-50 dark:bg-orange-900/30',
    measure: 'Defect Rate for Product: <= 10%\nResolve >=90% of standard support cases within 14 days, and maintain 100% SLA adherence for Sev-1/Sev-2 blocking issues.'
  },
  {
    id: 'open-source-leadership',
    title: 'Open Source Leadership',
    description: 'Leadership indicators for strategic AI investment areas.',
    icon: '🌐',
    iconBg: 'bg-emerald-50 dark:bg-emerald-900/30',
    measure: 'RH wants to be the open source leader in strategic AI investment areas.'
  },
  {
    id: 'associate-well-being',
    title: 'Associate Well Being',
    description: 'Joint Engineering and BU measurement proposal.',
    icon: '🤝',
    iconBg: 'bg-amber-50 dark:bg-amber-900/30',
    measure: 'TBD - joint Eng & BU working group proposal pending.'
  },
  {
    id: 'post-release-defects',
    title: 'Improve Quality and Usability',
    description: '2027 field-discovered post-release defect reduction scorecard.',
    icon: '🐛',
    iconBg: 'bg-red-50 dark:bg-red-900/30',
    measure: '90% reduction in bugs (Functional, UX, Regressions) discovered post-release by the field relative to the FY26 baseline.'
  }
]

for (var ri = 0; ri < reports2027.length; ri++) {
  reports2027[ri].comingSoon = true
  reports2027[ri].measureColor = 'text-gray-600 dark:text-gray-300'
}

function normalizeYear(value) {
  var parsed = parseInt(value, 10)
  return AVAILABLE_OKR_YEARS.indexOf(parsed) !== -1 ? parsed : DEFAULT_OKR_YEAR
}

var selectedYear = computed(function() {
  var value = nav && nav.params && nav.params.value ? nav.params.value.year : null
  return normalizeYear(value)
})

var reports = computed(function() {
  return selectedYear.value === 2026 ? reports2026 : reports2027
})

var activeReport = computed(function() {
  var reportId = nav && nav.params && nav.params.value ? nav.params.value.report : null
  if (!reportId) return null
  for (var i = 0; i < reports.value.length; i++) {
    if (reports.value[i].id === reportId) return reportId
  }
  return null
})

var activeReportDef = computed(function() {
  if (!activeReport.value) return {}
  for (var i = 0; i < reports.value.length; i++) {
    if (reports.value[i].id === activeReport.value) return reports.value[i]
  }
  return {}
})

function selectYear(year) {
  if (!nav || !nav.updateParams) return
  nav.updateParams({ year: String(normalizeYear(year)), report: undefined }, { push: true })
}

function openReport(reportId) {
  if (nav && nav.updateParams) {
    nav.updateParams({ year: String(selectedYear.value), report: reportId }, { push: true })
  }
}

function closeReport() {
  if (nav && nav.updateParams) {
    nav.updateParams({ year: String(selectedYear.value), report: undefined }, { push: true })
  }
}

onMounted(function() {
  var rawYear = nav && nav.params && nav.params.value ? nav.params.value.year : null
  if (String(normalizeYear(rawYear)) !== String(rawYear) && nav && nav.updateParams) {
    nav.updateParams({ year: String(DEFAULT_OKR_YEAR) }, { push: false })
  }
})
</script>
