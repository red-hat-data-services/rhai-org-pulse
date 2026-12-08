<template>
  <Teleport to="body">
    <dialog ref="dialog" :aria-labelledby="titleId" @cancel.prevent="emit('close')"
      class="m-auto max-h-[calc(100dvh_-_2rem)] w-[calc(100%_-_2rem)] max-w-lg overflow-y-auto rounded-xl border border-gray-200 bg-white p-5 text-gray-900 backdrop:bg-black/40 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100">
      <div class="flex items-start justify-between gap-4">
        <h2 :id="titleId" class="text-lg font-semibold">FBC fragment</h2>
        <button type="button" autofocus :class="buttonClass" @click="emit('close')">Close</button>
      </div>
      <p class="mt-2 text-sm font-medium">{{ statusLabel }}</p>
      <p v-if="reasonText" class="mt-1 text-sm text-gray-600 dark:text-gray-300">{{ reasonText }}</p>
      <dl v-if="fragment.reference" class="mt-4 space-y-3 text-sm">
        <div>
          <dt class="font-medium">Image reference</dt>
          <dd class="mt-1 select-text rounded bg-gray-50 p-2 font-mono text-xs [overflow-wrap:anywhere] dark:bg-gray-900">{{ fragment.reference }}</dd>
        </div>
        <div v-if="fragment.digest">
          <dt class="font-medium">Digest</dt>
          <dd class="mt-1 font-mono text-xs [overflow-wrap:anywhere]">{{ fragment.digest }}</dd>
        </div>
        <div v-else class="text-gray-600 dark:text-gray-300">
          <dt class="sr-only">Digest</dt>
          <dd>No digest was recorded.</dd>
        </div>
      </dl>
      <div v-if="fragment.reference" class="mt-4 flex flex-wrap items-center gap-3">
        <button type="button" :class="buttonClass" @click="copyReference">Copy reference</button>
        <span role="status" class="text-sm text-gray-600 dark:text-gray-300">{{ copyStatus }}</span>
      </div>
    </dialog>
  </Teleport>
</template>

<script setup>
import { computed, onMounted, ref, useId } from 'vue'

const props = defineProps({ fragment: { type: Object, required: true } })
const emit = defineEmits(['close'])
const dialog = ref(null), copyStatus = ref('')
const titleId = useId()
const buttonClass = 'cursor-pointer rounded-lg border border-gray-300 px-3 py-1.5 text-sm hover:bg-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500 dark:border-gray-600 dark:hover:bg-gray-700'
const reasons = {
  catalog_source_not_found: 'Catalog source not found.',
  subscription_not_found: 'RHOAI operator subscription not found.',
  permission_denied: 'Director could not read the catalog metadata.',
  timeout: 'The catalog lookup timed out.',
  invalid_fbc_observation: 'The saved FBC observation is invalid.',
}
const statusLabel = computed(() => ({
  verified: 'Verified installation FBC',
  observed: 'Observed catalog',
  unavailable: 'FBC unavailable',
})[props.fragment.status])
const reasonText = computed(() => {
  if (props.fragment.status === 'observed') return 'Director saw this catalog when the run started.'
  if (props.fragment.status !== 'unavailable') return ''
  return Object.hasOwn(reasons, props.fragment.reason) ? reasons[props.fragment.reason] : 'Director could not record a usable FBC reference.'
})
onMounted(() => dialog.value.showModal())

async function copyReference() {
  try {
    await navigator.clipboard.writeText(props.fragment.reference)
    copyStatus.value = 'Copied'
  } catch {
    copyStatus.value = 'Could not copy. Select and copy the reference above.'
  }
}
</script>
