<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue'

const props = defineProps({
  text: { type: String, required: true },
  label: { type: String, default: 'More information' },
  variant: { type: String, default: 'default' }
})

const open = ref(false)
const trigger = ref(null)
const panel = ref(null)
const panelStyle = ref({})
const width = 288
const gap = 8

function toggle() {
  if (open.value) {
    open.value = false
    return
  }

  const rect = trigger.value?.getBoundingClientRect()
  if (rect) {
    const left = Math.max(gap, Math.min(rect.left + rect.width / 2 - width / 2, window.innerWidth - width - gap))
    const above = rect.top > 130
    panelStyle.value = {
      position: 'fixed',
      left: `${left}px`,
      top: `${above ? rect.top - gap : rect.bottom + gap}px`,
      transform: above ? 'translateY(-100%)' : 'none',
      width: `${Math.min(width, window.innerWidth - gap * 2)}px`,
      zIndex: 9999
    }
  }
  open.value = true
}

function closeOnOutsideClick(event) {
  if (!trigger.value?.contains(event.target) && !panel.value?.contains(event.target)) open.value = false
}

function closeOnEscape(event) {
  if (event.key === 'Escape' && open.value) {
    open.value = false
    trigger.value?.focus()
  }
}

onMounted(() => {
  document.addEventListener('click', closeOnOutsideClick)
  document.addEventListener('keydown', closeOnEscape)
})

onBeforeUnmount(() => {
  document.removeEventListener('click', closeOnOutsideClick)
  document.removeEventListener('keydown', closeOnEscape)
})
</script>

<template>
  <button
    ref="trigger"
    type="button"
    class="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full transition focus-visible:outline focus-visible:outline-2"
    :class="variant === 'inverse' ? 'text-current hover:bg-white/20 focus-visible:outline-current' : 'text-gray-500 hover:bg-gray-200 hover:text-gray-800 focus-visible:outline-primary-500 dark:text-gray-300 dark:hover:bg-gray-700 dark:hover:text-white'"
    :aria-label="label"
    :aria-expanded="open"
    @click.stop="toggle"
  >
    <svg class="h-4 w-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
      <path fill-rule="evenodd" d="M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0ZM9 7a1 1 0 1 1 2 0 1 1 0 0 1-2 0Zm1 3a1 1 0 0 0-1 1v2a1 1 0 1 0 2 0v-2a1 1 0 0 0-1-1Z" clip-rule="evenodd" />
    </svg>
  </button>
  <Teleport to="body">
    <Transition name="report-info-fade">
      <div
        v-if="open"
        ref="panel"
        :style="panelStyle"
        class="rounded-lg border border-gray-200 bg-white px-3 py-2.5 text-xs leading-relaxed text-gray-700 shadow-xl dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200"
        role="note"
      >{{ props.text }}</div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.report-info-fade-enter-active,
.report-info-fade-leave-active { transition: opacity 0.12s ease; }
.report-info-fade-enter-from,
.report-info-fade-leave-to { opacity: 0; }
</style>
