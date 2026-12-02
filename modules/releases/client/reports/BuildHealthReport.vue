<template>
  <div class="build-health-report space-y-5 text-slate-800 dark:text-slate-100">
    <header class="flex flex-wrap items-end justify-between gap-4">
      <div>
        <p class="mb-2 text-[10px] font-bold uppercase tracking-[0.18em] text-blue-600 dark:text-blue-400">Releases / Reports</p>
        <div class="flex items-center gap-2">
          <h2 class="text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white">Dashboard E2E Build Health</h2>
          <ReportInfoBubble label="About Dashboard E2E Build Health" text="This report tracks published Jenkins Dashboard E2E builds across ODH nightly and downstream releases. Unsupported downstream releases are hidden by default when Product Pages identifies them. Stream cards show the latest build; history and health use the last 14 days. Failed, unstable, and aborted builds count as unsuccessful." />
        </div>
      </div>
    </header>

    <div class="grid gap-4 lg:grid-cols-[220px_minmax(0,1fr)]">
      <nav aria-label="Build health navigator" class="space-y-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-800">
        <div>
          <h3 class="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">Streams</h3>
          <button v-if="odhVersion" type="button" :aria-pressed="selectedVersion === odhVersion.version" class="block w-full rounded-md px-3 py-2 text-left text-sm font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600" :class="selectedVersion === odhVersion.version ? 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-white' : 'hover:bg-slate-100 dark:hover:bg-slate-700'" @click="selectedVersion = odhVersion.version">ODH nightly</button>
          <p v-if="downstreamVersions.length" class="mt-3 px-3 text-xs font-semibold text-slate-500">Downstream product</p>
          <button v-for="item in downstreamVersions" :key="item.version" type="button" :aria-pressed="selectedVersion === item.version" class="block w-full rounded-md px-3 py-2 text-left text-sm font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600" :class="selectedVersion === item.version ? 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-white' : 'hover:bg-slate-100 dark:hover:bg-slate-700'" @click="selectedVersion = item.version">{{ item.label || item.version }} <span v-if="item.unsupported" class="ml-1 text-xs font-normal text-slate-500 dark:text-slate-400">Unsupported</span></button>
          <button v-if="unknownVersion" type="button" :aria-pressed="selectedVersion === unknownVersion.version" class="mt-3 block w-full rounded-md px-3 py-2 text-left text-sm font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600" :class="selectedVersion === unknownVersion.version ? 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-white' : 'hover:bg-slate-100 dark:hover:bg-slate-700'" @click="selectedVersion = unknownVersion.version">{{ unknownVersion.label || 'Unknown release' }}</button>
          <button v-if="hasUnsupported" type="button" :aria-pressed="showUnsupported" class="mt-3 px-3 text-left text-xs font-bold text-blue-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 dark:text-blue-300" @click="toggleUnsupported">{{ showUnsupported ? 'Hide unsupported streams' : 'Show unsupported streams' }}</button>
        </div>
        <section v-if="!loading && !error && report" aria-label="Run list">
          <h3 ref="runsHeading" tabindex="-1" class="text-xs font-bold uppercase tracking-wide text-slate-500">Runs</h3>
          <div v-if="selectedDay" class="mt-2 space-y-1 text-xs text-slate-600 dark:text-slate-300">
            <p class="font-semibold">Runs on {{ formatTrendDate(selectedDay.date) }} (UTC){{ selectedDay.partial ? ' · partial day' : '' }}</p>
            <button type="button" class="font-bold text-blue-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 dark:text-blue-300" @click="showAllRuns(true)">Show all runs</button>
          </div>
          <p v-else class="mt-2 text-xs text-slate-500 dark:text-slate-400">All available runs</p>
          <div aria-live="polite" aria-atomic="true" class="mt-2 text-xs text-slate-500 dark:text-slate-400">
            <p v-if="runsLoading">Loading runs…</p>
            <p v-else-if="runsError" role="alert">{{ runsError }}</p>
            <p v-else-if="listTotal">Showing {{ (runsPage - 1) * RUNS_PAGE_SIZE + 1 }}–{{ Math.min(runsPage * RUNS_PAGE_SIZE, listTotal) }} of {{ listTotal }} runs</p>
            <p v-else>{{ selectedDay ? 'No runs on this day.' : 'No runs recorded for this stream.' }}</p>
          </div>
          <button v-if="runsError && !selectedDay" type="button" class="mt-2 text-xs font-bold text-blue-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 dark:text-blue-300" @click="loadRuns">Retry</button>
          <div v-if="!runsLoading && !runsError && navigatorRuns.length" class="mt-2 max-h-96 space-y-1 overflow-y-auto">
            <button v-for="run in navigatorRuns" :key="run.runKey" type="button" :aria-pressed="selectedRun?.runKey === run.runKey" class="block w-full rounded-md px-3 py-2 text-left text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600" :class="selectedRun?.runKey === run.runKey ? 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-white' : 'hover:bg-slate-100 dark:hover:bg-slate-700'" @click="selectRun(run)">
              <span class="font-bold">Build #{{ run.jenkins.buildNumber }}</span> <span v-if="run.runKey === latestKnownRun?.runKey" class="text-xs">Latest</span><span class="block text-xs">{{ resultLabel(run.run.result) }} · {{ formatDate(run.run.completedAt) }}</span>
            </button>
          </div>
          <div v-if="listTotal > RUNS_PAGE_SIZE" role="navigation" aria-label="Run pages" class="mt-3 flex items-center gap-0.5 overflow-x-auto text-xs">
            <template v-for="item in pageLinks" :key="item">
              <span v-if="typeof item === 'string'" aria-hidden="true" class="w-6 shrink-0 text-center text-slate-500">…</span>
              <button v-else type="button" :aria-label="`Page ${item}`" :aria-current="item === runsPage ? 'page' : undefined" :aria-disabled="runsLoading" class="w-6 shrink-0 rounded py-1 font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 aria-disabled:cursor-not-allowed" :class="item === runsPage ? 'bg-blue-700 text-white dark:bg-blue-600' : 'text-blue-700 hover:bg-blue-50 dark:text-blue-300 dark:hover:bg-slate-700'" @click="changeRunsPage(item)">{{ item }}</button>
            </template>
          </div>
        </section>
      </nav>
      <div class="min-w-0 space-y-4">
      <BuildHealthStreamStatus v-if="visibleVersions.length" :versions="visibleVersions" :selected-version="selectedVersion" @select="selectStream" />
    <div v-if="loading" role="status" class="rounded-xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500 dark:border-slate-700 dark:bg-slate-800">Loading build health…</div>
    <div v-else-if="error" role="alert" class="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-200">{{ error }}</div>
    <div v-else-if="versions.length === 0" class="rounded-xl border border-slate-200 bg-white p-10 text-center dark:border-slate-700 dark:bg-slate-800">
      <h3 class="text-lg font-bold">No build history reported yet</h3>
      <p class="mt-2 text-sm text-slate-500 dark:text-slate-400">Builds will appear here after Jenkins publishes their results.</p>
    </div>
    <div v-else-if="visibleVersions.length === 0" class="rounded-xl border border-slate-200 bg-white p-10 text-center dark:border-slate-700 dark:bg-slate-800">
      <h3 class="text-lg font-bold">No supported streams with build history</h3>
      <p class="mt-2 text-sm text-slate-500 dark:text-slate-400">Show unsupported streams to view their builds.</p>
    </div>

    <template v-else-if="report">
      <div class="flex gap-1 overflow-x-auto border-b border-slate-200 dark:border-slate-700" role="tablist" aria-label="Build health views">
        <button v-for="view in views" :key="view.id" type="button" role="tab" :aria-selected="activeView === view.id" :class="activeView === view.id ? 'border-blue-600 text-blue-700 dark:text-blue-300' : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white'" class="shrink-0 border-b-2 px-4 py-3 text-sm font-bold transition-colors" @click="activeView = view.id">{{ view.label }}</button>
      </div>

      <div v-if="activeView === 'overview'" role="tabpanel" class="space-y-4">
        <section v-if="report.dailyTrend?.length" aria-label="Daily build history" class="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-slate-800">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div><h3 class="text-base font-bold">Daily build history</h3><p class="mt-1 text-xs text-slate-500 dark:text-slate-400">{{ reportLabel(report) }} · {{ WINDOW_DAYS }}-day window · UTC · * partial day · Select a day to view its latest build</p></div>
            <button type="button" class="text-xs font-bold text-blue-700 hover:underline dark:text-blue-300" @click="activeView = 'trend'">View detailed trend →</button>
          </div>
          <div class="mt-4 flex flex-wrap gap-1" aria-label="Daily outcomes">
            <button v-for="day in report.dailyTrend" :key="day.date" type="button" :aria-label="overviewHistoryLabel(day)" :aria-pressed="selectedDay?.date === day.date" :title="overviewHistoryLabel(day)" class="grid h-9 min-w-9 place-items-center rounded border text-xs font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600" :class="[overviewHistoryClass(day), selectedDay?.date === day.date ? 'ring-2 ring-blue-600 ring-offset-2 dark:ring-offset-slate-800' : '']" @click="toggleDay(day)">{{ day.partial ? '*' : '' }}{{ day.total || '·' }}</button>
          </div>
          <div class="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-xs text-slate-600 dark:text-slate-300" role="group" aria-label="Daily outcome counts">
            <span v-for="category in historyCategories" :key="category.id" class="flex items-center gap-1.5"><i class="h-3 w-3 rounded-sm border" :class="category.class" aria-hidden="true"></i>{{ historyCategoryCount(report.dailyTrend, category.id) }} {{ category.label }} {{ historyCategoryCount(report.dailyTrend, category.id) === 1 ? 'day' : 'days' }}</span>
          </div>
        </section>
        <div class="grid gap-4 xl:grid-cols-[minmax(240px,0.8fr)_minmax(0,1fr)_minmax(0,1.2fr)]">
          <div class="space-y-4">
          <section ref="selectedBuildSection" tabindex="-1" aria-label="Selected build" class="relative rounded-xl border border-t-4 bg-white p-6 shadow-sm dark:bg-slate-800" :class="latestCardClass(report, selectedRun, latestKnownRun)">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="text-[11px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">{{ selectedRun && selectedRun.runKey === latestKnownRun?.runKey ? 'Latest build' : 'Selected build' }}</span>
            </div>
            <div class="mt-6 flex items-center gap-4">
              <div class="grid h-14 w-14 shrink-0 place-items-center rounded-full" :class="report.status === 'stale' && selectedRun?.runKey === latestKnownRun?.runKey && latestKnownRun?.runKey === report.latestRun?.runKey ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300' : resultIconClass(selectedRun?.run.result)">
                <component :is="report.status === 'stale' && selectedRun?.runKey === latestKnownRun?.runKey && latestKnownRun?.runKey === report.latestRun?.runKey ? Clock3 : resultIcon(selectedRun?.run.result)" class="h-7 w-7" aria-hidden="true" />
              </div>
              <div class="min-w-0">
                <p class="text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white">{{ report.status === 'stale' && selectedRun?.runKey === latestKnownRun?.runKey && latestKnownRun?.runKey === report.latestRun?.runKey ? 'No recent run' : resultLabel(selectedRun?.run.result) }}</p>
                <p class="mt-1 text-sm text-slate-500 dark:text-slate-400">{{ selectedRun ? `${report.status === 'stale' && selectedRun?.runKey === latestKnownRun?.runKey && latestKnownRun?.runKey === report.latestRun?.runKey ? 'Last known' : 'Build'} #${selectedRun.jenkins.buildNumber}${report.status === 'stale' && selectedRun?.runKey === latestKnownRun?.runKey && latestKnownRun?.runKey === report.latestRun?.runKey ? ` · ${resultLabel(selectedRun.run.result)}` : ''}` : 'No build linked to this selection' }}</p>
              </div>
            </div>
            <div class="mt-6 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400" v-if="selectedRun">
              <span>{{ formatDate(selectedRun.run.completedAt) }}</span><span aria-hidden="true">·</span><span>{{ selectedRun.environment?.name || 'Unknown environment' }}</span><span aria-hidden="true">·</span><span>{{ testCountsSummary(selectedRun) }}</span>
              <span aria-hidden="true">·</span><span>Duration: {{ selectedRun.run.durationMs != null ? formatDuration(selectedRun.run.durationMs) : 'Unknown' }}</span>
            </div>
              <div class="relative mt-5 z-20 rounded-lg px-3 py-2.5" :class="releaseSignalClass(report)">
              <p class="text-[10px] font-bold uppercase tracking-wide opacity-75">Build health · {{ releaseStatusLabel(report) }}</p>
              <p v-if="isNewerRun(latestKnownRun, report.latestRun)" class="mt-1 text-xs font-semibold">Health summary is based on an earlier snapshot. Refresh to update.</p>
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
            <p v-if="selectedRun?.jenkins.job" class="mt-3 break-all text-xs text-slate-500 dark:text-slate-400"><span class="font-bold">Jenkins job:</span> {{ selectedRun.jenkins.job }}</p>
            <a v-if="selectedRun?.jenkins.buildUrl" :href="selectedRun.jenkins.buildUrl" target="_blank" rel="noopener noreferrer" class="relative z-20 mt-4 inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-blue-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:bg-blue-600 dark:hover:bg-blue-500">Open in Jenkins <ArrowUpRight class="h-4 w-4" aria-hidden="true" /></a>
          </section>

          </div>

            <section aria-label="Agent analysis" class="min-w-0 rounded-xl border border-blue-200 bg-blue-50 p-5 text-sm text-slate-700 dark:border-blue-800 dark:bg-blue-950/40 dark:text-slate-200">
              <div class="flex flex-wrap items-center gap-2">
                <h3 class="text-sm font-bold">Agent analysis</h3>
                <span v-if="selectedRun?.agentAnalysis" class="rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-bold uppercase text-blue-800 dark:bg-blue-900/50 dark:text-blue-200">{{ selectedRun.agentAnalysis.reviewStatus || 'unverified' }}</span>
              </div>
              <template v-if="selectedRun?.agentAnalysis">
                <div v-if="selectedRootCause" class="mt-2 rounded-lg border border-amber-300 border-l-4 bg-amber-50 p-3 dark:border-amber-700 dark:bg-amber-950/40">
                  <div class="flex items-center gap-1.5">
                    <h4 class="text-xs font-bold uppercase tracking-wide text-amber-800 dark:text-amber-200">Root cause analysis</h4>
                    <ReportInfoBubble label="About agent root cause" text="This section is extracted from the unverified agent analysis. Treat it as an investigation lead until a human confirms the diagnosis." />
                  </div>
                  <AgentMarkdownContent class="mt-2 overflow-x-auto" :content="selectedRootCause" />
                </div>
                <details v-if="selectedRootCause" class="mt-2 rounded-lg border border-slate-200 bg-white/70 p-3 text-xs dark:border-slate-700 dark:bg-slate-900/50">
                  <summary class="cursor-pointer font-bold text-slate-700 hover:text-slate-900 dark:text-slate-200 dark:hover:text-white">Full TFA report</summary>
                  <div class="mt-2 overflow-x-auto">
                    <AgentMarkdownContent :content="selectedRun.agentAnalysis.summary" />
                  </div>
                </details>
                <div v-else class="mt-2 overflow-x-auto rounded-lg bg-white/70 p-3 dark:bg-slate-900/50">
                  <AgentMarkdownContent :content="selectedRun.agentAnalysis.summary" />
                </div>
                <ul v-if="selectedFindings.length" class="mt-3 space-y-2">
                  <li v-for="finding in selectedFindings" :key="finding.id" class="rounded-lg bg-white/70 p-3 text-xs dark:bg-slate-900/50">
                    <p class="font-bold">{{ findingTitle(finding) }}</p>
                    <p v-if="findingCaseCount(finding)" class="mt-1 text-slate-500 dark:text-slate-400">{{ findingCaseCount(finding) }} linked failed test{{ findingCaseCount(finding) === 1 ? '' : 's' }}</p>
                    <AgentMarkdownContent v-if="findingExplanation(selectedRun.agentAnalysis.summary, finding.explanation)" class="mt-1 text-xs" :content="findingExplanation(selectedRun.agentAnalysis.summary, finding.explanation)" />
                    <p v-if="finding.jiraIssue" class="mt-1 font-semibold">Jira: {{ finding.jiraIssue }}</p>
                  </li>
                </ul>
                <a v-if="selectedRun.agentAnalysis.url" :href="selectedRun.agentAnalysis.url" target="_blank" rel="noopener noreferrer" class="mt-3 inline-flex items-center gap-1 text-xs font-bold text-blue-700 hover:underline dark:text-blue-300">Open full TFA report <ArrowUpRight class="h-3.5 w-3.5" /></a>
              </template>
              <p v-else class="mt-2 text-xs font-semibold text-slate-600 dark:text-slate-300">{{ selectedRun ? 'Agent analysis was not reported for this build.' : 'No build selected.' }}</p>
            </section>

          <section class="min-w-0 rounded-xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-700 dark:bg-slate-800" aria-labelledby="latest-product-areas-title">
            <div class="flex items-center gap-1.5">
              <h3 id="latest-product-areas-title" class="text-[11px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">Selected build product areas</h3>
              <ReportInfoBubble label="About latest product areas" text="Passed and failed cases from the selected run are grouped by product area. Green means no failed cases were reported for that area; red means at least one failed case was reported. Owner mappings are investigation hints, not proof of responsibility." />
            </div>
            <template v-if="!selectedRun">
              <p class="mt-5 text-sm text-slate-500 dark:text-slate-400">No build is available for this selection.</p>
            </template>
            <template v-else-if="testResultsUnavailable(selectedRun)">
              <div class="mt-5 rounded-lg border border-amber-200 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-900/30">
                <p class="text-sm font-bold text-amber-900 dark:text-amber-100">Test results unavailable</p>
                <p class="mt-1 text-xs text-amber-800 dark:text-amber-200">Build #{{ selectedRun.jenkins.buildNumber }} did not publish passed or failed test cases, so product areas cannot be shown. This can happen when cluster or operator setup fails before the E2E tests start.</p>
              </div>
            </template>
            <template v-else-if="!areaSummaries(selectedRun).length">
              <p class="mt-5 text-sm text-slate-500 dark:text-slate-400">No product area details were reported for build #{{ selectedRun.jenkins.buildNumber }}.</p>
              <p v-if="hasFailure(selectedRun) && !selectedRun.tests?.failedCases?.length" class="mt-2 text-xs text-slate-500">Failing case and test owner were not reported.</p>
              <p v-if="testEvidenceCoverage(selectedRun)" class="mt-2 text-xs text-slate-500">{{ testEvidenceCoverage(selectedRun) }}</p>
            </template>
            <template v-else>
              <div class="mt-5">
                <p class="text-4xl font-black tracking-tight text-slate-900 dark:text-white">{{ failureCount(selectedRun) ?? '—' }}</p>
                <p class="mt-1 text-xs text-slate-500 dark:text-slate-400">{{ failureCount(selectedRun) === null ? 'Failure count unavailable' : 'failed tests' }} in build #{{ selectedRun.jenkins.buildNumber }} · {{ resultLabel(selectedRun.run.result) }}</p>
              </div>
              <ul class="mt-4 space-y-3">
                <li v-for="area in areaSummaries(selectedRun)" :key="area.key" class="rounded-lg border p-3 transition-all duration-150" :class="areaRowClass(area)">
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
                  <div v-if="area.tests.length" class="mt-3 space-y-2 border-t border-slate-200 pt-3 dark:border-slate-700">
                    <p class="text-xs font-bold">Failed test cases · {{ area.tests.length }} · {{ areaOwnerSummary(area) }}</p>
                    <div v-for="test in area.tests" :key="`${area.key}-${test.name}`" class="rounded-lg bg-white/70 p-3 text-xs dark:bg-slate-900/60">
                      <p class="break-words font-semibold leading-snug">{{ test.name || 'Failed test' }}</p>
                      <p class="mt-1 break-words text-slate-500 dark:text-slate-400">{{ test.suite || 'Unspecified suite' }}</p>
                      <div class="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-slate-500 dark:text-slate-400">
                        <span>{{ ownershipForTest(test) }}</span>
                        <span v-if="test.component">Component: {{ test.component }}</span>
                      </div>
                    </div>
                  </div>
                </li>
              </ul>
              <p v-if="hasFailure(selectedRun) && !selectedRun.tests?.failedCases?.length" class="mt-3 text-xs text-slate-500">Failing case and test owner were not reported.</p>
              <p v-if="unreportedFailureCount(selectedRun)" class="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 dark:bg-amber-900/30 dark:text-amber-200">{{ unreportedFailureCount(selectedRun) }} failure{{ unreportedFailureCount(selectedRun) === 1 ? ' has' : 's have' }} no case details, so component and owner could not be determined.</p>
              <p v-if="testEvidenceCoverage(selectedRun)" class="mt-2 text-xs text-slate-500">{{ testEvidenceCoverage(selectedRun) }}</p>
            </template>
          </section>
        </div>
      </div>

      <section v-else-if="activeView === 'trend'" role="tabpanel" class="space-y-4">
        <div class="flex flex-wrap items-end justify-between gap-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-700 dark:bg-slate-800">
          <div><p class="text-[11px] font-extrabold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">{{ WINDOW_DAYS }}-day trend</p><p class="mt-2 text-4xl font-black tracking-tight">{{ report.rolling.total ? formatRate(report.rolling.rate) : '—' }}</p><p class="mt-1 text-xs text-slate-500 dark:text-slate-400">{{ report.rolling.successful }} of {{ report.rolling.total }} builds passed</p></div>
          <div class="text-xs text-slate-500 dark:text-slate-400">Latest: <strong :class="resultTextClass(latestKnownRun?.run.result)">{{ resultLabel(latestKnownRun?.run.result) }}</strong></div>
        </div>

        <section v-if="historyGroups(report).length" class="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-slate-800" aria-labelledby="build-history-heading">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div class="flex items-center gap-1.5"><h3 id="build-history-heading" class="text-base font-bold">Daily history</h3><ReportInfoBubble label="About the daily history" text="Each square is a UTC date in the selected window. A star marks a partial edge date. Select a square to inspect its results." /></div>
            <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400" role="group" aria-label="History color legend"><span class="flex items-center gap-1"><i class="h-2.5 w-2.5 rounded-sm bg-emerald-500"></i>Passed</span><span class="flex items-center gap-1"><i class="h-2.5 w-2.5 rounded-sm bg-amber-400"></i>Unstable / aborted</span><span class="flex items-center gap-1"><i class="h-2.5 w-2.5 rounded-sm bg-red-500"></i>Failed</span><span class="flex items-center gap-1"><i class="h-2.5 w-2.5 rounded-sm bg-slate-200 dark:bg-slate-600"></i>No run</span></div>
          </div>
          <div v-for="group in historyGroups(report)" :key="group.id" class="mt-5">
            <p class="mb-2 text-[11px] text-slate-400 dark:text-slate-500">{{ WINDOW_DAYS }}d · UTC · * partial edge day · scroll for more →</p>
            <div class="flex gap-2 overflow-x-auto pb-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500" role="group" tabindex="0" aria-keyshortcuts="ArrowLeft ArrowRight" :aria-label="`${group.title}. Scrollable daily history; use left and right arrow keys to explore dates.`" @keydown.arrow-right.prevent="scrollHistory($event, 1)" @keydown.arrow-left.prevent="scrollHistory($event, -1)">
              <button v-for="day in group.days" :key="day.date" type="button" class="flex min-h-[58px] w-[50px] min-w-[50px] shrink-0 flex-col items-center justify-center gap-1 rounded-lg border px-1 py-1.5 transition-transform hover:-translate-y-0.5 focus-visible:z-10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600" :class="historyTileClass(day)" :aria-label="historyAriaLabel(day)" :aria-pressed="selectedDay?.date === day.date" :title="historyAriaLabel(day)" @click="selectDay(day)"><span class="text-[10px] font-semibold opacity-85">{{ formatTrendDate(day.date) }}{{ day.partial ? '*' : '' }}</span><span class="text-lg font-black leading-none">{{ day.total || '·' }}</span></button>
            </div>
            <section v-if="selectedDay" class="mt-4 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-800" :aria-label="`Runs on ${formatTrendDate(selectedDay.date)}`">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 class="text-sm font-bold">Runs on {{ formatTrendDate(selectedDay.date) }}</h4>
                  <p class="mt-1 text-xs text-slate-500 dark:text-slate-400">{{ historySummary(selectedDay) }} · UTC</p>
                </div>
              </div>
              <div v-if="runsForHistoryDay(selectedDay).length" class="mt-2 divide-y divide-slate-100 dark:divide-slate-700">
                <BuildRunRow v-for="run in runsForHistoryDay(selectedDay)" :key="run.runKey" :run="run" @open="selectHistoryRun" />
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

  </div>
</template>

<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { ArrowUpRight, CircleAlert, CircleCheck, CircleX, Clock3, Info } from 'lucide-vue-next'
import AgentMarkdownContent from './AgentMarkdownContent.vue'
import BuildRunRow from './BuildRunRow.vue'
import BuildHealthStreamStatus from './BuildHealthStreamStatus.vue'
import ReportInfoBubble from './ReportInfoBubble.vue'

const API_BASE = '/api/modules/releases/build-health'
const RUNS_PAGE_SIZE = 20
const props = defineProps({ initialVersion: { type: String, default: null } })
const versions = ref([])
const showUnsupported = ref(false)
const selectedVersion = ref('')
const WINDOW_DAYS = 14
const report = ref(null)
const selectedRun = ref(null)
const latestKnownRun = ref(null)
const userSelectedRun = ref(false)
const refreshedLatestKeys = new Set()
const selectedDay = ref(null)
const runsPage = ref(1)
const allRuns = ref([])
const allRunsTotal = ref(0)
const runsLoading = ref(false)
const runsError = ref('')
let latestRunsQueryId = 0
const loading = ref(true)
const error = ref('')
const activeView = ref('overview')
const selectedBuildSection = ref(null)
const runsHeading = ref(null)
const views = [
  { id: 'overview', label: 'Overview' },
  { id: 'trend', label: 'Trend' }
]
const isUnsupported = item => item.version !== 'stream:odh-nightly' && item.version !== 'unversioned' && item.unsupported === true
const hasUnsupported = computed(() => versions.value.some(isUnsupported))
const visibleVersions = computed(() => versions.value.filter(item => showUnsupported.value || !isUnsupported(item)))
const odhVersion = computed(() => visibleVersions.value.find(item => item.version === 'stream:odh-nightly'))
const downstreamVersions = computed(() => visibleVersions.value.filter(item => item.version !== 'stream:odh-nightly' && item.version !== 'unversioned'))
const unknownVersion = computed(() => visibleVersions.value.find(item => item.version === 'unversioned'))

function compareVersions(a, b) {
  const parse = item => {
    const match = item.version.match(/^(\d+(?:\.\d+)*)(?:[-.]?([a-z][a-z0-9.-]*))?$/i)
    if (!match) return null
    const suffix = match[2]?.toLowerCase()
    return { numbers: match[1].split('.').map(Number), prerelease: !suffix || suffix === 'ga' ? null : suffix.match(/[a-z]+|\d+/g) }
  }
  const left = parse(a)
  const right = parse(b)
  if (!left || !right) return left ? -1 : right ? 1 : a.version.localeCompare(b.version)
  for (let i = 0; i < Math.max(left.numbers.length, right.numbers.length); i++) {
    const difference = (right.numbers[i] || 0) - (left.numbers[i] || 0)
    if (difference) return difference
  }
  if (!left.prerelease || !right.prerelease) return left.prerelease ? 1 : right.prerelease ? -1 : a.version.localeCompare(b.version)
  for (let i = 0; i < Math.max(left.prerelease.length, right.prerelease.length); i++) {
    const l = left.prerelease[i]
    const r = right.prerelease[i]
    if (l === undefined || r === undefined) return l === undefined ? 1 : -1
    if (l === r) continue
    const lNumeric = /^\d+$/.test(l)
    const rNumeric = /^\d+$/.test(r)
    if (lNumeric && rNumeric) return Number(r) - Number(l)
    if (lNumeric !== rNumeric) return lNumeric ? 1 : -1
    return r.localeCompare(l)
  }
  return a.version.localeCompare(b.version)
}

function fallbackVersion() {
  return [...downstreamVersions.value].sort(compareVersions)[0]?.version || odhVersion.value?.version || unknownVersion.value?.version || ''
}

function toggleUnsupported() {
  showUnsupported.value = !showUnsupported.value
  if (!visibleVersions.value.some(item => item.version === selectedVersion.value)) selectedVersion.value = fallbackVersion()
}
const selectedFindings = computed(() => {
  const analysis = selectedRun.value?.agentAnalysis
  if (!analysis) return []
  return (analysis.findings || []).filter(finding => (
    finding.suggestedTeam
    || finding.category
    || finding.jiraIssue
    || findingExplanation(analysis.summary, finding.explanation)
  ))
})
const dayRuns = computed(() => selectedDay.value
  ? (report.value?.recentRuns || []).filter(run => utcDateFor(run.run.completedAt) === selectedDay.value.date)
  : [])
const navigatorRuns = computed(() => selectedDay.value
  ? dayRuns.value.slice((runsPage.value - 1) * RUNS_PAGE_SIZE, runsPage.value * RUNS_PAGE_SIZE)
  : allRuns.value)
const listTotal = computed(() => selectedDay.value ? dayRuns.value.length : allRunsTotal.value)
const totalPages = computed(() => Math.max(1, Math.ceil(listTotal.value / RUNS_PAGE_SIZE)))
const pageLinks = computed(() => {
  const start = runsPage.value <= 4 ? 1 : runsPage.value >= totalPages.value - 3 ? Math.max(1, totalPages.value - 4) : runsPage.value - 1
  const end = runsPage.value <= 4 ? Math.min(totalPages.value, 5) : runsPage.value >= totalPages.value - 3 ? totalPages.value : runsPage.value + 1
  const numbers = [...new Set([1, ...Array.from({ length: end - start + 1 }, (_, index) => start + index), totalPages.value])]
    .sort((first, second) => first - second)
  const links = []
  for (const page of numbers) {
    const previous = links.at(-1)
    if (typeof previous === 'number' && page - previous === 2) links.push(previous + 1)
    else if (typeof previous === 'number' && page - previous > 2) links.push(`gap-${previous}`)
    links.push(page)
  }
  return links
})
const selectedRootCause = computed(() => rootCauseSummary(selectedRun.value?.agentAnalysis?.summary))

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

function latestCardClass(data, run, latest) {
  if ((data.status === 'stale' && run?.runKey === latest?.runKey && latest?.runKey === data.latestRun?.runKey) || ['UNSTABLE', 'ABORTED'].includes(run?.run.result)) return 'border-amber-200 border-t-amber-500 dark:border-amber-800 dark:border-t-amber-500'
  if (run?.run.result === 'FAILURE') return 'border-red-200 border-t-red-600 dark:border-red-800 dark:border-t-red-500'
  if (run?.run.result === 'SUCCESS') return 'border-slate-200 border-t-emerald-600 dark:border-slate-700 dark:border-t-emerald-500'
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
  if (area.failed) return 'border-red-300 bg-red-100/80 dark:border-red-800 dark:bg-red-950/50'
  return 'border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-900/40'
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

function mergeRun(current, run) {
  if (!current || !run.runKey || current.runKey !== run.runKey) return run
  const currentReceived = Date.parse(current.receivedAt)
  const incomingReceived = Date.parse(run.receivedAt)
  const base = Number.isFinite(currentReceived) && Number.isFinite(incomingReceived) && currentReceived > incomingReceived ? current : run
  const currentAnalysis = current.agentAnalysis
  const incomingAnalysis = run.agentAnalysis
  return { ...base, agentAnalysis: newestAnalysis(currentAnalysis, incomingAnalysis) }
}

function newestAnalysis(current, incoming) {
  if (!current) return incoming
  if (!incoming) return current
  const currentReceived = Date.parse(current.receivedAt)
  const incomingReceived = Date.parse(incoming.receivedAt)
  if (Number.isFinite(currentReceived) || Number.isFinite(incomingReceived)) {
    if (!Number.isFinite(incomingReceived)) return current
    if (!Number.isFinite(currentReceived)) return incoming
    return currentReceived > incomingReceived ? current : incoming
  }
  // Older records may lack an upload timestamp; use production time as a fallback.
  const currentProduced = Date.parse(current.producedAt)
  const incomingProduced = Date.parse(incoming.producedAt)
  return Number.isFinite(currentProduced) && (!Number.isFinite(incomingProduced) || currentProduced > incomingProduced)
    ? current : incoming
}

function refreshSelectedRun(run) {
  selectedRun.value = mergeRun(selectedRun.value, run)
}

function isNewerRun(candidate, current) {
  if (!candidate) return false
  if (!current) return true
  const candidateTime = Date.parse(candidate.run?.completedAt)
  const currentTime = Date.parse(current.run?.completedAt)
  if (!Number.isFinite(candidateTime)) return false
  if (!Number.isFinite(currentTime)) return true
  if (candidateTime !== currentTime) return candidateTime > currentTime
  return !!candidate.runKey && !!current.runKey && candidate.runKey < current.runKey
}

function noteLatestRun(version, run) {
  if (!run || version !== selectedVersion.value) return
  if (isNewerRun(run, latestKnownRun.value)) latestKnownRun.value = run
  else if (run.runKey && run.runKey === latestKnownRun.value?.runKey) latestKnownRun.value = mergeRun(latestKnownRun.value, run)
  if (latestKnownRun.value) updateStreamLatest(version, latestKnownRun.value)
  if (!userSelectedRun.value && latestKnownRun.value) refreshSelectedRun(latestKnownRun.value)
}

function reconcileReport() {
  const latest = latestKnownRun.value
  if (!report.value || report.value.version !== selectedVersion.value || !latest?.runKey || !isNewerRun(latest, report.value.latestRun)) return
  const key = `${latest.runKey}:${latest.run.completedAt}`
  if (refreshedLatestKeys.has(key)) return
  refreshedLatestKeys.add(key)
  loadReport({ background: true })
}

function selectRun(run) {
  userSelectedRun.value = true
  refreshSelectedRun(run)
  activeView.value = 'overview'
}

function selectStream(version) {
  activeView.value = 'overview'
  if (selectedVersion.value !== version) {
    selectedVersion.value = version
    return
  }
  userSelectedRun.value = false
  if (latestKnownRun.value) refreshSelectedRun(latestKnownRun.value)
  else selectedRun.value = null
  if (selectedDay.value || runsPage.value !== 1) showAllRuns()
}

async function selectHistoryRun(run) {
  selectRun(run)
  await nextTick()
  selectedBuildSection.value?.focus()
}

function selectDay(day) {
  userSelectedRun.value = true
  // Invalidate any in-flight all-runs request before showing the window snapshot.
  latestRunsQueryId++
  runsLoading.value = false
  runsError.value = ''
  runsPage.value = 1
  selectedDay.value = day
  const latest = runsForHistoryDay(day).reduce((current, run) => {
    if (!current) return run
    const difference = Date.parse(run.run.completedAt) - Date.parse(current.run.completedAt)
    return difference > 0 || (difference === 0 && run.runKey < current.runKey) ? run : current
  }, null)
  if (latest) refreshSelectedRun(latest)
  else selectedRun.value = null
}

function toggleDay(day) {
  if (selectedDay.value?.date === day.date) {
    showAllRuns()
    return
  }
  selectDay(day)
}

async function showAllRuns(moveFocus = false) {
  selectedDay.value = null
  runsPage.value = 1
  loadRuns()
  if (moveFocus) {
    await nextTick()
    runsHeading.value?.focus()
  }
}

function changeRunsPage(page) {
  if (runsLoading.value || page < 1 || page > totalPages.value || page === runsPage.value) return
  runsPage.value = page
  if (!selectedDay.value) loadRuns()
}

async function loadRuns() {
  if (!selectedVersion.value || selectedDay.value) return
  const queryId = ++latestRunsQueryId
  const requestVersion = selectedVersion.value
  const requestPage = runsPage.value
  const query = new URLSearchParams({ version: requestVersion, page: String(requestPage) })
  runsLoading.value = true
  runsError.value = ''
  try {
    const response = await fetch(`${API_BASE}/runs?${query}`)
    if (!response.ok) throw new Error(`Could not load runs (${response.status})`)
    const data = await response.json()
    if (queryId !== latestRunsQueryId) return
    allRuns.value = data.runs || []
    allRunsTotal.value = data.total || 0
    if (requestPage === 1 && allRuns.value.length) noteLatestRun(requestVersion, allRuns.value[0])
    const refreshedRun = allRuns.value.find(run => run.runKey === selectedRun.value?.runKey)
    if (refreshedRun) refreshSelectedRun(refreshedRun)
    reconcileReport()
    // A page may disappear if older retained runs are pruned during browsing.
    if (!allRuns.value.length && allRunsTotal.value && runsPage.value > 1) {
      runsPage.value = 1
      await loadRuns()
    }
  } catch (err) {
    if (queryId === latestRunsQueryId) runsError.value = err.message || 'Could not load runs'
  } finally {
    if (queryId === latestRunsQueryId) runsLoading.value = false
  }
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

function updateStreamLatest(version, run) {
  if (!run?.runKey || !run.run || !run.jenkins) return
  const timestamp = Date.parse(run.run.completedAt)
  if (!Number.isFinite(timestamp)) return
  const index = versions.value.findIndex(item => item.version === version)
  if (index < 0) return
  const current = versions.value[index].latestBuild
  const currentTimestamp = Date.parse(current?.completedAt)
  if (Number.isFinite(currentTimestamp) && (timestamp < currentTimestamp || (timestamp === currentTimestamp && current.runKey && run.runKey > current.runKey))) return
  versions.value[index] = { ...versions.value[index], latestBuild: {
    runKey: run.runKey,
    buildNumber: run.jenkins.buildNumber,
    completedAt: run.run.completedAt,
    result: run.run.result
  } }
}

async function loadReport({ background = false } = {}) {
  const queryId = ++latestQueryId
  if (!selectedVersion.value) {
    report.value = null
    loading.value = false
    return
  }
  const requestVersion = selectedVersion.value
  const requestDays = WINDOW_DAYS
  if (!background) {
    loading.value = true
    error.value = ''
  }
  try {
    const query = new URLSearchParams({ version: requestVersion, days: String(requestDays) })
    const response = await fetch(`${API_BASE}/report?${query}`)
    if (!response.ok) throw new Error(`Could not load build health (${response.status})`)
    const data = await response.json()
    if (queryId === latestQueryId) {
      report.value = data
      if (data.version === requestVersion) noteLatestRun(requestVersion, data.latestRun)
      const refreshedRun = [data.latestRun, ...(data.recentRuns || [])].find(run => run?.runKey === selectedRun.value?.runKey)
      if (refreshedRun) refreshSelectedRun(refreshedRun)
      reconcileReport()
    }
  } catch (err) {
    if (queryId === latestQueryId && !background) {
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
    const initial = versions.value.find(item => item.version === props.initialVersion)
    if (initial) {
      if (isUnsupported(initial)) showUnsupported.value = true
      selectedVersion.value = props.initialVersion
    } else if (odhVersion.value) {
      selectedVersion.value = odhVersion.value.version
    } else {
      selectedVersion.value = fallbackVersion()
    }
    if (!selectedVersion.value) await loadReport()
  } catch (err) {
    error.value = err.message || 'Could not load build health'
    loading.value = false
  }
})

watch(selectedVersion, () => {
  selectedDay.value = null
  selectedRun.value = null
  latestKnownRun.value = null
  userSelectedRun.value = false
  refreshedLatestKeys.clear()
  runsPage.value = 1
  report.value = null
  allRuns.value = []
  allRunsTotal.value = 0
  latestRunsQueryId++
  loadReport()
  loadRuns()
}, { flush: 'sync' })

</script>
