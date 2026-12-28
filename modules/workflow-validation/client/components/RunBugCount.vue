<template>
  <button v-if="available && count > 0" type="button" :aria-label="label" aria-haspopup="dialog"
    class="cursor-pointer rounded text-blue-700 underline underline-offset-2 hover:text-blue-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500 dark:text-blue-400 dark:hover:text-blue-300"
    @click.stop="$emit('open', $event.currentTarget)" @keydown.enter.stop>{{ text }}</button>
  <span v-else>{{ text }}</span>
</template>

<script setup>
import { computed } from 'vue'

const props = defineProps({
  count: { type: Number, default: null },
  available: Boolean,
  label: { type: String, default: undefined }
})
defineEmits(['open'])

const formatter = new Intl.NumberFormat('en-US')
const text = computed(() => props.count == null ? '—' : formatter.format(props.count))
</script>
