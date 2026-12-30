<script setup lang="ts">
import AppDialog from "../../../components/ui/AppDialog.vue"
import FeedbackToast from "../../../components/FeedbackToast.vue"
withDefaults(defineProps<{ title: string; busy?: boolean; dirty?: boolean; error?: string }>(), { dirty: undefined })
const emit = defineEmits<{ close: [] }>()
</script>
<template>
  <AppDialog :title="title" :busy="busy" :dirty="dirty" @close="emit('close')">
    <slot />
    <FeedbackToast :message="error" tone="error" />
  </AppDialog>
</template>
