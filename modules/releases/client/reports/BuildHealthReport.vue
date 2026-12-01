<template>
  <div class="build-health-report space-y-5 text-slate-800 dark:text-slate-100">
    <header class="flex flex-wrap items-end justify-between gap-4">
      <div>
        <p class="mb-2 text-[10px] font-bold uppercase tracking-[0.18em] text-blue-600 dark:text-blue-400">Releases / Reports</p>
        <div class="flex items-center gap-2">
          <h2 class="text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white">Build health</h2>
          <ReportInfoBubble label="How build health is measured" text="Health summarizes published builds for the selected release or stream. Unstable and aborted builds count as unsuccessful." />
        </div>
      </div>
    </header>

    <div class="grid gap-4 lg:grid-cols-[220px_minmax(0,1fr)]">
      <nav aria-label="Build health navigator" class="space-y-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-800">
        <div>
          <h3 class="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">Streams</h3>
          <button v-if="odhVersion" type="button" :aria-pressed="selectedVersion === odhVersion.version" class="block w-full rounded-md px-3 py-2 text-left text-sm font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600" :class="selectedVersion === odhVersion.version ? 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-white' : 'hover:bg-slate-100 dark:hover:bg-slate-700'" @click="selectedVersion = odhVersion.version">ODH nightly</button>
          <p v-if="downstreamVersions.length" class="mt-3 px-3 text-xs font-semibold text-slate-500">Downstream product</p>
          <button v-for="item in downstreamVersions" :key="item.version" type="button" :aria-pressed="selectedVersion === item.version" class="block w-full rounded-md px-3 py-2 text-left text-sm font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600" :class="selectedVersion === item.version ? 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-white' : 'hover:bg-slate-100 dark:hover:bg-slate-700'" @click="selectedVersion = item.version">{{ item.label || item.version }}</button>
        </div>
        <label class="block text-xs font-semibold text-slate-500">Window
          <select v-model.number="windowDays" class="mt-1 w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-600 dark:bg-slate-900 dark:text-white">
            <option :value="7">7 days</option><option :value="14">14 days</option><option :value="30">30 days</option><option :value="90">90 days</option>
          </select>
        </label>
        <div v-if="!loading && !error && report">
          <h3 class="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">Recent runs</h3>
          <div v-if="navigatorRuns.length" class="max-h-96 space-y-1 overflow-y-auto">
            <button v-for="run in navigatorRuns" :key="run.runKey" type="button" :aria-pressed="selectedRun?.runKey === run.runKey" class="block w-full rounded-md px-3 py-2 text-left text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600" :class="selectedRun?.runKey === run.runKey ? 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-white' : 'hover:bg-slate-100 dark:hover:bg-slate-700'" @click="selectedRunKey = run.runKey; activeView = 'overview'">
              <span class="font-bold">Build #{{ run.jenkins.buildNumber }}</span> <span v-if="run.runKey === report.latestRun?.runKey" class="text-xs">Latest</span><span class="block text-xs">{{ resultLabel(run.run.result) }} · {{ formatDate(run.run.completedAt) }}</span>
            </button>
          </div>
          <p v-else class="text-sm text-slate-500">No builds in this window.</p>
        </div>
      </nav>
      <div class="min-w-0 space-y-4">
    <div v-if="loading" role="status" class="rounded-xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500 dark:border-slate-700 dark:bg-slate-800">Loading build health…</div>
    <div v-else-if="error" role="alert" class="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-200">{{ error }}</div>
    <div v-else-if="versions.length === 0" class="rounded-xl border border-slate-200 bg-white p-10 text-center dark:border-slate-700 dark:bg-slate-800">
      <h3 class="text-lg font-bold">No build history reported yet</h3>
      <p class="mt-2 text-sm text-slate-500 dark:text-slate-400">Builds will appear here after Jenkins publishes their results.</p>
    </div>

    <template v-else-if="report">
      <div class="flex gap-1 overflow-x-auto border-b border-slate-200 dark:border-slate-700" role="tablist" aria-label="Build health views">
        <button v-for="view in views" :key="view.id" type="button" role="tab" :aria-selected="activeView === view.id" :class="activeView === view.id ? 'border-blue-600 text-blue-700 dark:text-blue-300' : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white'" class="shrink-0 border-b-2 px-4 py-3 text-sm font-bold transition-colors" @click="activeView = view.id">{{ view.label }}</button>
      </div>

      <div v-if="activeView === 'overview'" role="tabpanel" class="space-y-4">
        <section v-if="report.dailyTrend?.length" aria-label="Daily build history" class="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-slate-800">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div><h3 class="text-base font-bold">Daily build history</h3><p class="mt-1 text-xs text-slate-500 dark:text-slate-400">{{ reportLabel(report) }} · {{ windowDays }}-day window · UTC · * partial day</p></div>
            <button type="button" class="text-xs font-bold text-blue-700 hover:underline dark:text-blue-300" @click="activeView = 'trend'">View detailed trend →</button>
          </div>
          <div class="mt-4 flex flex-wrap gap-1" aria-label="Daily outcomes">
            <span v-for="day in report.dailyTrend" :key="day.date" role="img" :aria-label="overviewHistoryLabel(day)" :title="overviewHistoryLabel(day)" class="grid h-9 min-w-9 place-items-center rounded border text-xs font-bold" :class="overviewHistoryClass(day)">{{ day.partial ? '*' : '' }}{{ day.total || '·' }}</span>
          </div>
          <div class="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-xs text-slate-600 dark:text-slate-300" role="group" aria-label="Daily outcome counts">
            <span v-for="category in historyCategories" :key="category.id" class="flex items-center gap-1.5"><i class="h-3 w-3 rounded-sm border" :class="category.class" aria-hidden="true"></i>{{ historyCategoryCount(report.dailyTrend, category.id) }} {{ category.label }} {{ historyCategoryCount(report.dailyTrend, category.id) === 1 ? 'day' : 'days' }}</span>
          </div>
        </section>
        <div class="grid gap-4 lg:grid-cols-[minmax(280px,0.6fr)_minmax(0,1.4fr)]">
          <div class="space-y-4">
          <section aria-label="Selected build" class="relative rounded-xl border border-t-4 bg-white p-6 shadow-sm dark:bg-slate-800" :class="latestCardClass(report)">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="text-[11px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">{{ selectedRun?.runKey === report.latestRun?.runKey ? 'Latest build' : 'Selected build' }}</span>
            </div>
            <div class="mt-6 flex items-center gap-4">
              <div class="grid h-14 w-14 shrink-0 place-items-center rounded-full" :class="report.status === 'stale' && selectedRun?.runKey === report.latestRun?.runKey ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300' : resultIconClass(selectedRun?.run.result)">
                <component :is="report.status === 'stale' && selectedRun?.runKey === report.latestRun?.runKey ? Clock3 : resultIcon(selectedRun?.run.result)" class="h-7 w-7" aria-hidden="true" />
              </div>
              <div class="min-w-0">
                <p class="text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white">{{ report.status === 'stale' && selectedRun?.runKey === report.latestRun?.runKey ? 'No recent run' : resultLabel(selectedRun?.run.result) }}</p>
                <p class="mt-1 text-sm text-slate-500 dark:text-slate-400">{{ selectedRun ? `${report.status === 'stale' && selectedRun?.runKey === report.latestRun?.runKey ? 'Last known' : 'Build'} #${selectedRun.jenkins.buildNumber}${report.status === 'stale' && selectedRun?.runKey === report.latestRun?.runKey ? ` · ${resultLabel(selectedRun.run.result)}` : ''}` : 'No build linked to this selection' }}</p>
              </div>
            </div>
            <div class="mt-6 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400" v-if="selectedRun">
              <span>{{ formatDate(selectedRun.run.completedAt) }}</span><span aria-hidden="true">·</span><span>{{ selectedRun.environment?.name || 'Unknown environment' }}</span><span aria-hidden="true">·</span><span>{{ testCountsSummary(selectedRun) }}</span>
              <template v-if="selectedRun.run.durationMs"><span aria-hidden="true">·</span><span>{{ formatDuration(selectedRun.run.durationMs) }}</span></template>
            </div>
              <div class="relative mt-5 z-20 rounded-lg px-3 py-2.5" :class="releaseSignalClass(report)">
              <p class="text-[10px] font-bold uppercase tracking-wide opacity-75">Build health · {{ releaseStatusLabel(report) }}</p>
              <div class="mt-1 flex items-center gap-1.5"><h3 id="release-health-title" class="text-sm font-bold">{{ answerTitle(report) }}</h3><ReportInfoBubble label="What this health status means" :text="statusInfo(report)" /></div>
              <p v-if="answerDetail(report)" class="mt-1 text-xs opacity-80">{{ answerDetail(report) }}</p>
            </div>
            <div v-if="selectedRun" class="relative z-20 mt-3 rounded-lg border border-slate-200 px-3 py-2.5 dark:border-slate-600">
              <p class="text-[10px] font-bold uppercase tracking-wide text-slate-500">Failure summary</p>
              <p class="mt-1 text-sm font-semibold">{{ selectedFailureSummary(selectedRun) }}</p>
              <p v-if="unreportedFailureCount(selectedRun)" class="mt-1 text-xs text-slate-500">{{ unreportedFailureCount(selectedRun) }} failed case{{ unreportedFailureCount(selectedRun) === 1 ? '' : 's' }} without details</p>
              <p v-if="!selectedRun.agentAnalysis" class="mt-1 text-xs text-slate-500">Agent analysis was not reported for this build.</p>
              <p v-else class="mt-1 text-xs text-slate-500">{{ selectedRun.agentAnalysis.reviewStatus === 'unverified' || !selectedRun.agentAnalysis.reviewStatus ? 'Unverified agent analysis' : `Agent analysis: ${selectedRun.agentAnalysis.reviewStatus}` }}</p>
            </div>
            <div v-if="latestRootCause" class="relative mt-3 z-20 rounded-lg border border-amber-300 border-l-4 bg-amber-50 px-3 py-2.5 dark:border-amber-700 dark:bg-amber-950/40">
              <p class="text-[10px] font-bold uppercase tracking-wide text-amber-800 dark:text-amber-200">Root cause analysis · agent · {{ selectedRun.agentAnalysis.reviewStatus || 'unverified' }}</p>
              <AgentMarkdownContent class="mt-1 max-h-48 overflow-y-auto text-xs" :content="latestRootCause" />
            </div>
            <a v-if="selectedRun" :href="selectedRun.jenkins.buildUrl" target="_blank" rel="noopener noreferrer" class="relative z-20 mt-3 inline-flex items-center gap-1 text-xs font-bold text-blue-700 hover:underline dark:text-blue-300">Open build <ArrowUpRight class="h-3.5 w-3.5" /></a>
            <button v-if="selectedRun" type="button" class="relative z-20 ml-4 mt-3 inline-flex rounded text-xs font-bold text-blue-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 dark:text-blue-300" :aria-label="`View details for build #${selectedRun.jenkins.buildNumber}`" @click="openRun(selectedRun)">View details</button>
          </section>

          <section class="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-slate-800" aria-labelledby="recent-runs-title">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div><h3 id="recent-runs-title" class="text-base font-bold">Recent builds</h3><p class="mt-1 text-xs text-slate-500 dark:text-slate-400">{{ windowDays }}-day window</p></div>
              <button type="button" class="text-xs font-bold text-blue-700 hover:underline dark:text-blue-300" @click="activeView = 'trend'">View trend →</button>
            </div>
            <div v-if="report.recentRuns?.length" class="mt-4 divide-y divide-slate-100 border-t border-slate-100 dark:divide-slate-700 dark:border-slate-700">
              <BuildRunRow v-for="run in report.recentRuns.slice(0, 3)" :key="run.runKey" :run="run" @open="openRun" />
            </div>
            <p v-else class="mt-4 border-t border-slate-100 pt-4 text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">No builds in this window.</p>
            <details v-if="report.recentRuns?.length > 3" class="group mt-2 border-t border-slate-100 pt-3 dark:border-slate-700">
              <summary class="flex cursor-pointer items-center gap-1 text-xs font-bold text-blue-700 dark:text-blue-300">Show all {{ report.recentRuns.length }} builds <ChevronDown class="h-3.5 w-3.5 transition-transform group-open:rotate-180" aria-hidden="true" /></summary>
              <div class="mt-2 max-h-80 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-700">
                <BuildRunRow v-for="run in report.recentRuns.slice(3)" :key="run.runKey" :run="run" @open="openRun" />
              </div>
            </details>

            <details v-if="report.environments.length" data-testid="environment-breakdown" class="group mt-4 rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-800">
              <summary class="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 text-sm font-bold"><span>Environments · {{ report.environments.length }}</span><span class="flex items-center gap-2 font-normal text-slate-500 dark:text-slate-400">{{ environmentSummary(report) }}<ChevronDown class="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden="true" /></span></summary>
              <div class="divide-y divide-slate-100 border-t border-slate-100 px-5 dark:divide-slate-700 dark:border-slate-700">
                <div v-for="environment in report.environments" :key="environment.name" class="flex flex-wrap items-center gap-2 py-4 text-sm">
                  <strong class="min-w-[110px]">{{ environment.name }}</strong>
                  <StatusBadge v-if="environment.latestRun" :status="environment.latestRun.run.result" />
                  <button v-if="environment.latestRun" type="button" class="font-semibold text-blue-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 dark:text-blue-300" @click="openRun(environment.latestRun)">#{{ environment.latestRun.jenkins.buildNumber }}</button>
                  <span v-if="!environment.rolling.total" class="text-xs text-amber-700 dark:text-amber-300">Outside {{ windowDays }}-day window</span>
                  <span class="ml-auto text-xs text-slate-500 dark:text-slate-400">{{ environment.rolling.total ? `${environment.rolling.successful}/${environment.rolling.total} passed` : 'No recent run' }}</span>
                  <p v-if="environment.latestRun && hasFailure(environment.latestRun)" class="basis-full text-xs text-slate-500 dark:text-slate-400">{{ ownershipSummary(environment.latestRun) }}</p>
                </div>
              </div>
            </details>
          </section>
          </div>

          <section class="rounded-xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-700 dark:bg-slate-800" aria-labelledby="latest-product-areas-title">
            <div class="flex items-center gap-1.5">
              <h3 id="latest-product-areas-title" class="text-[11px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">Selected build product areas</h3>
              <ReportInfoBubble label="About latest product areas" text="Passed and failed cases from the most recent run are grouped by product area. Green means no failed cases were reported for that area; red means at least one failed case was reported. Failing areas also show the mapped owning team and responsible individuals when that information is available." />
            </div>
            <template v-if="!selectedRun">
              <p class="mt-5 text-sm text-slate-500 dark:text-slate-400">No latest build is available for this selection.</p>
            </template>
            <template v-else-if="testResultsUnavailable(selectedRun)">
              <div class="mt-5 rounded-lg border border-amber-200 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-900/30">
                <p class="text-sm font-bold text-amber-900 dark:text-amber-100">Test results unavailable</p>
                <p class="mt-1 text-xs text-amber-800 dark:text-amber-200">Build #{{ selectedRun.jenkins.buildNumber }} did not publish passed or failed test cases, so product areas cannot be shown. This can happen when cluster or operator setup fails before the E2E tests start.</p>
                <button type="button" class="mt-3 inline-flex items-center gap-1 text-xs font-bold text-amber-900 transition hover:underline dark:text-amber-100" @click="openRun(selectedRun)">Investigate build #{{ selectedRun.jenkins.buildNumber }}<ArrowUpRight class="h-3.5 w-3.5" aria-hidden="true" /></button>
              </div>
            </template>
            <template v-else-if="!areaSummaries(selectedRun).length">
              <p class="mt-5 text-sm text-slate-500 dark:text-slate-400">No product area details were reported for build #{{ selectedRun.jenkins.buildNumber }}.</p>
            </template>
            <template v-else>
              <div class="mt-5">
                <p class="text-4xl font-black tracking-tight text-slate-900 dark:text-white">{{ failureCount(selectedRun) ?? '—' }}</p>
                <p class="mt-1 text-xs text-slate-500 dark:text-slate-400">{{ failureCount(selectedRun) === null ? 'Failure count unavailable' : 'failed tests' }} in build #{{ selectedRun.jenkins.buildNumber }} · {{ resultLabel(selectedRun.run.result) }}</p>
              </div>
              <ul class="mt-4 space-y-3">
                <li v-for="area in areaSummaries(selectedRun)" :key="area.key" class="rounded-lg border p-3 transition-all duration-150" :class="areaRowClass(area)">
                  <button type="button" class="block w-full text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600" :aria-label="`Investigate ${area.name} in build #${selectedRun.jenkins.buildNumber}`" @click="openRun(selectedRun, area)">
                  <span class="flex flex-wrap items-center justify-between gap-2">
                    <span class="min-w-0 break-words text-sm font-bold text-slate-900 dark:text-white">{{ area.name }}</span>
                    <span class="shrink-0 rounded-full px-2.5 py-1 text-xs font-bold" :class="areaStatusClass(area)">{{ areaCountLabel(area) }}</span>
                  </span>
                  <span class="mt-2 block h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700" role="progressbar" :aria-label="`${area.name}: ${areaCountLabel(area)}`" :aria-valuenow="area.failed" aria-valuemin="0" :aria-valuemax="area.total">
                    <div class="flex h-full">
                      <div class="h-full bg-emerald-500" :style="{ flexGrow: area.passed, flexBasis: 0 }"></div>
                      <div class="h-full bg-red-500" :style="{ flexGrow: area.failed, flexBasis: 0 }"></div>
                    </div>
                  </span>
                  <span class="mt-2 block text-xs text-slate-500 dark:text-slate-400">{{ area.passed }} passed · {{ area.failed }} failed</span>
                  <span v-if="area.failed" class="mt-2 block text-xs text-slate-600 dark:text-slate-300">
                    <span v-if="areaOwnership(area)?.teams.length" class="block">
                      <span class="font-bold">Team {{ areaOwnership(area).teams.length === 1 ? 'owner' : 'owners' }}:</span>
                      {{ areaOwnership(area).teams.join(', ') }}
                    </span>
                    <span v-else class="block">Team owner not mapped</span>
                    <span v-if="areaOwnership(area) && areaOwnership(area).individuals.length" class="mt-1 block">
                      <span class="font-bold">Responsible:</span>
                      {{ areaOwnership(area).individuals.join(', ') }}
                    </span>
                  </span>
                  </button>
                </li>
              </ul>
              <p v-if="unreportedFailureCount(selectedRun)" class="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 dark:bg-amber-900/30 dark:text-amber-200">{{ unreportedFailureCount(selectedRun) }} failure{{ unreportedFailureCount(selectedRun) === 1 ? ' has' : 's have' }} no case details, so component and owner could not be determined.</p>
              <button type="button" class="mt-4 inline-flex items-center gap-1 text-xs font-bold text-blue-700 transition hover:underline dark:text-blue-300" @click="openRun(selectedRun)">Investigate build #{{ selectedRun.jenkins.buildNumber }}<ArrowUpRight class="h-3.5 w-3.5" aria-hidden="true" /></button>
            </template>
          </section>
        </div>
      </div>

      <section v-else-if="activeView === 'trend'" role="tabpanel" class="space-y-4">
        <div class="flex flex-wrap items-end justify-between gap-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-700 dark:bg-slate-800">
          <div><p class="text-[11px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">{{ windowDays }}-day trend</p><p class="mt-2 text-4xl font-black tracking-tight">{{ report.rolling.total ? formatRate(report.rolling.rate) : '—' }}</p><p class="mt-1 text-xs text-slate-500 dark:text-slate-400">{{ report.rolling.successful }} of {{ report.rolling.total }} builds passed</p></div>
          <div class="text-xs text-slate-500 dark:text-slate-400">Latest: <strong :class="resultTextClass(report.latestRun?.run.result)">{{ resultLabel(report.latestRun?.run.result) }}</strong></div>
        </div>

        <section v-if="historyGroups(report).length" class="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-slate-800" aria-labelledby="build-history-heading">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div class="flex items-center gap-1.5"><h3 id="build-history-heading" class="text-base font-bold">Daily history</h3><ReportInfoBubble label="About the daily history" text="Each square is a UTC date in the selected window. A star marks a partial edge date. Focus or tap a square to inspect its results." /></div>
            <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400" role="group" aria-label="History color legend"><span class="flex items-center gap-1"><i class="h-2.5 w-2.5 rounded-sm bg-emerald-500"></i>Passed</span><span class="flex items-center gap-1"><i class="h-2.5 w-2.5 rounded-sm bg-amber-400"></i>Unstable / aborted</span><span class="flex items-center gap-1"><i class="h-2.5 w-2.5 rounded-sm bg-red-500"></i>Failed</span><span class="flex items-center gap-1"><i class="h-2.5 w-2.5 rounded-sm bg-slate-200 dark:bg-slate-600"></i>No run</span></div>
          </div>
          <div v-for="group in historyGroups(report)" :key="group.id" class="mt-5">
            <p class="mb-2 text-[11px] text-slate-400 dark:text-slate-500">{{ windowDays }}d · UTC · * partial edge day · scroll for more →</p>
            <div class="flex gap-2 overflow-x-auto pb-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500" role="group" tabindex="0" aria-keyshortcuts="ArrowLeft ArrowRight" :aria-label="`${group.title}. Scrollable daily history; use left and right arrow keys to explore dates.`" @keydown.arrow-right.prevent="scrollHistory($event, 1)" @keydown.arrow-left.prevent="scrollHistory($event, -1)">
              <button v-for="day in group.days" :key="day.date" type="button" class="flex min-h-[58px] w-[50px] min-w-[50px] shrink-0 flex-col items-center justify-center gap-1 rounded-lg border px-1 py-1.5 transition-transform hover:-translate-y-0.5 focus-visible:z-10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600" :class="historyTileClass(day)" :aria-label="historyAriaLabel(day)" :aria-pressed="activeHistoryDay?.groupId === group.id && activeHistoryDay.day.date === day.date" :title="historyAriaLabel(day)" @focus="selectHistoryDay(group, day)" @click="selectHistoryDay(group, day)"><span class="text-[10px] font-semibold opacity-85">{{ formatTrendDate(day.date) }}{{ day.partial ? '*' : '' }}</span><span class="text-lg font-black leading-none">{{ day.total || '·' }}</span></button>
            </div>
            <section v-if="activeHistoryDay?.groupId === group.id" class="mt-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-800" :aria-label="`Runs on ${formatTrendDate(activeHistoryDay.day.date)}`">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 class="text-sm font-bold">Runs on {{ formatTrendDate(activeHistoryDay.day.date) }}</h4>
                  <p class="mt-1 text-xs text-slate-500 dark:text-slate-400">{{ historySummary(activeHistoryDay.day) }} · UTC</p>
                </div>
              </div>
              <div v-if="runsForHistoryDay(activeHistoryDay.day).length" class="mt-2 divide-y divide-slate-100 dark:divide-slate-700">
                <BuildRunRow v-for="run in runsForHistoryDay(activeHistoryDay.day)" :key="run.runKey" :run="run" @open="openRun" />
              </div>
              <p v-else class="mt-3 text-sm text-slate-500 dark:text-slate-400">No runs were reported on this date.</p>
            </section>
          </div>
        </section>

        <section class="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-slate-800" aria-labelledby="product-area-trend-heading">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div class="flex items-center gap-1.5">
              <h3 id="product-area-trend-heading" class="text-base font-bold">Product area trends</h3>
              <ReportInfoBubble label="About product area trends" text="Each row summarizes passed and failed test cases for one product area. Green blocks have no failures; red blocks have at least one failure. Gray blocks have no area details for that UTC date. Point to a block for exact counts." />
            </div>
            <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400" role="group" aria-label="Product area trend legend">
              <span class="flex items-center gap-1"><i class="h-2.5 w-2.5 rounded-sm bg-emerald-500"></i>No failures</span>
              <span class="flex items-center gap-1"><i class="h-2.5 w-2.5 rounded-sm bg-red-500"></i>Failures</span>
              <span class="flex items-center gap-1"><i class="h-2.5 w-2.5 rounded-sm bg-slate-200 dark:bg-slate-600"></i>No area details</span>
            </div>
          </div>
          <div v-if="areaTrendRows(report).length" class="mt-4 overflow-x-auto pb-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500" tabindex="0" aria-label="Product area trends. Scrollable table.">
            <table class="min-w-full border-separate border-spacing-1" aria-label="Product area pass/fail trend">
              <thead>
                <tr>
                  <th scope="col" class="sticky left-0 z-10 w-36 min-w-[9rem] bg-white px-2 text-left text-[10px] font-bold uppercase tracking-wide text-slate-500 dark:bg-slate-800 dark:text-slate-400">Area</th>
                  <th v-for="date in areaTrendDates(report)" :key="date" scope="col" class="w-12 min-w-[3rem] px-1 text-[9px] font-semibold leading-tight text-slate-500 dark:text-slate-400" :title="formatTrendDate(date)">{{ formatTrendDate(date) }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="area in areaTrendRows(report)" :key="area.key">
                  <th scope="row" class="sticky left-0 z-10 max-w-[9rem] truncate bg-white px-2 text-left text-xs font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-200" :title="area.name">{{ area.name }}</th>
                  <td v-for="cell in area.days" :key="`${area.key}-${cell.date}`" class="p-0">
                    <div role="img" class="h-10 w-12 min-w-[3rem] rounded-lg border" :class="areaTrendCellClass(cell)" :aria-label="areaTrendCellTitle(area.name, cell)" :title="areaTrendCellTitle(area.name, cell)"></div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <p v-else class="mt-4 text-sm text-slate-500 dark:text-slate-400">No product area case details were reported in this window.</p>
        </section>
      </section>


    </template>
      </div>
    </div>

    <Teleport to="body">
      <div v-if="activeRun" class="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/60 backdrop-blur-sm sm:items-center sm:p-6" @click.self="closeRun">
        <div role="dialog" aria-modal="true" aria-labelledby="build-details-title" class="max-h-full w-full max-w-5xl overflow-y-auto rounded-t-2xl border border-slate-200 bg-white shadow-2xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-800 sm:rounded-2xl" tabindex="-1" @keydown.esc="closeRun">
          <header class="sticky top-0 flex items-start justify-between gap-4 border-b border-slate-200 bg-white/95 px-6 py-5 backdrop-blur dark:border-slate-700 dark:bg-slate-800/95">
            <div class="flex min-w-0 items-center gap-3">
              <span class="grid h-11 w-11 shrink-0 place-items-center rounded-full" :class="resultIconClass(activeRun.run.result)"><component :is="resultIcon(activeRun.run.result)" class="h-6 w-6" aria-hidden="true" /></span>
              <div class="min-w-0">
                <p class="text-[11px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">Build details</p>
                <h3 id="build-details-title" class="truncate text-xl font-bold text-slate-900 dark:text-white">Build #{{ activeRun.jenkins.buildNumber }}</h3>
              </div>
            </div>
            <div class="flex shrink-0 items-center gap-2">
              <a :href="activeRun.jenkins.buildUrl" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 rounded-lg px-2.5 py-2 text-xs font-bold text-blue-700 transition hover:bg-blue-50 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 dark:text-blue-300 dark:hover:bg-blue-950/50">Open in Jenkins <ArrowUpRight class="h-3.5 w-3.5" /></a>
              <button ref="closeRunButton" type="button" class="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 dark:hover:bg-slate-700 dark:hover:text-white" aria-label="Close build details" @click="closeRun">✕</button>
            </div>
          </header>

          <div class="space-y-5 px-6 py-5 text-sm text-slate-700 dark:text-slate-200">
            <dl class="grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs dark:border-slate-700 dark:bg-slate-900/40 sm:grid-cols-2 lg:grid-cols-4">
              <div><dt class="font-bold text-slate-500 dark:text-slate-400">Result</dt><dd class="mt-1"><StatusBadge :status="activeRun.run.result" /></dd></div>
              <div><dt class="font-bold text-slate-500 dark:text-slate-400">Environment</dt><dd class="mt-1 font-semibold">{{ activeRun.environment?.name || 'Unknown environment' }}</dd></div>
              <div><dt class="font-bold text-slate-500 dark:text-slate-400">Completed</dt><dd class="mt-1 font-semibold">{{ formatDate(activeRun.run.completedAt) }}</dd></div>
              <div><dt class="font-bold text-slate-500 dark:text-slate-400">Duration</dt><dd class="mt-1 font-semibold">{{ activeRun.run.durationMs ? formatDuration(activeRun.run.durationMs) : 'Unknown' }}</dd></div>
              <div class="sm:col-span-2 lg:col-span-4"><dt class="font-bold text-slate-500 dark:text-slate-400">Jenkins job</dt><dd class="mt-1 break-words font-semibold">{{ activeRun.jenkins.job }}</dd></div>
            </dl>

            <div class="flex gap-1 overflow-x-auto rounded-xl border border-slate-200 bg-slate-50 p-1 dark:border-slate-700 dark:bg-slate-900/40" role="tablist" aria-label="Build details sections">
              <button v-for="tab in buildDetailTabs" :key="tab.id" type="button" role="tab" :id="`build-details-tab-${tab.id}`" :aria-selected="activeRunTab === tab.id" :aria-controls="`build-details-panel-${tab.id}`" class="shrink-0 rounded-lg px-3 py-2 text-xs font-bold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600" :class="activeRunTab === tab.id ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-white' : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'" @click="activeRunTab = tab.id">{{ tab.label }}</button>
            </div>

            <section v-if="activeRunTab === 'agent-analysis'" id="build-details-panel-agent-analysis" role="tabpanel" aria-labelledby="build-details-tab-agent-analysis" tabindex="0" class="rounded-xl border border-blue-200 bg-blue-50 p-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 dark:border-blue-800 dark:bg-blue-950/40">
              <div class="flex flex-wrap items-center gap-2">
                <h4 class="text-sm font-bold">Agent analysis</h4>
                <span v-if="activeRun.agentAnalysis" class="rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-bold uppercase text-blue-800 dark:bg-blue-900/50 dark:text-blue-200">{{ activeRun.agentAnalysis.reviewStatus }}</span>
              </div>
              <template v-if="activeRun.agentAnalysis">
                <div v-if="activeRunRootCause" class="mt-2 rounded-lg border border-amber-300 border-l-4 bg-amber-50 p-3 dark:border-amber-700 dark:bg-amber-950/40">
                  <div class="flex items-center gap-1.5">
                    <h5 class="text-xs font-bold uppercase tracking-wide text-amber-800 dark:text-amber-200">Root cause analysis</h5>
                    <ReportInfoBubble label="About agent root cause" text="This section is extracted from the unverified agent analysis. Treat it as an investigation lead until a human confirms the diagnosis." />
                  </div>
                  <AgentMarkdownContent class="mt-2 max-h-[360px] overflow-y-auto" :content="activeRunRootCause" />
                </div>
                <details v-if="activeRunRootCause" class="mt-2 rounded-lg border border-slate-200 bg-white/70 p-3 text-xs dark:border-slate-700 dark:bg-slate-900/50">
                  <summary class="cursor-pointer font-bold text-slate-700 hover:text-slate-900 dark:text-slate-200 dark:hover:text-white">Full TFA report</summary>
                  <div class="mt-2 max-h-[420px] overflow-y-auto">
                    <AgentMarkdownContent :content="activeRun.agentAnalysis.summary" />
                  </div>
                </details>
                <div v-else class="mt-2 max-h-[360px] overflow-y-auto rounded-lg bg-white/70 p-3 dark:bg-slate-900/50">
                  <AgentMarkdownContent :content="activeRun.agentAnalysis.summary" />
                </div>
                <ul v-if="activeRunFindings.length" class="mt-3 space-y-2">
                  <li v-for="finding in activeRunFindings" :key="finding.id" class="rounded-lg bg-white/70 p-3 text-xs dark:bg-slate-900/50">
                    <p class="font-bold">{{ findingTitle(finding) }}</p>
                    <p v-if="findingCaseCount(finding)" class="mt-1 text-slate-500 dark:text-slate-400">{{ findingCaseCount(finding) }} linked failed test{{ findingCaseCount(finding) === 1 ? '' : 's' }}</p>
                    <AgentMarkdownContent v-if="findingExplanation(activeRun.agentAnalysis.summary, finding.explanation)" class="mt-1 text-xs" :content="findingExplanation(activeRun.agentAnalysis.summary, finding.explanation)" />
                    <p v-if="finding.jiraIssue" class="mt-1 font-semibold">Jira: {{ finding.jiraIssue }}</p>
                  </li>
                </ul>
                <a v-if="activeRun.agentAnalysis.url" :href="activeRun.agentAnalysis.url" target="_blank" rel="noopener noreferrer" class="mt-3 inline-flex items-center gap-1 text-xs font-bold text-blue-700 hover:underline dark:text-blue-300">Open full TFA report <ArrowUpRight class="h-3.5 w-3.5" /></a>
              </template>
              <p v-else class="mt-2 text-xs font-semibold text-slate-600 dark:text-slate-300">Agent analysis was not reported for this build.</p>
            </section>

            <section v-if="activeRunTab === 'product-areas'" id="build-details-panel-product-areas" role="tabpanel" aria-labelledby="build-details-tab-product-areas" tabindex="0" class="focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600">
              <div class="flex items-center gap-1.5">
                <h4 class="text-sm font-bold">Product area results</h4>
                <ReportInfoBubble label="How to interpret product areas" text="Green areas have no failed test cases in this build. Red areas have at least one failed test case. Owner mappings are investigation hints, not proof of responsibility." />
              </div>
              <p v-if="testResultsUnavailable(activeRun)" class="mt-2 text-xs font-semibold text-slate-600 dark:text-slate-300">Test results were not collected for this build.</p>
              <p v-else class="mt-2 text-xs font-semibold text-slate-600 dark:text-slate-300">{{ hasFailure(activeRun) ? ownershipSummary(activeRun) : 'Build completed successfully.' }}</p>
              <p v-if="activeRun.tests?.counts" class="mt-2 text-xs text-slate-500 dark:text-slate-400">{{ testCountsSummary(activeRun) }}</p>
              <ul v-if="areaSummaries(activeRun).length" class="mt-3 space-y-3">
                <li v-for="area in areaSummaries(activeRun)" :key="area.key">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <p class="min-w-0 break-words text-sm font-bold text-slate-900 dark:text-white">{{ area.name }}</p>
                    <span class="shrink-0 rounded-full px-2.5 py-1 text-xs font-bold" :class="areaStatusClass(area)">{{ areaCountLabel(area) }}</span>
                  </div>
                  <div class="mt-2 h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700" role="progressbar" :aria-label="`${area.name}: ${areaCountLabel(area)}`" :aria-valuenow="area.failed" aria-valuemin="0" :aria-valuemax="area.total">
                    <div class="flex h-full">
                      <div class="h-full bg-emerald-500" :style="{ flexGrow: area.passed, flexBasis: 0 }"></div>
                      <div class="h-full bg-red-500" :style="{ flexGrow: area.failed, flexBasis: 0 }"></div>
                    </div>
                  </div>
                  <p class="mt-2 text-xs text-slate-500 dark:text-slate-400">{{ area.passed }} passed · {{ area.failed }} failed</p>
                  <details v-if="area.tests.length" :open="activeRunAreaKey === area.key" class="mt-2 rounded-xl border border-slate-200 bg-white group dark:border-slate-700 dark:bg-slate-900/40">
                    <summary class="flex cursor-pointer list-none items-start justify-between gap-3 rounded-xl px-3 py-3 transition hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 dark:hover:bg-slate-700/40 [&::-webkit-details-marker]:hidden">
                    <span class="min-w-0 flex-1">
                      <span class="block text-sm font-bold leading-snug">Failed test cases</span>
                      <span class="mt-1 block text-xs text-slate-500 dark:text-slate-400">{{ area.tests.length }} failed test case{{ area.tests.length === 1 ? '' : 's' }} · {{ areaOwnerSummary(area) }}</span>
                    </span>
                    <ChevronDown class="mt-0.5 h-4 w-4 shrink-0 text-slate-400 transition-transform group-open:rotate-180 dark:text-slate-500" aria-hidden="true" />
                  </summary>
                  <div class="space-y-2 border-t border-slate-200 p-3 dark:border-slate-700">
                      <div v-for="test in area.tests" :key="`${area.key}-${test.name}`" class="rounded-lg bg-slate-50 p-3 text-xs dark:bg-slate-900/60">
                      <p class="font-semibold leading-snug">{{ test.name || 'Failed test' }}</p>
                      <p class="mt-1 text-slate-500 dark:text-slate-400">{{ test.suite || 'Unspecified suite' }}</p>
                      <div class="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-slate-500 dark:text-slate-400">
                        <span>{{ ownershipForTest(test) }}</span>
                        <span v-if="test.component">Component: {{ test.component }}</span>
                      </div>
                    </div>
                  </div>
                </details>
                </li>
              </ul>
              <div v-if="testResultsUnavailable(activeRun)" class="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-900/30">
                <p class="text-xs font-bold text-amber-900 dark:text-amber-100">Test results unavailable</p>
                <p class="mt-1 text-xs text-amber-800 dark:text-amber-200">This build did not publish passed or failed test cases. Check whether setup completed before the E2E tests started.</p>
              </div>
              <p v-else-if="!areaSummaries(activeRun).length" class="mt-3 text-xs text-slate-500 dark:text-slate-400">No test cases were reported for this build.</p>
              <p v-if="hasFailure(activeRun) && !testResultsUnavailable(activeRun) && !activeRun.tests?.failedCases?.length" class="mt-3 text-xs">Failing case and test owner were not reported.</p>
              <p v-if="testEvidenceCoverage(activeRun)" class="mt-2 text-xs text-slate-500">{{ testEvidenceCoverage(activeRun) }}</p>
            </section>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<script setup>
import { computed, defineComponent, h, nextTick, onMounted, ref, watch } from 'vue'
import { ArrowUpRight, ChevronDown, CircleAlert, CircleCheck, CircleX, Clock3, Info } from 'lucide-vue-next'
import AgentMarkdownContent from './AgentMarkdownContent.vue'
import BuildRunRow from './BuildRunRow.vue'
import ReportInfoBubble from './ReportInfoBubble.vue'

const API_BASE = '/api/modules/releases/build-health'
const props = defineProps({ initialVersion: { type: String, default: null } })
const versions = ref([])
const selectedVersion = ref('')
const windowDays = ref(14)
const report = ref(null)
const selectedRunKey = ref(null)
const loading = ref(true)
const error = ref('')
const activeHistoryDay = ref(null)
const activeView = ref('overview')
const activeRun = ref(null)
const activeRunTab = ref('agent-analysis')
const activeRunAreaKey = ref(null)
const closeRunButton = ref(null)
let lastFocusedElement = null
const views = [
  { id: 'overview', label: 'Overview' },
  { id: 'trend', label: 'Trend' }
]
const buildDetailTabs = [
  { id: 'agent-analysis', label: 'Agent analysis' },
  { id: 'product-areas', label: 'Product areas' }
]
const odhVersion = computed(() => versions.value.find(item => item.version === 'stream:odh-nightly'))
const downstreamVersions = computed(() => versions.value.filter(item => item.version !== 'stream:odh-nightly' && item.version !== 'unversioned'))
const activeRunFindings = computed(() => {
  const analysis = activeRun.value?.agentAnalysis
  if (!analysis) return []
  return (analysis.findings || []).filter(finding => (
    finding.suggestedTeam
    || finding.category
    || finding.jiraIssue
    || findingExplanation(analysis.summary, finding.explanation)
  ))
})
const activeRunRootCause = computed(() => rootCauseSummary(activeRun.value?.agentAnalysis?.summary))
const navigatorRuns = computed(() => {
  const runs = report.value?.recentRuns || []
  const latest = report.value?.latestRun
  return latest && !runs.some(run => run.runKey === latest.runKey) ? [latest, ...runs] : runs
})
const selectedRun = computed(() => navigatorRuns.value.find(run => run.runKey === selectedRunKey.value) || report.value?.latestRun || null)
const latestRootCause = computed(() => rootCauseSummary(selectedRun.value?.agentAnalysis?.summary))

function resultLabel(result) {
  return ({ SUCCESS: 'Passed', UNSTABLE: 'Unstable', FAILURE: 'Failed', ABORTED: 'Aborted' })[result] || 'No build'
}

function resultIcon(result) {
  return ({ SUCCESS: CircleCheck, UNSTABLE: CircleAlert, FAILURE: CircleX, ABORTED: Clock3 })[result] || Info
}

function resultIconClass(result) {
  if (result === 'SUCCESS') return 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
  if (result === 'FAILURE') return 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300'
  if (result === 'UNSTABLE' || result === 'ABORTED') return 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'
  return 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300'
}

function resultTextClass(result) {
  if (result === 'SUCCESS') return 'text-emerald-700 dark:text-emerald-300'
  if (result === 'FAILURE') return 'text-red-700 dark:text-red-300'
  if (result === 'UNSTABLE' || result === 'ABORTED') return 'text-amber-700 dark:text-amber-300'
  return 'text-slate-500 dark:text-slate-400'
}

function latestCardClass(data) {
  if (data.status === 'stale' || ['UNSTABLE', 'ABORTED'].includes(data.latestRun?.run.result)) return 'border-amber-200 border-t-amber-500 dark:border-amber-800 dark:border-t-amber-500'
  if (data.latestRun?.run.result === 'FAILURE') return 'border-red-200 border-t-red-600 dark:border-red-800 dark:border-t-red-500'
  if (data.latestRun?.run.result === 'SUCCESS') return 'border-slate-200 border-t-emerald-600 dark:border-slate-700 dark:border-t-emerald-500'
  return 'border-slate-200 border-t-slate-400 dark:border-slate-700 dark:border-t-slate-500'
}

function releaseSignalClass(data) {
  if (data.status === 'failing') return 'bg-red-50 text-red-900 dark:bg-red-900/30 dark:text-red-100'
  if (['needs-attention', 'incomplete', 'stale'].includes(data.status) || hasUnknownEnvironment(data)) return 'bg-amber-50 text-amber-900 dark:bg-amber-900/30 dark:text-amber-100'
  if (data.status === 'healthy') return 'bg-emerald-50 text-emerald-900 dark:bg-emerald-900/30 dark:text-emerald-100'
  return 'bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-200'
}

function hasUnknownEnvironment(data) {
  return !!data.environments?.some(item => item.name === 'Unknown environment')
}

function latestEnvironmentUnknown(data) {
  return !!data.latestRun?.environment && !data.latestRun.environment.name
}

function formatDuration(ms) {
  const minutes = Math.round(ms / 60000)
  return minutes < 1 ? '<1 min' : `${minutes} min`
}

const StatusBadge = defineComponent({
  props: { status: { type: String, default: 'UNKNOWN' } },
  setup(badgeProps) {
    return () => h('span', {
      class: `inline-flex rounded-full px-2.5 py-1 text-xs font-bold ${badgeClass(badgeProps.status)}`
    }, badgeProps.status.replaceAll('-', ' '))
  }
})

function badgeClass(status) {
  if (['SUCCESS', 'healthy'].includes(status)) return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200'
  if (['UNSTABLE', 'ABORTED', 'needs-attention', 'unstable'].includes(status)) return 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200'
  if (['FAILURE', 'failing'].includes(status)) return 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200'
  return 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200'
}

function historyGroups(data) {
  const linked = data.dailyTrend || []
  if (!linked.length) return []
  const hasRuns = linked.some(day => day.total > 0)
  return [{
    id: 'release',
    title: hasRuns ? `${reportLabel(data)} · build history` : `${reportLabel(data)} · no builds in this window`,
    days: linked
  }]
}

function areaTrendDates(data) {
  const dailyDates = (data.dailyTrend || []).map(day => day.date).filter(Boolean)
  if (dailyDates.length) return dailyDates
  return [...new Set((data.recentRuns || []).map(run => utcDateFor(run.run.completedAt)).filter(Boolean))].sort()
}

function areaTrendRows(data) {
  const dates = areaTrendDates(data)
  const areas = new Map()
  const areaFor = (test, date) => {
    const key = areaKeyFor(test)
    if (!areas.has(key)) areas.set(key, { key, name: formatAreaName(key), days: new Map() })
    const area = areas.get(key)
    if (!area.days.has(date)) area.days.set(date, { date, passed: 0, failed: 0, hasData: false })
    return area
  }
  for (const run of data.recentRuns || []) {
    const date = utcDateFor(run.run.completedAt)
    if (!date || !dates.includes(date)) continue
    const recordCase = (test, status) => {
      const day = areaFor(test, date).days.get(date)
      day[status] += 1
      day.hasData = true
    }
    for (const test of run.tests?.passedCases || []) recordCase(test, 'passed')
    for (const test of run.tests?.failedCases || []) recordCase(test, 'failed')
  }
  return [...areas.values()]
    .map(area => {
      const days = dates.map(date => area.days.get(date) || { date, passed: 0, failed: 0, hasData: false })
      return {
        ...area,
        days,
        totalPassed: days.reduce((sum, day) => sum + day.passed, 0),
        totalFailed: days.reduce((sum, day) => sum + day.failed, 0)
      }
    })
    .sort((firstArea, secondArea) => secondArea.totalFailed - firstArea.totalFailed || secondArea.totalPassed - firstArea.totalPassed || firstArea.name.localeCompare(secondArea.name))
}

function areaTrendCellClass(cell) {
  if (!cell.hasData) return 'border-slate-300 bg-slate-200 dark:border-slate-600 dark:bg-slate-600'
  if (cell.failed) return 'border-red-600 bg-red-500 dark:border-red-500 dark:bg-red-700'
  return 'border-emerald-600 bg-emerald-500 dark:border-emerald-500 dark:bg-emerald-700'
}

function areaTrendCellTitle(areaName, cell) {
  const date = formatTrendDate(cell.date)
  if (!cell.hasData) return `${areaName}, ${date}: no area details`
  return `${areaName}, ${date}: ${cell.passed} passed, ${cell.failed} failed`
}

function runsForHistoryDay(day) {
  return (report.value?.recentRuns || []).filter(run => utcDateFor(run.run.completedAt) === day.date)
}

function utcDateFor(value) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10)
}

function reportLabel(data) {
  return data.label || data.version
}

const historyCategories = [
  { id: 'successful', label: 'successful', class: 'border-emerald-600 bg-emerald-500' },
  { id: 'unsuccessful', label: 'unsuccessful', class: 'border-red-600 bg-red-500' },
  { id: 'mixed', label: 'mixed', class: 'border-amber-500 bg-amber-300' },
  { id: 'no-run', label: 'no-run', class: 'border-gray-300 bg-gray-100 dark:border-gray-600 dark:bg-gray-700' }
]

function historyCategory(day) {
  if (!day.total) return 'no-run'
  if (day.successful && day.successful < day.total) return 'mixed'
  return day.successful === day.total ? 'successful' : 'unsuccessful'
}

function historyCategoryCount(days, category) {
  return days.filter(day => historyCategory(day) === category).length
}

function overviewHistoryClass(day) {
  const category = historyCategory(day)
  if (category === 'successful') return 'border-emerald-600 bg-emerald-500 text-white'
  if (category === 'unsuccessful') return 'border-red-600 bg-red-500 text-white'
  if (category === 'mixed') return 'border-amber-500 bg-amber-300 text-amber-950'
  return 'border-gray-300 bg-gray-100 text-gray-600 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200'
}

function overviewHistoryLabel(day) {
  const partial = day.partial ? ', partial UTC day' : ''
  const category = historyCategory(day)
  if (category === 'no-run') return `${formatTrendDate(day.date)}${partial}: no runs`
  return `${formatTrendDate(day.date)}${partial}: ${category}, ${day.total} run${day.total === 1 ? '' : 's'}, ${historySummary(day)}`
}

function historyTileClass(day) {
  if (!day.total) return 'border-gray-200 bg-gray-100 text-gray-500 dark:border-gray-700 dark:bg-gray-700 dark:text-gray-300'
  if (day.failing) return 'border-red-600 bg-red-500 text-white shadow-sm dark:border-red-500 dark:bg-red-700'
  if (day.unstable || day.aborted) return 'border-amber-500 bg-amber-300 text-amber-950 shadow-sm dark:border-amber-500 dark:bg-amber-700 dark:text-amber-50'
  return 'border-emerald-600 bg-emerald-500 text-white shadow-sm dark:border-emerald-500 dark:bg-emerald-700'
}

function historySummary(day) {
  if (!day.total) return 'No runs'
  const counts = []
  if (day.successful) counts.push(`${day.successful} passed`)
  if (day.unstable) counts.push(`${day.unstable} unstable`)
  if (day.failing) counts.push(`${day.failing} failed`)
  if (day.aborted) counts.push(`${day.aborted} aborted`)
  return counts.join(' · ')
}

function historyAriaLabel(day) {
  const partial = day.partial ? ', partial UTC day' : ''
  return `${formatTrendDate(day.date)}${partial}: ${day.total ? `${day.total} run${day.total === 1 ? '' : 's'}, ${historySummary(day)}` : 'no runs'}`
}

function selectHistoryDay(group, day) {
  activeHistoryDay.value = { groupId: group.id, day }
}

function scrollHistory(event, direction) {
  const row = event.currentTarget
  row.scrollLeft += direction * Math.max(120, row.clientWidth * 0.7)
}

function formatTrendDate(date) {
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`))
}

function formatShortDate(value) {
  if (!value) return 'Unknown date'
  return new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(value))
}

function statusLabel(status) {
  return ({ healthy: 'Clean', failing: 'Failing', 'needs-attention': 'Needs attention', incomplete: 'Incomplete', stale: 'Stale', 'no-data': 'Unconfirmed' })[status] || 'Unknown'
}

function releaseStatusLabel(data) {
  return data.status === 'healthy' && (hasUnknownEnvironment(data) || latestEnvironmentUnknown(data)) ? 'Coverage unknown' : statusLabel(data.status)
}

function statusInfo(data) {
  if (data.status === 'healthy' && latestEnvironmentUnknown(data)) return 'The latest build passed, but its environment was not reported. Health for a named environment is not confirmed.'
  if (data.status === 'healthy' && hasUnknownEnvironment(data)) return 'The named environments have current passing runs, but some runs have no environment label. Coverage may be incomplete.'
  if (data.status === 'healthy') return 'Every reported environment has a current passing run in the selected window.'
  if (data.status === 'failing') return 'At least one environment has a latest failure in the selected window.'
  if (data.status === 'needs-attention') return 'At least one environment has an unstable or aborted latest result.'
  if (data.status === 'incomplete' && hasUnknownEnvironment(data)) return 'Some builds lack an environment value, so health for each environment cannot be confirmed.'
  if (data.status === 'incomplete') return 'At least one reported environment has no run in the selected window, so health is not confirmed everywhere.'
  if (data.status === 'stale') return `No builds for ${reportLabel(data)} fall in the selected window. The latest known build is shown for context.`
  return `No build linked to ${reportLabel(data)} is available to confirm health.`
}

function environmentSummary(data) {
  if (data.environments.every(item => item.name === 'Unknown environment')) return 'Environment unknown'
  const failing = data.environments.filter(item => item.health === 'failing').length
  const attention = data.environments.filter(item => item.rolling.total && ['unstable', 'aborted'].includes(item.health)).length
  const stale = data.environments.filter(item => item.latestRun && !item.rolling.total).length
  if (failing) return `${failing} failing`
  if (attention) return `${attention} need attention`
  if (stale) return `${stale} stale`
  return `${data.environments.length} passing`
}

function answerTitle(data) {
  if (data.status === 'failing') return 'At least one environment is failing'
  if (data.status === 'needs-attention') return 'At least one environment needs attention'
  if (data.status === 'incomplete') return hasUnknownEnvironment(data) ? 'Environment coverage is incomplete' : 'Health is incomplete'
  if (data.status === 'stale') return `No recent build for ${reportLabel(data)}`
  if (data.status === 'healthy' && latestEnvironmentUnknown(data)) return 'Latest build passed; environment unknown'
  if (data.status === 'healthy' && hasUnknownEnvironment(data)) return 'Named environments passed; some runs unassigned'
  if (data.status === 'healthy') return 'Clean in all reported environments'
  return `No builds linked to ${reportLabel(data)}`
}

function answerDetail(data) {
  if (data.status === 'failing') {
    const failing = data.environments.filter(item => item.rolling.total && item.health === 'failing')
    const names = failing.map(item => item.name)
    const counts = failing.map(item => failureCount(item.latestRun))
    const failedTests = counts.every(Number.isInteger) ? counts.reduce((total, count) => total + count, 0) : null
    const result = failedTests === null ? 'Failure count unavailable' : failedTests ? `${failedTests} failed test${failedTests === 1 ? '' : 's'}` : 'Latest build did not complete cleanly'
    const ownerCoverage = failedTests ? [...new Set(failing.map(item => ownerCoverageSummary(item.latestRun)))].join('; ') : ''
    return `${names.join(', ')} · ${result}${ownerCoverage ? ` · ${ownerCoverage}` : ''}`
  }
  if (data.status === 'needs-attention') {
    const names = data.environments.filter(item => item.rolling.total && ['unstable', 'aborted'].includes(item.health)).map(item => item.name)
    return `${names.join(', ')} · latest result needs attention.`
  }
  if (data.status === 'stale') return `No builds for ${reportLabel(data)} in the last ${data.days} days.`
  if (data.status === 'incomplete') {
    if (hasUnknownEnvironment(data)) return latestEnvironmentUnknown(data) ? 'The latest build has no environment value.' : 'Some builds have no environment value.'
    const stale = data.environments.filter(item => item.latestRun && !item.rolling.total)
    const lastResults = stale.map(item => `${item.name} · last ${item.latestRun.run.result} ${formatShortDate(item.latestRun.run.completedAt)}`).join('; ')
    return `No recent run for ${lastResults}.`
  }
  if (data.status === 'healthy') return ''
  return `No build linked to ${reportLabel(data)} is available to confirm health.`
}

function hasFailure(run) {
  return ['FAILURE', 'UNSTABLE', 'ABORTED'].includes(run.run.result)
}

function failureCount(run) {
  if (Number.isInteger(run.tests?.counts?.failed)) return run.tests.counts.failed
  return null
}

function selectedFailureSummary(run) {
  if (testResultsUnavailable(run)) return 'Test results unavailable'
  const failed = run.tests?.counts?.failed
  if (Number.isInteger(failed)) return `${failed} failed test${failed === 1 ? '' : 's'}`
  const cases = run.tests?.failedCases
  if (cases?.length) return `${cases.length} reported failed case${cases.length === 1 ? '' : 's'}; failure count unavailable`
  return 'Failure count unavailable'
}

function testResultsUnavailable(run) {
  return run.tests?.collectionState === 'unavailable'
}

function areaKeyFor(test) {
  return test.area?.trim() || 'unassigned-area'
}

function formatAreaName(value) {
  if (value === 'unassigned-area') return 'Unassigned area'
  if (value === 'maas') return 'MaaS'
  return value
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[-_]+/g, ' ')
    .replace(/\b[a-z]/g, match => match.toUpperCase())
}

function areaSummaries(run) {
  const groups = new Map()
  const areaFor = (test) => {
    const key = areaKeyFor(test)
    if (!groups.has(key)) groups.set(key, { key, name: formatAreaName(key), passed: 0, failed: 0, tests: [] })
    return groups.get(key)
  }
  for (const test of run.tests?.passedCases || []) areaFor(test).passed += 1
  for (const test of run.tests?.failedCases || []) {
    const area = areaFor(test)
    area.failed += 1
    area.tests.push(test)
  }
  return [...groups.values()]
    .map(area => ({ ...area, total: area.passed + area.failed }))
    .sort((firstArea, secondArea) => secondArea.failed - firstArea.failed || secondArea.passed - firstArea.passed || firstArea.name.localeCompare(secondArea.name))
}

function areaStatusClass(area) {
  if (area.failed) return 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200'
  if (area.passed) return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200'
  return 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300'
}

function areaRowClass(area) {
  if (area.failed) return 'border-red-300 bg-red-100/80 hover:border-red-400 hover:bg-red-200/80 hover:shadow-md dark:border-red-800 dark:bg-red-950/50 dark:hover:border-red-700 dark:hover:bg-red-900/50'
  return 'border-slate-200 bg-slate-50 hover:border-blue-300 hover:bg-blue-50 hover:shadow-md dark:border-slate-700 dark:bg-slate-900/40 dark:hover:border-blue-800 dark:hover:bg-slate-800'
}

function areaCountLabel(area) {
  if (area.failed) return `${area.failed} failed`
  if (area.passed) return `${area.passed} passed`
  return 'No cases'
}

function areaOwnership(area) {
  const ownerships = area.tests
    .map(test => test.ownership)
    .filter(Boolean)
  if (!ownerships.length) return null

  const teams = [...new Set(ownerships.map(ownership => ownership.teamName).filter(Boolean))]
  const individuals = [...new Map(
    ownerships
      .flatMap(ownership => ownership.individuals || [])
      .filter(individual => individual?.name || individual?.uid)
      .map(individual => [`${individual.uid || individual.name}:${individual.role || 'unknown'}`, individual])
  ).values()]
    .map(individual => {
      const name = individual.name || individual.uid
      const role = individual.role
        ? individual.role.replaceAll('-', ' ')
        : 'unknown'
      return `${name} (${role})`
    })

  if (!teams.length && !individuals.length) return null
  return { teams, individuals }
}

function unreportedFailureCount(run) {
  const cases = run.tests?.failedCases || []
  const failed = Number.isInteger(run.tests?.counts?.failed) ? run.tests.counts.failed : cases.length
  return Math.max(failed - cases.length, 0)
}

function ownerNames(run) {
  return [...new Set((run.tests?.failedCases || []).map(test => test.ownership?.teamName).filter(Boolean))]
}

function ownerCoverageSummary(run) {
  const cases = run.tests?.failedCases || []
  const mapped = cases.filter(test => test.ownership?.teamName).length
  const total = Number.isInteger(run.tests?.counts?.failed) ? run.tests.counts.failed : cases.length
  const owners = ownerNames(run)
  if (run.tests?.failedCasesTruncated) {
    const label = owners.length ? owners.join(', ') : 'Owner not reported'
    return `${label} · ${mapped} mapped in truncated details`
  }
  if (!owners.length) return `Owner not reported · 0/${total} mapped`
  return `${owners.join(', ')} mapped to ${mapped}/${total}`
}

function ownershipSummary(run) {
  const cases = run.tests?.failedCases || []
  const owners = ownerNames(run)
  const mappedCount = cases.filter(test => test.ownership?.teamName).length
  const failed = run.tests?.counts?.failed
  const knownTotal = Number.isInteger(failed) ? failed : cases.length
  const partial = run.tests?.failedCasesTruncated || mappedCount < knownTotal
  if (!cases.length) return 'No failing test owner reported'
  const scope = knownTotal === 1 && mappedCount === 1
    ? 'for the failing test'
    : `${partial ? `on ${mappedCount} of ${knownTotal}` : `on all ${mappedCount}`} failed test case${knownTotal === 1 ? '' : 's'}`
  if (owners.length === 1) return `Mapped test owner ${scope}: ${owners[0]} (area to investigate)`
  if (owners.length > 1) return `Mapped test owners ${scope}: ${owners.join(', ')} (areas to investigate)`
  return 'No test owner mapped to the available failed cases'
}

function ownershipForTest(test) {
  if (test.ownership?.teamName) {
    const source = test.ownership.source ? ` · mapped from ${test.ownership.source}` : ''
    const confidence = test.ownership.confidence ? ` · ${test.ownership.confidence} confidence` : ''
    return `Test owner: ${test.ownership.teamName}${source}${confidence}`
  }
  return 'Test owner not reported'
}

function findingTitle(finding) {
  return finding.suggestedTeam || finding.category || finding.id || 'Agent finding'
}

function findingCaseCount(finding) {
  return (finding.failedCases || []).length
}

function areaOwnerSummary(area) {
  const mapped = area.tests.filter(test => test.ownership?.teamName)
  if (!mapped.length) return 'No test owner mapped'
  const owners = [...new Set(mapped.map(test => test.ownership.teamName))]
  return `${owners.join(', ')} mapped to ${mapped.length}/${area.tests.length}`
}

function findingExplanation(summary, explanation) {
  if (!explanation) return ''
  return summary?.startsWith(explanation) ? '' : explanation
}

function rootCauseSummary(markdown) {
  const report = typeof markdown === 'string' ? markdown : ''
  const sectionPatterns = [
    /^###\s+Root Cause Summary\s*$/m,
    /^###\s+Executive Summary\s*$/m,
    /^###\s+Root Cause Analysis\s*$/m,
    /^###\s+Failure Analysis by Root Cause\s*$/m,
    /^##\s+Failure Cluster Analysis\s*$/m,
    /^###\s+Root Cause:.*$/m,
    /^####\s+Root Cause\s*$/m,
    /^##\s+.*Deep Analysis\s*$/m,
    /^##\s+.*Pipeline Failure Details\s*$/m
  ]
  for (const pattern of sectionPatterns) {
    const section = extractMarkdownSection(report, pattern)
    if (section) return section
  }
  return ''
}

function extractMarkdownSection(markdown, headingPattern) {
  const heading = markdown.match(headingPattern)
  if (!heading) return ''
  const headingLevel = heading[0].match(/^#+/)[0].length
  const contentStart = heading.index + heading[0].length
  const remainder = markdown.slice(contentStart)
  const nextHeading = remainder.match(new RegExp(`^#{1,${headingLevel}}\\s+`, 'm'))
  const contentEnd = nextHeading ? nextHeading.index : remainder.length
  return remainder
    .slice(0, contentEnd)
    .trim()
    .replace(/\n-{3,}\s*$/, '')
}

function testEvidenceCoverage(run) {
  const cases = run.tests?.failedCases || []
  const failed = run.tests?.counts?.failed
  if (run.tests?.failedCasesTruncated) return `Showing a partial list of ${cases.length} failed-case details; the publisher limited the evidence.`
  if (Number.isInteger(failed) && failed > cases.length && cases.length > 0) return `${failed} failed tests were reported, with details for ${cases.length}; owner mappings may not cover every failure.`
  return ''
}

function testCountsSummary(run) {
  const counts = run.tests?.counts || {}
  if (['passed', 'failed', 'skipped'].every(key => counts[key] == null)) return 'Test counts were not reported.'
  return ['passed', 'failed', 'skipped'].map(key => counts[key] == null ? `${key} count unavailable` : `${counts[key]} ${key}`).join(' · ')
}

async function openRun(run, area = null) {
  lastFocusedElement = document.activeElement
  activeRun.value = run
  activeRunTab.value = area ? 'product-areas' : run.agentAnalysis ? 'agent-analysis' : 'product-areas'
  activeRunAreaKey.value = area?.key || null
  await nextTick()
  closeRunButton.value?.focus()
}

function closeRun() {
  activeRun.value = null
  activeRunTab.value = 'agent-analysis'
  activeRunAreaKey.value = null
  lastFocusedElement?.focus?.()
  lastFocusedElement = null
}

function formatRate(value) {
  return value === null || value === undefined ? '—' : `${value}%`
}

function formatDate(value) {
  if (!value) return 'Unknown time'
  return new Intl.DateTimeFormat(undefined, {
    year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
    timeZone: 'UTC', timeZoneName: 'short'
  }).format(new Date(value))
}

async function loadVersions() {
  const response = await fetch(`${API_BASE}/versions`)
  if (!response.ok) throw new Error(`Could not load build versions (${response.status})`)
  const data = await response.json()
  versions.value = data.versions || []
}

async function loadReport() {
  activeHistoryDay.value = null
  activeRun.value = null
  if (!selectedVersion.value) {
    report.value = null
    loading.value = false
    return
  }
  const requestVersion = selectedVersion.value
  const requestDays = windowDays.value
  const queryId = ++latestQueryId
  loading.value = true
  error.value = ''
  try {
    const query = new URLSearchParams({ version: requestVersion, days: String(requestDays) })
    const response = await fetch(`${API_BASE}/report?${query}`)
    if (!response.ok) throw new Error(`Could not load build health (${response.status})`)
    const data = await response.json()
    if (queryId === latestQueryId) {
      report.value = data
      selectedRunKey.value = data.latestRun?.runKey || null
    }
  } catch (err) {
    if (queryId === latestQueryId) {
      error.value = err.message || 'Could not load build health'
      report.value = null
    }
  } finally {
    if (queryId === latestQueryId) loading.value = false
  }
}

let latestQueryId = 0

onMounted(async () => {
  try {
    await loadVersions()
    if (props.initialVersion === 'stream:odh-nightly' && odhVersion.value) {
      selectedVersion.value = props.initialVersion
    } else if (props.initialVersion && downstreamVersions.value.some(item => item.version === props.initialVersion)) {
      selectedVersion.value = props.initialVersion
    } else if (odhVersion.value) {
      selectedVersion.value = odhVersion.value.version
    } else {
      selectedVersion.value = downstreamVersions.value[0]?.version || ''
    }
    if (!selectedVersion.value) await loadReport()
  } catch (err) {
    error.value = err.message || 'Could not load build health'
    loading.value = false
  }
})

watch([selectedVersion, windowDays], loadReport)
</script>
