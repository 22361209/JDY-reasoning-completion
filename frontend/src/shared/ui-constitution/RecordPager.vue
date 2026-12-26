<script setup lang="ts">
import './constitution.css'
defineProps<{ current: number; total: number; busy?: boolean; showCount?: boolean }>()
defineEmits<{ change: [page: number] }>()
</script>

<template>
  <nav class="uc-pager" aria-label="连续翻页">
    <button type="button" aria-label="首张" :disabled="busy || current <= 1" @click="$emit('change', 1)">|&lt;</button>
    <button type="button" aria-label="上一张" :disabled="busy || current <= 1" @click="$emit('change', current - 1)">&lt;</button>
    <span v-if="showCount" aria-live="polite">{{ total ? current : 0 }}/{{ total }}</span>
    <button type="button" aria-label="下一张" :disabled="busy || current >= total" @click="$emit('change', current + 1)">&gt;</button>
    <button type="button" aria-label="末张" :disabled="busy || current >= total" @click="$emit('change', total)">&gt;|</button>
  </nav>
</template>
