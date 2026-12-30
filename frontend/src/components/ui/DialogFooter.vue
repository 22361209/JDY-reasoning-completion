<script setup lang="ts">
defineSlots<{
  auxiliary?(): unknown;
  cancel(): unknown;
  confirm?(): unknown;
}>();
</script>

<template>
  <footer class="dialog-actions">
    <div v-if="$slots.auxiliary" class="dialog-auxiliary"><slot name="auxiliary" /></div>
    <slot name="cancel" />
    <slot name="confirm" />
  </footer>
</template>

<style scoped>
.dialog-actions { display: flex; align-items: center; justify-content: flex-end; gap: 8px; }
.dialog-auxiliary { margin-inline-end: auto; }
</style>
