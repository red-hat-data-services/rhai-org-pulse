<template>
  <RecentFilterSelect :model-value="selection.checked" :retained-values="selection.unavailable" :options="options"
    :has-selection="modelValue.length > 0" :disabled="disabled"
    :selection-summary="summary" label="RHOAI versions" all-label="All versions"
    :normalize="normalizeVersions" :format-label="versionLabel" @update:model-value="$emit('update:modelValue', $event)" />
</template>

<script setup>
import { computed } from 'vue'
import RecentFilterSelect from './RecentFilterSelect.vue'
import { normalizeVersions, versionLabel } from '../../lib/versions.js'
import { describeVersionSelection } from '../utils/version-selection'

const props = defineProps({
  modelValue: { type: Array, default: () => [] },
  options: { type: Array, default: () => [] },
  disabled: { type: Boolean, default: false }
})
defineEmits(['update:modelValue'])

const selection = computed(() => describeVersionSelection(props.modelValue, props.options))
const summary = computed(() => selection.value.groups.map(group => group.summary).join(', ') || undefined)
</script>
