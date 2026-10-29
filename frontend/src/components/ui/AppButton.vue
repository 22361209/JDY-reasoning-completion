<template>
  <button
    class="app-button"
    :class="[`app-button--${variant}`, `app-button--${size}`, { 'is-loading': loading }]"
    :type="type"
    :disabled="disabled || loading"
    :aria-busy="loading || undefined"
  >
    <span v-if="loading" class="app-button__spinner" aria-hidden="true"></span>
    <span class="app-button__label"><slot /></span>
  </button>
</template>

<script setup lang="ts">
withDefaults(defineProps<{
  variant?: "default" | "primary" | "danger";
  size?: "compact" | "regular";
  type?: "button" | "submit" | "reset";
  disabled?: boolean;
  loading?: boolean;
}>(), {
  variant: "default",
  size: "regular",
  type: "button",
  disabled: false,
  loading: false
});
</script>

<style scoped>
.app-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--erp-space-2);
  border: 1px solid var(--erp-color-border);
  border-radius: var(--erp-radius-sm);
  background: var(--erp-color-surface);
  color: var(--erp-color-text);
  font-family: inherit;
  font-size: var(--erp-font-size-sm);
  line-height: 1;
  white-space: nowrap;
  transition: background var(--erp-transition-fast), border-color var(--erp-transition-fast), color var(--erp-transition-fast);
}

.app-button--regular {
  min-height: var(--erp-control-height-regular);
  padding: 0 var(--erp-space-5);
}

.app-button--compact {
  min-height: var(--erp-control-height-compact);
  padding: 0 var(--erp-space-3);
}

.app-button--primary {
  border-color: var(--erp-color-primary);
  background: var(--erp-color-primary);
  color: var(--erp-color-surface);
}

.app-button--danger {
  border-color: var(--erp-color-danger);
  background: var(--erp-color-danger);
  color: var(--erp-color-surface);
}

.app-button--default:not(:disabled):hover {
  border-color: var(--erp-color-primary);
  background: var(--erp-color-surface-subtle);
  color: var(--erp-color-primary);
}

.app-button--primary:not(:disabled):hover {
  border-color: var(--erp-color-primary-hover);
  background: var(--erp-color-primary-hover);
}

.app-button--danger:not(:disabled):hover {
  border-color: var(--erp-color-danger-hover);
  background: var(--erp-color-danger-hover);
}

.app-button:active:not(:disabled) {
  transform: translateY(1px);
}

.app-button:focus-visible {
  outline: 2px solid var(--erp-color-primary);
  outline-offset: 2px;
  box-shadow: 0 0 0 4px var(--erp-color-focus-ring);
}

.app-button:disabled {
  border-color: var(--erp-color-border);
  background: var(--erp-color-disabled);
  color: var(--erp-color-text-disabled);
  cursor: not-allowed;
}

.app-button__label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.app-button__spinner {
  width: 12px;
  height: 12px;
  flex: 0 0 auto;
  border: 2px solid currentColor;
  border-right-color: transparent;
  border-radius: 50%;
  animation: app-button-spin 700ms linear infinite;
}

@keyframes app-button-spin {
  to { transform: rotate(360deg); }
}

@media (prefers-reduced-motion: reduce) {
  .app-button,
  .app-button__spinner {
    transition: none;
    animation: none;
  }
}
</style>
