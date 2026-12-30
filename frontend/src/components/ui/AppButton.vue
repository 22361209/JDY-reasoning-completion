<template>
  <template v-if="$slots.menu">
    <button ref="trigger" class="app-button menu-trigger"
      :class="['app-button--' + (size ?? 'compact'), 'app-button--' + variant, { 'is-loading': loading, 'is-icon-only': iconOnly }]"
      type="button" :popovertarget="id" :aria-label="menuLabel" :disabled="disabled || loading" :aria-busy="loading || undefined" v-bind="disabled && disabledReason ? { ...$attrs, title:disabledReason, 'aria-description':disabledReason } : $attrs">
      <span v-if="loading" class="app-button__spinner" aria-hidden="true"></span>
      <ControlIcon v-else-if="icon" :name="icon" />
      <slot v-if="!iconOnly">更多</slot>
    </button>
    <div :id="id" ref="panel" popover="auto" class="more-panel" role="group" :aria-label="menuLabel"
      @toggle="position" @click.capture="choose" @focusout="leave">
      <slot name="menu" />
    </div>
  </template>
  <button v-else ref="trigger" class="app-button"
    :class="['app-button--' + variant, 'app-button--' + (size ?? 'md'),
      { 'is-loading': loading, 'is-icon-only': iconOnly, 'is-danger': tone === 'danger' }]"
    :type="type" :disabled="disabled || loading" :aria-busy="loading || undefined"
    v-bind="disabled && disabledReason ? { ...$attrs, title:disabledReason, 'aria-description':disabledReason } : $attrs">
    <span v-if="loading" class="app-button__spinner" aria-hidden="true"></span>
    <ControlIcon v-else-if="icon" :name="icon" />
    <span v-if="!iconOnly" class="app-button__label"><slot /></span>
  </button>
</template>

<script setup lang="ts">
import { ref, useId } from "vue";
defineOptions({ inheritAttrs: false });
const id = useId();
const trigger = ref<HTMLButtonElement>();
const panel = ref<HTMLElement>();
defineExpose({
  focus: (options?: FocusOptions) => trigger.value?.focus(options),
  getBoundingClientRect: () => trigger.value?.getBoundingClientRect()
});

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
  variant?: "default" | "primary" | "danger" | "create" | "source" | "secondary" | "tinted" | "danger-outline" | "ghost" | "link";
  icon?: string;
  iconOnly?: boolean;
  tone?: "danger";
  size?: "xs" | "sm" | "md" | "lg" | "compact" | "regular";
  type?: "button" | "submit" | "reset";
  disabled?: boolean;
  disabledReason?: string;
  loading?: boolean;
}>(), {
  menuLabel: "更多操作",
  variant: "secondary",
  type: "button",
  disabled: false,
  loading: false
});
</script>

<style scoped>
.app-button {
  display: inline-flex;
  box-sizing: border-box;
  cursor: pointer;
  min-height: var(--button-size);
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

.app-button--xs { --button-size: 24px; padding: 0 6px; font-size: 12px; border-radius: 4px; }
.app-button--sm { --button-size: 28px; padding: 0 10px; font-size: 12px; border-radius: 4px; }
.app-button--md { --button-size: 32px; padding: 0 14px; }
.app-button--lg { --button-size: 44px; padding: 0 16px; font-size: 15px; border-radius: 8px; }
@media (min-width: 769px) and (pointer: fine) {
  .app-button--lg:not(.is-icon-only) { --button-size: 36px; }
}
.app-button.is-icon-only { width: var(--button-size); height: var(--button-size); padding: 0; }

.app-button--regular {
  --button-size: var(--erp-control-height-regular);
  min-height: var(--erp-control-height-regular);
  padding: 0 var(--erp-space-5);
}

.app-button--compact {
  --button-size: var(--erp-control-height-compact);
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
.app-button--tinted:enabled,
.app-button--source:enabled {
  background: var(--uc-source);
  border-color: var(--uc-source-border);
  color: var(--uc-source-text);
}
.app-button--danger {
  border-color: var(--erp-color-danger);
  background: var(--erp-color-danger);
  color: var(--erp-color-surface);
}

.app-button--danger-outline:enabled {
  border-color: var(--erp-danger-border);
  color: var(--erp-color-danger);
}
.app-button--danger-outline:enabled:hover { background: var(--erp-danger-soft); }
.app-button:is(.app-button--link,.app-button--ghost) { border: 0; background: transparent; }
.app-button--link { padding-inline: 4px; max-width: 100%; vertical-align: middle; }
.app-button--link:enabled { color: var(--erp-color-primary); }
.app-button--xs.app-button--link { height: var(--button-size); }
.app-button--link:enabled:hover { text-decoration: underline; }
.app-button--ghost:enabled:hover { background: var(--erp-color-surface-subtle); }
.app-button:is(.app-button--link,.app-button--ghost).is-danger:enabled { color: var(--erp-color-danger); }
.app-button--secondary:enabled:hover,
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
  opacity: 1;
  border-color: var(--uc-disabled-border);
  background: var(--erp-color-disabled);
  color: var(--erp-color-text-disabled);
  cursor: not-allowed;
}

button.app-button:is(.app-button--link,.app-button--ghost):disabled {
  border: 0; background: transparent; color: #64748b;
}
/* Keep disabled row actions readable on overdue and selected rows. */
button.app-button.app-button--xs.app-button--link:disabled { color: #576778; }
button.app-button.is-loading:disabled { cursor: progress; }

.app-button__label {
  line-height: 1.5;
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
