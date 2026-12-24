<template>
  <div data-testid="architecture-flow" class="space-y-4">
    <p v-if="diagram.description" class="text-sm text-gray-700 dark:text-gray-300 break-words">
      {{ diagram.description }}
    </p>

    <ul v-if="edges.length" class="space-y-3" aria-label="Architecture flow">
      <li
        v-for="edge in edges"
        :key="edge.key"
        class="flex flex-col items-start gap-1 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-2 sm:gap-y-1"
        :aria-label="edge.ariaLabel"
      >
        <span :class="nodeClasses">{{ edge.fromLabel }}</span>
        <span
          class="flex items-center gap-1.5 min-w-0 text-gray-500 dark:text-gray-400 pl-1 sm:pl-0"
          aria-hidden="true"
        >
          <component :is="ArrowDownIcon" :size="16" class="shrink-0 sm:hidden" />
          <component :is="ArrowRightIcon" :size="16" class="shrink-0 hidden sm:block" />
          <span
            v-if="edge.label"
            class="text-xs bg-gray-200 dark:bg-gray-600 text-gray-800 dark:text-gray-100 rounded-full px-2 py-0.5 break-words min-w-0"
          >{{ edge.label }}</span>
        </span>
        <span :class="nodeClasses">{{ edge.toLabel }}</span>
      </li>
    </ul>

    <div v-if="isolatedNodes.length">
      <h3 class="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-2">
        Standalone components
      </h3>
      <div class="flex flex-wrap gap-2">
        <span v-for="node in isolatedNodes" :key="node.id" :class="nodeClasses">{{ node.label }}</span>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { ArrowRight as ArrowRightIcon, ArrowDown as ArrowDownIcon } from 'lucide-vue-next'

const props = defineProps({
  diagram: { type: Object, required: true },
})

// Local Tailwind utilities: a scoped `:global(.dark)` rule compiled to a bare
// `.dark` selector and left the nodes white in dark mode.
const nodeClasses = 'inline-flex max-w-full min-w-0 px-3 py-1.5 rounded-lg border border-gray-300 dark:border-gray-500 bg-white dark:bg-gray-800 text-sm font-medium text-gray-900 dark:text-gray-100 break-words text-left'

const nodes = computed(() => (Array.isArray(props.diagram.nodes) ? props.diagram.nodes : []))
const nodeLabelById = computed(() => {
  const map = new Map()
  for (const node of nodes.value) {
    if (node?.id != null) map.set(String(node.id), String(node.label ?? node.id))
  }
  return map
})

function labelFor(id) {
  return nodeLabelById.value.get(String(id)) ?? String(id)
}

// Rendered as text nodes only: Vue escapes every label, and the list markup is
// the screen-reader equivalent including edge direction and labels.
const edges = computed(() => {
  const raw = Array.isArray(props.diagram.edges) ? props.diagram.edges : []
  return raw.map((edge, index) => {
    const fromLabel = labelFor(edge?.from)
    const toLabel = labelFor(edge?.to)
    const label = edge?.label ? String(edge.label) : ''
    return {
      key: `${edge?.from}\u0000${edge?.to}\u0000${index}`,
      fromLabel,
      toLabel,
      label,
      ariaLabel: label
        ? `${fromLabel} connects to ${toLabel} via ${label}`
        : `${fromLabel} connects to ${toLabel}`,
    }
  })
})

const isolatedNodes = computed(() => {
  const referenced = new Set()
  for (const edge of Array.isArray(props.diagram.edges) ? props.diagram.edges : []) {
    if (edge?.from != null) referenced.add(String(edge.from))
    if (edge?.to != null) referenced.add(String(edge.to))
  }
  return nodes.value.filter(node => node?.id != null && !referenced.has(String(node.id)))
})
</script>
