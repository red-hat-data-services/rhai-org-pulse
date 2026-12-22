<template>
  <button v-if="fragment" ref="trigger" type="button" aria-haspopup="dialog"
    class="cursor-pointer rounded font-medium text-primary-700 underline hover:text-primary-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500 dark:text-primary-300"
    :class="{ 'font-mono': fragment.digest }" @click="show = true">{{ fbcFragmentLabel(fragment) }}</button>
  <span v-else>FBC not recorded</span>
  <RunFbcDialog v-if="show && fragment" :fragment="fragment" @close="close" />
</template>

<script setup>
import { nextTick, ref } from 'vue'
import RunFbcDialog from './RunFbcDialog.vue'
import { fbcFragmentLabel } from '../utils/fbc-reference'

defineProps({ fragment: { type: Object, default: null } })
const trigger = ref(null)
const show = ref(false)

async function close() {
  show.value = false
  await nextTick()
  trigger.value?.focus()
}
</script>
