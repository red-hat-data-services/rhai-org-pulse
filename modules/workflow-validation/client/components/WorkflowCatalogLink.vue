<script setup>
import { Info } from 'lucide-vue-next'
import { catalogHref } from '../composables/useWorkflowCatalog'
</script>

<template>
  <a :href="catalogHref()" class="inline-flex shrink-0 items-center gap-1 text-sm text-blue-700 hover:underline dark:text-blue-400" title="See the Workflow Catalog">
    <Info :size="16" aria-hidden="true" />
    Workflow Catalog
  </a>
</template>
