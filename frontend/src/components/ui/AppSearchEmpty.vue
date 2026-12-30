<script setup lang="ts">
import AppButton from "./AppButton.vue"
defineProps<{ terms: readonly string[] }>()
defineEmits<{ clear: [] }>()
</script>

<template>
  <span v-if="terms.length >= 2" class="search-empty" role="status">
    当前叠加了 {{ terms.length }} 个搜索条件，可点方框 × 放宽或清空重搜
    <AppButton size="xs" variant="link" @click="$emit('clear')">清空搜索条件</AppButton>
  </span>
  <slot v-else />
</template>

<style scoped>
.search-empty { display:block; text-align:center; padding:var(--erp-space-2); white-space:normal; pointer-events:auto; }
</style>
