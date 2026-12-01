<script setup>
import { computed } from 'vue'
import {
  ChevronRight,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  MinusCircle,
  Clock
} from 'lucide-vue-next'

const props = defineProps({
  streams: { type: Array, required: true },
  selectedStreamId: { type: String, default: null },
  selectedRunKey: { type: String, default: null },
  selectedStream: { type: Object, default: null }
})

const emit = defineEmits(['select-stream', 'select-run'])

const nightlyStreams = computed(() =>
  props.streams.filter(s => s.kind === 'nightly')
)

const releaseStreams = computed(() =>
  props.streams.filter(s => s.kind === 'release')
)

function latestResultFor(stream) {
  return stream.runs?.[0]?.run?.result || null
}

function resultIcon(result) {
  switch (result) {
    case 'SUCCESS': return CheckCircle2
    case 'FAILURE': return XCircle
    case 'UNSTABLE': return AlertTriangle
    case 'ABORTED': return MinusCircle
    default: return Clock
  }
}

function resultColor(result) {
  switch (result) {
    case 'SUCCESS': return 'text-green-500 dark:text-green-400'
    case 'FAILURE': return 'text-red-500 dark:text-red-400'
    case 'UNSTABLE': return 'text-amber-500 dark:text-amber-400'
    case 'ABORTED': return 'text-gray-400 dark:text-gray-500'
    default: return 'text-gray-400 dark:text-gray-500'
  }
}

function runResultLabel(result) {
  switch (result) {
    case 'SUCCESS': return 'Passed'
    case 'FAILURE': return 'Failed'
    case 'UNSTABLE': return 'Unstable'
    case 'ABORTED': return 'Aborted'
    default: return 'Unknown'
  }
}

function formatRunTime(completedAt) {
  if (!completedAt) return ''
  const d = new Date(completedAt)
  const now = new Date()
  const diffMs = now - d
  const diffHours = Math.floor(diffMs / (1000 * 60 * 60))
  if (diffHours < 24) {
    return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  }
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

function isLatestRun(stream, runKey) {
  return stream.runs?.[0]?.runKey === runKey
}
</script>

<template>
  <nav
    class="lg:w-72 xl:w-80 shrink-0 bg-white dark:bg-gray-800 rounded-lg shadow overflow-hidden"
    aria-label="E2E stream navigator"
  >
    <div class="p-3 border-b border-gray-200 dark:border-gray-700">
      <h3 class="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">
        Streams
      </h3>
    </div>

    <div class="divide-y divide-gray-100 dark:divide-gray-700/50">
      <!-- Nightly streams -->
      <div v-if="nightlyStreams.length" class="py-1">
        <button
          v-for="stream in nightlyStreams"
          :key="stream.id"
          type="button"
          class="w-full flex items-center gap-2 px-3 py-2.5 text-left text-sm transition-colors"
          :class="[
            selectedStreamId === stream.id
              ? 'bg-primary-50 dark:bg-primary-900/20 text-primary-700 dark:text-primary-300 font-medium'
              : 'text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700/50'
          ]"
          :aria-current="selectedStreamId === stream.id ? 'true' : undefined"
          @click="emit('select-stream', stream.id)"
        >
          <component
            :is="resultIcon(latestResultFor(stream))"
            class="h-4 w-4 shrink-0"
            :class="resultColor(latestResultFor(stream))"
            :aria-label="runResultLabel(latestResultFor(stream))"
          />
          <span class="truncate flex-1">{{ stream.label }}</span>
          <span class="text-xs text-gray-400 dark:text-gray-500">{{ stream.runs?.length || 0 }}</span>
          <ChevronRight
            v-if="selectedStreamId === stream.id"
            class="h-3.5 w-3.5 text-primary-400 dark:text-primary-500 shrink-0"
          />
        </button>
      </div>

      <!-- Release streams -->
      <div v-if="releaseStreams.length" class="py-1">
        <div class="px-3 pt-2 pb-1">
          <span class="text-xs font-semibold text-gray-400 dark:text-gray-500 uppercase tracking-wider">
            Releases
          </span>
        </div>
        <button
          v-for="stream in releaseStreams"
          :key="stream.id"
          type="button"
          class="w-full flex items-center gap-2 px-3 py-2.5 text-left text-sm transition-colors"
          :class="[
            selectedStreamId === stream.id
              ? 'bg-primary-50 dark:bg-primary-900/20 text-primary-700 dark:text-primary-300 font-medium'
              : 'text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700/50'
          ]"
          :aria-current="selectedStreamId === stream.id ? 'true' : undefined"
          @click="emit('select-stream', stream.id)"
        >
          <component
            :is="resultIcon(latestResultFor(stream))"
            class="h-4 w-4 shrink-0"
            :class="resultColor(latestResultFor(stream))"
            :aria-label="runResultLabel(latestResultFor(stream))"
          />
          <span class="truncate flex-1">{{ stream.label }}</span>
          <span class="text-xs text-gray-400 dark:text-gray-500">{{ stream.runs?.length || 0 }}</span>
          <ChevronRight
            v-if="selectedStreamId === stream.id"
            class="h-3.5 w-3.5 text-primary-400 dark:text-primary-500 shrink-0"
          />
        </button>
      </div>
    </div>

    <!-- Recent runs for selected stream -->
    <div
      v-if="selectedStream?.runs?.length"
      class="border-t border-gray-200 dark:border-gray-700"
    >
      <div class="p-3 pb-1">
        <h3 class="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">
          Recent Runs
        </h3>
      </div>
      <ul
        class="pb-2 max-h-64 overflow-y-auto"
        role="listbox"
        :aria-label="`Recent runs for ${selectedStream.label}`"
      >
        <li
          v-for="run in selectedStream.runs"
          :key="run.runKey"
          role="option"
          :aria-selected="selectedRunKey === run.runKey"
          tabindex="0"
          class="flex items-center gap-2 px-3 py-2 cursor-pointer text-sm transition-colors"
          :class="[
            selectedRunKey === run.runKey
              ? 'bg-primary-50 dark:bg-primary-900/20'
              : 'hover:bg-gray-50 dark:hover:bg-gray-700/50'
          ]"
          @click="emit('select-run', run.runKey)"
          @keydown.enter="emit('select-run', run.runKey)"
          @keydown.space.prevent="emit('select-run', run.runKey)"
        >
          <component
            :is="resultIcon(run.run.result)"
            class="h-3.5 w-3.5 shrink-0"
            :class="resultColor(run.run.result)"
            :aria-label="runResultLabel(run.run.result)"
          />
          <span class="flex-1 truncate text-gray-700 dark:text-gray-300">
            {{ run.run.displayName || `#${run.jenkins.buildNumber}` }}
          </span>
          <span
            v-if="isLatestRun(selectedStream, run.runKey)"
            class="text-[10px] font-medium uppercase tracking-wide text-primary-600 dark:text-primary-400"
          >
            Latest
          </span>
          <span class="text-xs text-gray-400 dark:text-gray-500 tabular-nums">
            {{ formatRunTime(run.run.completedAt) }}
          </span>
        </li>
      </ul>
    </div>
  </nav>
</template>
