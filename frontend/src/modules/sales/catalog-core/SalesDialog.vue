<script setup lang="ts">
import AppDialog from "../../../components/ui/AppDialog.vue"
import FeedbackToast from "../../../components/FeedbackToast.vue"
withDefaults(defineProps<{ title: string; busy?: boolean; dirty?: boolean; wide?: boolean; error?: string }>(), { dirty: undefined })
const emit = defineEmits<{ close: [] }>()
</script>
<template>
  <AppDialog :title="title" :busy="busy" :dirty="dirty" class="sales-dialog" header-class="uc-bar" :class="{ wide }" :size="wide ? 'xl' : 'md'" @close="emit('close')">
    <div class="sales-body"><slot /></div>
    <template v-if="$slots.actions" #actions="{ close }"><slot name="actions" :close="close" /></template>
    <FeedbackToast :message="error" tone="error" />
  </AppDialog>
</template>
