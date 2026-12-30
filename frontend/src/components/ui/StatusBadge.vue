<script setup lang="ts">
import { computed } from "vue"
import { resolveStatus, statusColors, type StatusDomain } from "../../shared/standards/status/statusRegistry"

const props = withDefaults(defineProps<{
  status: string
  domain?: StatusDomain
  appearance?: "pill" | "text"
  size?: "sm" | "md"
  label?: string
}>(), { appearance: "pill", size: "sm" })
const state = computed(() => resolveStatus(props.status, props.domain))
// Only a count, version or explanatory suffix may extend the canonical label.
const text = computed(() => props.label?.startsWith(state.value.label + " ") ? props.label : state.value.label)
</script>

<template>
  <span class="erp-status-badge" :data-tone="state.tone" :data-appearance="appearance" :data-size="size"
    :style="statusColors(state.tone)">{{ text }}</span>
</template>

<style>
:where(.erp-status-badge) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  vertical-align: middle;
  flex: none;
  line-height: 1;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  color: var(--status-fg);
  background: var(--status-bg);
  border: 1px solid var(--status-border);
  border-radius: 4px;
  padding: 3px 6px;
}
:where(.erp-status-badge[data-size="md"]) { font-size: 14px; padding: 4px 7px; }
:where(.erp-status-badge[data-appearance="text"]) {
  background: transparent;
  border-color: transparent;
  padding-inline: 0;
}
</style>
