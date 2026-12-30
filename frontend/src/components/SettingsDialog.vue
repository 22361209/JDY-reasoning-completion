<script setup lang="ts">
import AppDialog from "./ui/AppDialog.vue"
import "./settings.css"
withDefaults(defineProps<{ label: string; busy?: boolean; dirty?: boolean; size?: "sm" | "md" | "lg" | "xl" | "full" }>(), { dirty: undefined })
const emit = defineEmits<{ close: [] }>()
</script>
<template>
  <AppDialog :title="label" :size="size" :busy="busy" :dirty="dirty" custom-header class="erp-settings-dialog" @close="emit('close')">
    <slot />
  </AppDialog>
</template>
