<script setup lang="ts">
import { computed } from "vue"
import { resolveStatus, statusColors, type StatusDomain } from "../../shared/standards/status/statusRegistry"

// ActionBar uses uc-stamp to reserve the rotated seal’s margins.
const props = withDefaults(defineProps<{
  status: string
  domain?: StatusDomain
  variant?: "stamp" | "dot"
}>(), { variant: "stamp" })
const state = computed(() => resolveStatus(props.status, props.domain))
// Informational labels may use the compact indicator, never a double-line seal.
const displayVariant = computed(() => state.value.stampable ? props.variant : "dot")
</script>

<template>
  <span role="status" class="erp-status-stamp" :class="{ 'uc-stamp': displayVariant === 'stamp' }"
    :data-variant="displayVariant" :data-tone="state.tone" :style="statusColors(state.tone)">{{ state.label }}</span>
</template>

<style>
:where(.erp-status-stamp) {
  display: inline-flex;
  flex: none;
  align-items: center;
  align-self: center;
  margin-inline: 5px;
  padding: 3px 8px;
  font-size: 16px;
  font-weight: 700;
  line-height: 1;
  white-space: nowrap;
  letter-spacing: 2px;
  color: var(--status-fg);
  border: 3px double currentColor;
  border-radius: 4px;
  transform: rotate(-7deg);
}
:where(.erp-status-stamp[data-variant="dot"]) {
  transform: none;
  letter-spacing: normal;
  font-size: 13px;
  padding: 4px 7px;
  border: 1px solid var(--status-border);
  background: var(--status-bg);
}
:where(.erp-status-stamp[data-variant="dot"])::before {
  content: "";
  width: 6px;
  height: 6px;
  margin-inline-end: 5px;
  border-radius: 50%;
  background: currentColor;
}
</style>
