<template>
  <input
    class="app-input"
    :class="`app-input--${size}`"
    :value="modelValue"
    :type="type"
    :placeholder="placeholder"
    :disabled="disabled"
    :readonly="readonly"
    :aria-label="ariaLabel || undefined"
    @input="emit('update:modelValue', ($event.target as HTMLInputElement).value)"
  />
</template>

<script setup lang="ts">
withDefaults(defineProps<{
  modelValue: string | number;
  type?: string;
  size?: "compact" | "regular";
  placeholder?: string;
  disabled?: boolean;
  readonly?: boolean;
  ariaLabel?: string;
}>(), {
  type: "text",
  size: "regular",
  placeholder: "",
  disabled: false,
  readonly: false,
  ariaLabel: ""
});

const emit = defineEmits<{
  "update:modelValue": [value: string];
}>();
</script>

<style scoped>
.app-input {
  width: 100%;
  min-width: 0;
  border: 1px solid var(--erp-color-border);
  border-radius: var(--erp-radius-sm);
  background: var(--erp-color-surface);
  color: var(--erp-color-text);
  font-family: inherit;
  font-size: var(--erp-font-size-sm);
  transition: border-color var(--erp-transition-fast), box-shadow var(--erp-transition-fast), background var(--erp-transition-fast);
}

.app-input--regular {
  height: var(--erp-control-height-regular);
  padding: 0 var(--erp-space-4);
}

.app-input--compact {
  height: var(--erp-control-height-compact);
  padding: 0 var(--erp-space-3);
}

.app-input::placeholder {
  color: var(--erp-color-text-muted);
}

.app-input:hover:not(:disabled):not(:focus) {
  border-color: var(--erp-color-primary-hover);
}

.app-input:focus-visible {
  border-color: var(--erp-color-primary);
  outline: 2px solid var(--erp-color-primary);
  outline-offset: 1px;
  box-shadow: 0 0 0 3px var(--erp-color-focus-ring);
}

.app-input:disabled {
  background: var(--erp-color-disabled);
  color: var(--erp-color-text-disabled);
  cursor: not-allowed;
}

.app-input:readonly:not(:disabled) {
  background: var(--erp-color-surface-subtle);
}

@media (prefers-reduced-motion: reduce) {
  .app-input {
    transition: none;
  }
}
</style>
