<script setup lang="ts">
import AppDialog from "./AppDialog.vue"
withDefaults(defineProps<{
  title: string
  size?: "sm" | "md" | "lg"
  active?: boolean
  busy?: boolean
  dirty?: boolean
  closeOnBackdrop?: boolean
}>(), { active: true, dirty: undefined, closeOnBackdrop: true })
</script>
<template>
  <AppDialog v-bind="$props" drawer :close-on-backdrop="closeOnBackdrop">
    <template #default="scope"><slot v-bind="scope" /></template>
    <template v-if="$slots.actions" #actions="scope"><slot name="actions" v-bind="scope" /></template>
  </AppDialog>
</template>
