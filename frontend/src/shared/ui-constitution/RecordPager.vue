<script setup lang="ts">
import './constitution.css'
defineProps<{ current: number; total: number; busy?: boolean; showCount?: boolean }>()
defineEmits<{ change: [page: number] }>()
</script>

<template>
  <PaginationBar mode="record" class="uc-pager" :current="current" :pages="total" :busy="busy" @change="$emit('change', $event)">
    <span v-if="showCount" aria-live="polite">{{ total ? current : 0 }}/{{ total }}</span>
  </PaginationBar>
</template>
