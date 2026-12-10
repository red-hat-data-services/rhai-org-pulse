<template>
  <span class="inline-flex align-middle" @pointerenter="show" @pointerleave="hide">
    <button
      ref="trigger"
      type="button"
      aria-label="Test summary"
      :aria-describedby="tooltipId"
      class="rounded p-1 text-gray-500 hover:text-blue-600 focus-visible:outline-2 focus-visible:outline-blue-600 dark:text-gray-400"
      @focus="show"
      @blur="hide"
      @click.stop="show"
      @keydown.esc.stop="hide"
    >
      <Info :size="14" aria-hidden="true" />
    </button>
    <span
      :id="tooltipId"
      ref="tooltip"
      popover="manual"
      role="tooltip"
      class="fixed inset-auto m-0 w-64 max-w-[calc(100vw_-_1rem)] rounded-md bg-gray-900 px-3 py-2 text-left text-xs font-normal text-white shadow-lg dark:bg-gray-700"
    >{{ summary }}</span>
  </span>
</template>

<script setup>
import { onBeforeUnmount, ref, useId } from 'vue'
import { Info } from 'lucide-vue-next'

defineProps({ summary: { type: String, required: true } })

const tooltipId = useId()
const trigger = ref(null)
const tooltip = ref(null)

function show() {
  const popup = tooltip.value
  if (!popup?.showPopover || popup.matches(':popover-open')) return
  popup.showPopover()
  position()
  window.addEventListener('scroll', position, true)
  window.addEventListener('resize', position)
  document.addEventListener('pointerdown', dismissOutside)
}

function position() {
  const popup = tooltip.value
  if (!popup || !trigger.value) return
  const bounds = trigger.value.getBoundingClientRect()
  popup.style.visibility = bounds.bottom <= 0 || bounds.top >= window.innerHeight ? 'hidden' : ''
  const left = Math.max(8, Math.min(bounds.left, window.innerWidth - popup.offsetWidth - 8))
  const top = bounds.bottom + popup.offsetHeight < window.innerHeight
    ? bounds.bottom
    : Math.max(0, bounds.top - popup.offsetHeight)
  popup.style.left = `${left}px`
  popup.style.top = `${top}px`
}

function dismissOutside(event) {
  if (!trigger.value?.contains(event.target) && !tooltip.value?.contains(event.target)) hide()
}

function hide() {
  tooltip.value?.hidePopover?.()
  window.removeEventListener('scroll', position, true)
  window.removeEventListener('resize', position)
  document.removeEventListener('pointerdown', dismissOutside)
}

onBeforeUnmount(hide)
</script>
