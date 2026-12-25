<template>
  <img v-if="staticLogo" class="shell-brand" src="/favicon.svg" width="30" height="30" alt="BLD" />
  <button v-else class="shell-brand" type="button" aria-label="返回首页工作台" title="返回首页工作台">
    <img src="/favicon.svg" width="30" height="30" alt="" />
  </button>
</template>

<script setup lang="ts">
defineProps<{ staticLogo?: boolean }>();
</script>
