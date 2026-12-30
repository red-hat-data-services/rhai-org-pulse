<script setup>
import { Box, Layers, Gauge, Workflow, Cpu, Shrink, Triangle } from 'lucide-vue-next'
defineProps({ name: String })
</script>
<template>
  <svg v-if="name === 'vLLM'" viewBox="0 0 32 32" aria-hidden="true">
    <path fill="#ffb72d" d="M2 8h8l7 13-4 7Z" /><path fill="#24b9df" d="M13 18 21 4h9L15 29l-3-6Z" />
  </svg>
  <svg v-else-if="name === 'PyTorch'" viewBox="0 0 32 32" aria-hidden="true">
    <path fill="none" stroke="#ee4b2b" stroke-width="3.5" d="M16 3 8 11a11 11 0 1 0 16 0"/><circle cx="21" cy="8" r="2" fill="#ee4b2b"/>
  </svg>
  <svg v-else-if="name.includes('CUDA') || name === 'TensorRT-LLM'" viewBox="0 0 32 32" aria-hidden="true">
    <path fill="#76b900" d="M13 5h18v22H13z"/><path fill="none" stroke="#76b900" stroke-width="2.5" d="M13 9Q6 9 1 16q5 8 12 8m0-11q-4 0-6 3 2 4 6 4"/>
    <path fill="none" stroke="white" stroke-width="2" d="M13 9q8 0 14 7-7 8-14 8m0-11q5 0 8 4-5 4-8 3"/>
  </svg>
  <svg v-else-if="name === 'ROCm'" viewBox="0 0 32 32" aria-hidden="true">
    <path fill="#e04434" d="M3 3h26v26l-7-7V10H10Zm0 9 7 7v3h3l7 7H3Z"/>
  </svg>
  <svg v-else-if="name === 'Python'" viewBox="0 0 32 32" aria-hidden="true">
    <path fill="#3673a5" d="M9 9V5Q9 1 16 1t7 4v6q0 4-4 4h-7q-5 0-5 7-6 0-6-6t4-6h11V9Z"/><path transform="rotate(180 16 16)" fill="#ffc632" d="M9 9V5Q9 1 16 1t7 4v6q0 4-4 4h-7q-5 0-5 7-6 0-6-6t4-6h11V9Z"/><g fill="white"><circle cx="13" cy="5" r="1.3"/><circle cx="19" cy="27" r="1.3"/></g>
  </svg>
  <component :is="({ 'vllm-gaudi': Layers, 'llm-compressor': Shrink, 'TPU Inference': Cpu, Triton: Triangle, GuideLLM: Gauge, 'llm-d': Workflow })[name] || Box" v-else :color="({'llm-compressor':'#8453cd', GuideLLM:'#029878', 'vllm-gaudi':'#1387b8'})[name] || '#3677c1'"/>
</template>
