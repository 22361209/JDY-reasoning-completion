<script setup lang="ts">
const collapsed = defineModel<boolean>({ required: true });
</script>

<template>
  <button class="field-collapse" type="button" :aria-expanded="!collapsed" @click="collapsed = !collapsed">
    {{ collapsed ? '展开' : '收起' }} <span aria-hidden="true">{{ collapsed ? '⌄' : '⌃' }}</span>
  </button>
</template>
