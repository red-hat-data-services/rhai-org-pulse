<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue'
import {
  Activity, ArrowDown, ArrowUp, ArrowUpRight, CalendarDays, ChevronDown,
  ChevronRight, Cpu, Download, ExternalLink, Layers, RefreshCw, Search, X,
} from 'lucide-vue-next'
import snapshot from './history.json'
import { feeds, fetchComponent } from './feeds.js'
import { age, dateLabel, monthlyActivity, summarize } from './metrics.js'
import Mark from './Mark.vue'

defineProps({ standalone: Boolean })
const components = ref(snapshot.components)
const now = ref(Date.now())
const query = ref('')
const category = ref('')
const accelerator = ref('')
const channel = ref('All')
const recent = ref(false)
const sort = ref('date')
const ascending = ref(false)
const busy = ref(false)
const report = ref('')
const failed = ref([])
const dialog = ref(null)
const detail = ref(null)
let timer
onMounted(() => { timer = setInterval(() => { now.value = Date.now() }, 60000) })
onUnmounted(() => clearInterval(timer))

const categories = computed(() => [...new Set(components.value.map(c => c.category))].sort())
const accelerators = computed(() => [...new Set(components.value.flatMap(c => c.accelerators))].sort())
const oldest = computed(() => Math.min(...components.value.map(c => Date.parse(c.updatedAt || snapshot.updatedAt))))
const matches = computed(() => {
  const words = query.value.trim().toLowerCase().split(/\s+/)
  return components.value
    .filter(c => (!category.value || c.category === category.value) &&
      (!accelerator.value || c.accelerators.includes(accelerator.value)))
    .map(c => summarize(c, channel.value, now.value))
    .filter(r => r && words.every(w =>
      [r.name, ...r.selected.map(item => item.version)].join(' ').toLowerCase().includes(w)))
})
const rows = computed(() => {
  const value = row => sort.value === 'date' ? Date.parse(row.latest.date) : row[sort.value]
  return matches.value.filter(r => !recent.value || r.days < 7).sort((a, b) => {
    const x = value(a)
    const y = value(b)
    if (x == null || y == null) return Number(x == null) - Number(y == null)
    return (ascending.value ? 1 : -1) * (typeof x === 'string' ? x.localeCompare(y) : x - y)
  })
})
const months = computed(() => monthlyActivity(matches.value, now.value))
const peak = computed(() => Math.max(1, ...months.value.map(m => m.stable + m.preview)))
const countSince = days => matches.value.reduce((n, r) =>
  n + r.selected.filter(item => age(item.date, now.value) < days).length, 0)
const elapsed = days => days === 0 ? 'Today' : days === 1 ? 'Yesterday' : days + ' days ago'
const interval = days => days == null ? '—' : days + (days === 1 ? ' day' : ' days')
const kindClass = kind => kind === 'Stable' ? 'stable' : 'preview'
const columns = [['name','Component'], ['','Most recent'], ['date','Published'], ['','Previous'], ['cadence','Median interval'], ['estimate','Next estimated release'], ['','Source']]

function estimateStatus(row) {
  if (row.estimate == null) return 'Insufficient history'
  const remaining = age(now.value, row.estimate)
  if (remaining < 0) return 'Estimate passed'
  return remaining === 0 ? 'Today' : 'In ' + interval(remaining)
}

function order(key) {
  ascending.value = key === sort.value ? !ascending.value : key !== 'date'
  sort.value = key
}
function reset() {
  query.value = category.value = accelerator.value = ''
  channel.value = 'All'
  recent.value = false
}
function show(row) {
  detail.value = row
  dialog.value.showModal()
}
async function refresh() {
  busy.value = true
  report.value = ''
  const results = await Promise.allSettled(feeds.map(feed => feed.browser === false
    ? components.value.find(c => c.name === feed.name) : fetchComponent(feed)))
  const latest = []
  const errors = []
  results.forEach((result, i) => {
    const old = components.value.find(c => c.name === feeds[i].name)
    if (result.status === 'fulfilled' && result.value?.releases.length) latest.push(result.value)
    else {
      if (old) latest.push(old)
      errors.push(feeds[i].name)
    }
  })
  components.value = latest
  failed.value = errors
  now.value = Date.now()
  report.value = errors.length
    ? 'Could not update ' + errors.join(', ') + '. Showing saved data where available.'
    : 'Updated ' + latest.filter(c => c.browser !== false).length + ' sources for this session. Python uses the saved snapshot.'
  busy.value = false
}
function download() {
  const lines = [['Component','Category','Accelerators','Channel','Version','Published UTC','Age (days)','Previous','Median days','Estimate channel','Estimated release UTC','Estimate status','Source','Checked UTC']]
  for (const r of rows.value) lines.push([r.name, r.category, r.accelerators.join(', '), r.latest.kind,
    r.latest.version, r.latest.date, r.days, r.previous?.version, r.cadence, r.channel,
    r.estimate == null ? '' : new Date(r.estimate).toISOString().slice(0, 10),
    estimateStatus(r), r.latest.url, r.updatedAt || snapshot.updatedAt])
  const csv = lines.map(line => line.map(v => '"' + String(v ?? '').replaceAll('"', '""') + '"').join(',')).join('\r\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
  a.download = 'upstream-releases.csv'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
</script>

<template>
  <div class="tracker">
    <header v-if="standalone">
      <div class="wrap bar">
        <span class="logo"><Activity :size="23"/></span><strong>Org Pulse</strong>
        <ChevronRight class="crumb" :size="16"/> Upstream
        <span class="right small">All dates in UTC</span>
      </div>
    </header>
    <main class="wrap">
      <div class="bar heading">
        <div>
          <h1>Upstream releases</h1>
          <p>Explore version history and release frequency across the AI ecosystem.</p>
        </div>
        <div class="bar actions right">
          <button class="control" :disabled="!rows.length" @click="download"><Download :size="16"/>Export CSV</button>
          <button class="control primary" :disabled="busy" @click="refresh">
            <RefreshCw :size="16" :class="{spin:busy}"/>{{ busy ? 'Refreshing…' : 'Refresh sources' }}
          </button>
        </div>
      </div>
      <div role="status" :class="{warning:failed.length}" class="status">{{ report }}</div>
      <section class="banner" aria-label="Activity for matching components">
        <div class="stats">
          <div><span>Components</span><b>{{ matches.length }}</b><small>tracked</small></div>
          <div><span>Last 30 days</span><b>{{ countSince(30) }}</b><small>{{ countSince(30) === 1 ? 'release' : 'releases' }}</small></div>
          <div><span>Last 7 days</span><b>{{ countSince(7) }}</b><small>{{ countSince(7) === 1 ? 'release' : 'releases' }}</small></div>
        </div>
        <div class="chart">
          <div class="bar">
            <b>Monthly releases</b>
            <span class="right"><i/>Stable</span><span><i class="alt"/>Pre-release</span>
          </div>
          <div class="plot">
            <div v-for="m in months" :key="m.key" :title="m.key+' · '+m.stable+' stable, '+m.preview+' pre-release'">
              <b>{{ m.stable + m.preview }}</b>
              <div class="alt" :style="{height: 47*m.preview/peak+'px'}"/>
              <div class="mint" :style="{height: 47*m.stable/peak+'px'}"/>
              <small>{{ m.label }}</small>
            </div>
          </div>
        </div>
      </section>
      <div class="bar sub">
        <div class="tabs">
          <button v-for="c in ['All','Stable','Pre-release']" :key="c" :aria-pressed="channel===c" @click="channel=c">{{ c }}</button>
        </div>
        <small class="right">Oldest check · {{ dateLabel(oldest) }} · Python uses saved data</small>
      </div>
      <section class="panel">
        <div class="toolbar bar">
          <div class="search control">
            <Search :size="17"/>
            <input v-model="query" aria-label="Search component or version" placeholder="Search component or version…" />
            <button v-if="query" aria-label="Clear search" @click="query = ''"><X :size="15"/></button>
          </div>
          <label class="control"><Layers :size="15"/>{{ category || 'All categories' }}<ChevronDown :size="14"/>
            <select v-model="category" aria-label="Category"><option value="">All categories</option><option v-for="c in categories" :key="c">{{ c }}</option></select>
          </label>
          <label class="control"><Cpu :size="16"/>{{ accelerator || 'All accelerators' }}<ChevronDown :size="14"/>
            <select v-model="accelerator" aria-label="Accelerator"><option value="">All accelerators</option><option v-for="a in accelerators" :key="a">{{ a }}</option></select>
          </label>
          <button class="control right" :aria-pressed="recent" @click="recent=!recent"><CalendarDays :size="15"/>New in 7 days</button>
        </div>
        <div class="scroll">
          <table>
            <thead><tr>
              <th v-for="[key,label] in columns" :key="label" :aria-sort="key===sort ? (ascending ? 'ascending' : 'descending') : undefined">
                <button v-if="key" @click="order(key)">{{ label }}<component :is="ascending ? ArrowUp : ArrowDown" v-if="key===sort" :size="14"/></button>
                <template v-else>{{ label }}</template>
              </th>
            </tr></thead>
            <tbody>
              <tr v-for="r in rows" :key="r.name" @click="show(r)">
                <td>
                  <button class="name"><Mark :name="r.name"/><span>{{ r.name }}<small>{{ r.category }}</small></span></button>
                </td>
                <td data-label="Most recent">
                  <div class="bar"><b class="version">{{ r.latest.version }}</b><span class="pill" :class="kindClass(r.latest.kind)">{{ r.latest.kind }}</span></div>
                </td>
                <td data-label="Published">{{ dateLabel(r.latest.date) }} <small :class="{fresh:r.days < 7}">{{ r.days < 7 ? 'New · ' : '' }}{{ elapsed(r.days) }}</small></td>
                <td data-label="Previous" class="version">{{ r.previous?.version || '—' }}</td>
                <td data-label="Median interval">{{ interval(r.cadence) }}</td>
                <td data-label="Next estimated release" class="estimate">
                  <b v-if="r.estimate != null" :class="{passed: age(r.estimate, now) > 0}">
                    {{ dateLabel(r.estimate) }}
                  </b>
                  <small>{{ estimateStatus(r) }}</small>
                </td>
                <td><a :href="r.latest.url" target="_blank" rel="noopener" @click.stop>{{ r.feedType === 'pypi' ? 'PyPI' : 'Release notes' }} <ArrowUpRight :size="15"/></a></td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-if="!rows.length" class="empty">No matching releases. <button @click="reset">Clear filters</button></div>
        <footer>{{ rows.length }} components · Select a component for its full recorded history. Estimates add the median interval between release days to the latest publication in the selected channel. These dates are unofficial. Monthly counts cover recorded history only.</footer>
      </section>
    </main>
    <dialog ref="dialog" aria-label="Release history" @click.self="dialog.close()">
      <article v-if="detail">
        <button class="close" aria-label="Close history" @click="dialog.close()"><X :size="20"/></button>
        <div class="eyebrow">{{ detail.category }}</div>
        <h2 class="bar"><Mark :name="detail.name"/>{{ detail.name }}</h2>
        <p>{{ detail.accelerators.join(' · ') || 'General purpose' }}</p>
        <a :href="detail.source" target="_blank" rel="noopener">Upstream source <ExternalLink :size="14"/></a>
        <section class="forecast">
          <div class="bar"><CalendarDays :size="16"/>Next estimated release</div>
          <b>{{ detail.estimate == null ? 'Insufficient history' : dateLabel(detail.estimate) }}</b>
          <span v-if="detail.estimate != null"> · {{ estimateStatus(detail) }}</span>
          <p>{{ detail.channel === 'All' ? 'All channels combined' : detail.channel + ' releases only' }}.</p>
          <p v-if="detail.estimate != null">
            {{ dateLabel(detail.latest.date) }} + {{ interval(Math.round(detail.cadence)) }}.
            Based on the median of the last {{ detail.gapCount }} intervals between release days, rounded to the nearest day.
            This is an unofficial estimate.
          </p>
          <p v-else>At least four distinct release days are needed to estimate the next publication.</p>
        </section>
        <p class="note">{{ detail.feedType === 'pypi' ? 'Dates reflect the first non-yanked PyPI upload of the CUDA Toolkit metapackage.' : detail.feedType === 'python' ? 'Python.org publication dates from the saved snapshot.' : 'Dates reflect GitHub release publication.' }} Maintenance updates can appear after a higher version.</p>
        <small>Checked {{ new Date(detail.updatedAt || snapshot.updatedAt).toUTCString() }}</small>
        <h3>Release history <small>All channels · {{ detail.history.length }} recorded</small></h3>
        <div v-for="r in detail.history" :key="r.url+r.version" class="event">
          <div><b class="version">{{ r.version }}</b> <span class="pill" :class="kindClass(r.kind)">{{ r.kind }}</span>
            <small>{{ dateLabel(r.date) }} · {{ elapsed(age(r.date, now)) }}</small>
          </div>
          <a class="right" :href="r.url" target="_blank" rel="noopener">{{ detail.feedType === 'pypi' ? 'PyPI' : 'Notes' }} <ArrowUpRight :size="15"/></a>
        </div>
      </article>
    </dialog>
  </div>
</template>

<style scoped src="./tracker.css"></style>
