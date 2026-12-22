<template>
  <Teleport to="body">
    <dialog ref="dialog" :aria-labelledby="titleId" @close="$emit('close')"
      class="m-auto w-[calc(100%_-_2rem)] max-w-lg rounded-xl border border-gray-200 bg-white p-5 text-gray-900 backdrop:bg-black/40 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100">
      <div class="flex items-center justify-between gap-4">
        <h2 :id="titleId" class="text-lg font-semibold">Jira query</h2>
        <button type="button" autofocus class="rounded border border-gray-300 px-3 py-1.5 text-sm dark:border-gray-600"
          @click="dialog.close()">Close</button>
      </div>
      <label class="mt-3 block text-sm">Copy this query into Jira’s advanced search.
        <textarea readonly :value="search.jql" rows="6"
          class="mt-2 block w-full rounded border border-gray-300 bg-transparent p-2 font-mono text-xs dark:border-gray-600"
          @focus="$event.target.select()" />
      </label>
      <a v-if="href" :href="href" target="_blank" rel="noopener noreferrer"
        class="mt-3 inline-block rounded text-sm font-medium text-blue-700 underline dark:text-blue-400">Open Jira advanced search</a>
    </dialog>
  </Teleport>
</template>

<script setup>
import { computed, onMounted, ref, useId } from 'vue'
import { safeExternalUrl } from '../utils/external-url'

const props = defineProps({ search: { type: Object, required: true } })
defineEmits(['close'])
const dialog = ref(null)
const titleId = useId()
const href = computed(() => safeExternalUrl(props.search.url))
onMounted(() => dialog.value.showModal())
</script>
