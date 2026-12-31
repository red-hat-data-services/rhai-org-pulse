<template>
  <div ref="root" :class="filterLabelClass" class="relative" @keydown.esc.stop="closeAndFocus">
    <label :id="labelId">{{ label }}</label>
    <button ref="trigger" type="button" :disabled="disabled" :aria-expanded="open" :aria-labelledby="labelId" :aria-describedby="selectionId" :aria-controls="optionsId"
      :class="filterInputClass" class="flex w-full items-center justify-between gap-2 text-left disabled:cursor-not-allowed disabled:opacity-60"
      @click="open = !open" @keydown.down.prevent="openOptions">
      <span :id="selectionId" class="min-w-0 truncate" :title="summary">{{ summary }}</span>
      <ChevronDown :size="16" class="shrink-0" aria-hidden="true" />
    </button>
    <div v-if="open" :id="optionsId" role="group" :aria-labelledby="labelId"
      class="absolute left-0 right-0 top-full z-30 mt-1 max-h-72 overflow-y-auto rounded-lg border border-gray-200 bg-white p-2 text-sm font-normal text-gray-800 shadow-lg dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100">
      <label class="flex cursor-pointer items-center gap-2 rounded px-2 py-2 hover:bg-gray-100 dark:hover:bg-gray-700">
        <input type="checkbox" :checked="allChecked" @change="selectAll">{{ allLabel }}
      </label>
      <label v-for="choice in choices" :key="choice" class="flex cursor-pointer items-center gap-2 rounded px-2 py-2 hover:bg-gray-100 dark:hover:bg-gray-700">
        <input type="checkbox" :checked="selected.has(choice)" :disabled="!canToggle(choice)" @change="toggle(choice)"><span>{{ formatLabel(choice) }}</span>
      </label>
    </div>
  </div>
</template>
<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { ChevronDown } from 'lucide-vue-next'
import { filterInputClass, filterLabelClass } from '../utils/filter-styles'
const props = defineProps({
  modelValue: { type: Array, default: () => [] },
  retainedValues: { type: Array, default: () => [] },
  options: { type: Array, default: () => [] },
  label: { type: String, required: true },
  allLabel: { type: String, required: true },
  formatLabel: { type: Function, required: true },
  selectionSummary: { type: String, default: undefined },
  hasSelection: { type: Boolean, default: undefined },
  disabled: { type: Boolean, default: false },
  normalize: { type: Function, default: values => [...new Set(values)].sort() }
})
const emit = defineEmits(['update:modelValue'])
const instanceId = useId()
const labelId = `recent-filter-label-${instanceId}`, optionsId = `recent-filter-options-${instanceId}`
const selectionId = `recent-filter-selection-${instanceId}`
const root = ref(null), trigger = ref(null), open = ref(false)
const choices = computed(() => props.normalize([...props.options, ...props.modelValue]))
const selected = computed(() => new Set(props.normalize([...props.modelValue, ...props.retainedValues])))
const allChecked = computed(() => !(props.hasSelection ?? selected.value.size))
const summary = computed(() => props.selectionSummary ?? (allChecked.value ? props.allLabel : [...selected.value].map(props.formatLabel).join(', ')))
function selectAll(event) {
  if (allChecked.value) event.target.checked = true
  else emit('update:modelValue', [])
}
/** Scheduled selections can cover more versions than the API accepts as individual choices. */
function canToggle(choice) {
  return selected.value.has(choice) ? selected.value.size <= 51 : selected.value.size < 50
}
function toggle(choice) {
  if (!canToggle(choice)) return
  const next = new Set(selected.value)
  if (next.has(choice)) next.delete(choice)
  else next.add(choice)
  emit('update:modelValue', props.normalize([...next]))
}
/** Close the popup and return keyboard focus to its trigger. */
function closeAndFocus() { open.value = false; trigger.value?.focus() }
/** Open the popup and focus its first checkbox after rendering. */
async function openOptions() { open.value = true; await nextTick(); root.value?.querySelector('input')?.focus() }
/** Close this popup when focus or a pointer moves outside its own instance. */
function closeOnExternalInteraction(event) { if (!root.value?.contains(event.target)) open.value = false }
watch(() => props.disabled, disabled => { if (disabled) open.value = false })
onMounted(() => { document.addEventListener('pointerdown', closeOnExternalInteraction); document.addEventListener('focusin', closeOnExternalInteraction) })
onBeforeUnmount(() => { document.removeEventListener('pointerdown', closeOnExternalInteraction); document.removeEventListener('focusin', closeOnExternalInteraction) })
</script>
