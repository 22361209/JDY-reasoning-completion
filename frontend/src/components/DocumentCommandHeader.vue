<template>
  <div class="business-head document-head">
    <div :class="{ 'semantic-title': compactTitle && !showSubtitle }">
      <h2>{{ title }}</h2>
      <p v-if="showSubtitle && subtitle">{{ subtitle }}</p>
    </div>
    <div v-if="$slots.actions || statusLabel" class="document-command-actions">
      <slot name="actions" />
      <StatusStamp v-if="statusLabel" :status="statusLabel" variant="dot" data-testid="document-status" />
    </div>
  </div>
</template>

<script setup lang="ts">
import StatusStamp from "./ui/StatusStamp.vue"
withDefaults(defineProps<{
  compactTitle?: boolean;
  title: string;
  subtitle?: string;
  showSubtitle?: boolean;
  statusLabel?: string;
  statusClass?: string;
}>(), {
  compactTitle: true,
  subtitle: "",
  showSubtitle: false,
  statusLabel: "",
  statusClass: ""
});
</script>
