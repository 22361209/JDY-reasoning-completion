<template>
  <template v-if="$slots.menu">
    <button ref="trigger" class="app-button app-button--compact menu-trigger" type="button" :popovertarget="id" :aria-label="menuLabel" :disabled="disabled || loading"><slot>更多</slot></button>
    <div :id="id" ref="panel" popover="auto" class="more-panel" role="group" :aria-label="menuLabel"
      @toggle="position" @click.capture="choose" @focusout="leave">
      <slot name="menu" />
    </div>
  </template>
  <button v-else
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
import { ref, useId } from "vue";
const id = useId();
const trigger = ref<HTMLButtonElement>();
const panel = ref<HTMLElement>();

// Native popovers stay in the top layer even inside sticky, scrolling cells.
function position() {
  const menu = panel.value;
  const rect = trigger.value?.getBoundingClientRect();
  if (!rect || !menu?.matches(":popover-open")) return;
  const view = menu.ownerDocument.documentElement;
  menu.style.left = Math.max(6, Math.min(rect.right - menu.offsetWidth, view.clientWidth - menu.offsetWidth - 6)) + "px";
  const top = rect.bottom + menu.offsetHeight + 10 <= view.clientHeight
    ? rect.bottom + 4 : rect.top - menu.offsetHeight - 4;
  menu.style.top = Math.max(6, Math.min(top, view.clientHeight - menu.offsetHeight - 6)) + "px";
  menu.querySelector<HTMLButtonElement>("button:enabled")?.focus({ preventScroll: true });
}
function choose(event: MouseEvent) {
  if (!(event.target as Element).closest("button:enabled")) return;
  panel.value?.hidePopover();
  trigger.value?.focus({ preventScroll: true });
}
function leave(event: FocusEvent) {
  if (event.relatedTarget && !panel.value?.contains(event.relatedTarget as Node) && event.relatedTarget !== trigger.value)
    panel.value?.hidePopover();
}

withDefaults(defineProps<{
  menuLabel?: string;
  variant?: "default" | "primary" | "danger" | "create" | "source";
  size?: "compact" | "regular";
  type?: "button" | "submit" | "reset";
  disabled?: boolean;
  loading?: boolean;
}>(), {
  menuLabel: "更多操作",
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

.app-button--create:enabled {
  background: var(--uc-create);
  border-color: var(--uc-create);
  color: var(--uc-create-text);
}
.app-button--source:enabled {
  background: var(--uc-source);
  border-color: #3881ca;
  color: #084f9e;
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
  border-color: var(--uc-disabled-border);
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

<style>
.more-panel[popover] {
  line-height:normal; height:auto;
  position: fixed; inset: auto; margin: 0; padding: 6px; min-width: 112px; max-width: 90vw;
  max-height: min(70vh, 420px); overflow: auto; border: 1px solid #d5dfed; border-radius: 8px;
  background: white; color: #233550; box-shadow: 0 5px 20px #16275125;
}
.more-panel:popover-open { display: grid; gap: 4px; }
.more-panel hr { width: 100%; margin: 3px 0; border: none; border-top: 1px solid #d5dfed; }
.more-panel hr ~ button:enabled { color: var(--uc-danger); }
</style>
