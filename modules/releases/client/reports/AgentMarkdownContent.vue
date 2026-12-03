<template>
  <div
    class="text-sm leading-6 text-slate-700 dark:text-slate-200
      [&_h1]:mt-4 [&_h1]:mb-2 [&_h1]:text-base [&_h1]:font-bold [&_h1:first-child]:mt-0
      [&_h2]:mt-4 [&_h2]:mb-2 [&_h2]:text-sm [&_h2]:font-bold [&_h2:first-child]:mt-0
      [&_h3]:mt-3 [&_h3]:mb-1.5 [&_h3]:text-xs [&_h3]:font-bold [&_h3:first-child]:mt-0
      [&_p]:my-2 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0
      [&_ul]:my-2 [&_ul]:ml-4 [&_ul]:list-disc [&_ol]:my-2 [&_ol]:ml-4 [&_ol]:list-decimal
      [&_li]:my-1 [&_strong]:font-semibold [&_strong]:text-slate-900 dark:[&_strong]:text-white
      [&_a]:font-semibold [&_a]:text-blue-700 [&_a]:underline dark:[&_a]:text-blue-300
      [&_code]:rounded [&_code]:bg-slate-100 [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-xs dark:[&_code]:bg-slate-900 dark:[&_code]:text-slate-200
      [&_pre]:my-3 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-slate-100 [&_pre]:p-3 dark:[&_pre]:bg-slate-900
      [&_pre_code]:bg-transparent [&_pre_code]:p-0
      [&_table]:my-3 [&_table]:w-full [&_table]:border-collapse
      [&_th]:border [&_th]:border-slate-200 [&_th]:px-2 [&_th]:py-1 [&_th]:text-left [&_th]:text-xs [&_th]:font-bold dark:[&_th]:border-slate-700
      [&_td]:border [&_td]:border-slate-200 [&_td]:px-2 [&_td]:py-1 [&_td]:text-xs dark:[&_td]:border-slate-700"
    v-html="rendered"
  />
</template>

<script setup>
import { computed } from 'vue'
import DOMPurify from 'dompurify'
import { Marked } from 'marked'

const props = defineProps({
  content: { type: String, default: '' }
})

const markdown = new Marked({ breaks: true, gfm: true })
const rendered = computed(() => DOMPurify.sanitize(markdown.parse(props.content || '')))
</script>
