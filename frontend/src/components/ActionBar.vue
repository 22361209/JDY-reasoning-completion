<template>
  <div ref="bar" class="action-bar" :class="[barClass, { 'batch-actions': selectedCount != null }]">
    <template v-for="action in mainActions" :key="action.key">
      <AppButton
        :variant="action.variant"
        :size="size"
        :class="buttonClass(action)"
        :disabled="!action.enabled" :title="documentMode && action.key === 'save' && action.enabled ? '保存 (Ctrl+S)' : action.title"
        :data-action="action.key" :data-testid="action.testId"
        @click="emit('action', action.key)"
      >
        <span v-if="selectedCount != null" class="batch-icon" aria-hidden="true"><ControlIcon :name="icons.get(action.key) ?? action.key" /></span>
        {{ action.key === "create" && !action.label.startsWith("+") ? "+ " : "" }}{{ action.label }}
      </AppButton>
      <slot v-if="action.key === 'audit'" name="joint" />
    </template>
    <div v-if="moreActions.length || (menuCollaboration && hasCollaboration())" ref="menu" class="command-menu"
      @keydown.esc.stop="closeMenu" @focusout="closeWhenLeaving">
      <button ref="trigger" class="command-trigger" :data-testid="moreTestId" type="button"
        :aria-expanded="expanded" @click="expanded = !expanded">更多 <ControlIcon name="down" /></button>
      <div v-if="expanded" class="command-panel" role="group" aria-label="更多操作">
        <div v-if="menuCollaboration && hasCollaboration()" data-slot="doc-collab-action-slot"><slot name="collaboration" /><button v-if="co?.doc.value?.draft && !audited" type="button" @click="co.begin(co.doc.value)">发待办 / 催审核</button></div>
        <AppButton v-for="action in moreActions" :key="action.key"
          :class="{ 'command-critical': critical.has(action.key) }"
          :size="size" :disabled="!action.enabled" :title="action.title" :data-action="action.key" :data-testid="action.testId"
          @click="runMore(action.key)">{{ action.label }}</AppButton>
      </div>
    </div>
    <div v-if="documentMode && !(menuCollaboration && hasCollaboration())" data-slot="doc-collab-action-slot"><slot name="collaboration" /><button v-if="co?.doc.value?.draft && !audited" type="button" @click="co.begin(co.doc.value)">发待办 / 催审核</button></div>
    <slot />
  </div>
</template>

<script setup lang="ts">
import ControlIcon from "./ui/ControlIcon.vue";
import { inject, Comment, Fragment, Text, isVNode, useSlots, computed, ref, watch, onMounted, onBeforeUnmount } from "vue";
import AppButton from "./ui/AppButton.vue";
import type { ActionBarItem } from "./actions/actionRegistry";
import { normalizeActions } from "./actions/actionRegistry";

const props = withDefaults(defineProps<{
  actions: ActionBarItem[];
  barClass?: string;
  selectedCount?: number;
  documentMode?: boolean;
  audited?: boolean;
  compactExtras?: boolean;
  overflowKeys?: string[];
  keepVisible?: string[];
  moreTestId?: string;
  size?: "compact" | "regular";
}>(), {
  barClass: "",
  moreTestId: "document-more-actions",
  size: "regular"
});

const emit = defineEmits<{
  action: [key: string];
}>();

import { collaborationKey } from "../modules/collaboration/collaboration";
const co = inject(collaborationKey, null);
const slots = useSlots();
function visible(node:unknown):boolean {
  if (!isVNode(node)) return typeof node==="string" && !!node.trim();
  if (node.type===Comment || node.props?.hidden || node.props?.style?.display==="none") return false;
  if (node.type===Fragment) return Array.isArray(node.children) && node.children.some(visible);
  return node.type!==Text || !!String(node.children ?? "").trim();
}
function hasCollaboration() { return !!(props.documentMode && !props.audited && co?.doc.value?.draft) || !!slots.collaboration?.().some(visible); }
const bar = ref<HTMLElement>();
const compactActions = ref(false);
const menuCollaboration = computed(() => compactActions.value || props.compactExtras);
let observer: ResizeObserver | undefined;
onMounted(() => {
  const host = bar.value?.closest(props.documentMode ? ".document-head" : ".list-toolbar");
  if (!host || typeof ResizeObserver === "undefined") return;
  observer = new ResizeObserver(([entry]) => {
    compactActions.value = entry.contentRect.width < (props.documentMode ? 920 : 1040);
  });
  observer.observe(host);
});
onBeforeUnmount(() => observer?.disconnect());
const menu = ref<HTMLElement>();
const trigger = ref<HTMLButtonElement>();
const expanded = ref(false);
const icons = new Map([["batchAudit", "audit"], ["batchReverse", "reverse"], ["batchDelete", "delete"]]);
const critical = new Set(["void", "redReverse", "delete", "batchVoid", "batchDelete"]);
const fixedOrder = ["save", "edit", "create", "sourceSelect", "audit"];
const overflow = computed(() => {
  const keys = new Set(props.overflowKeys ?? (props.documentMode
  ? ["pushDown", "reverse", "close", "unclose", "freeze", "unfreeze", "redReverse", "void", "delete", "export", "print", "disable", "enable"]
  : []));
  for (const { key } of normalizedActions.value) {
    if (props.compactExtras && key === "extra") keys.add(key);
    if ((props.documentMode && critical.has(key)) || (compactActions.value && (props.documentMode
      ? !fixedOrder.includes(key) && !props.keepVisible?.includes(key)
      : !["create", "save", "refresh", "export", "batchAudit", "audit", "edit"].includes(key)))) keys.add(key);
  }
  return keys;
});
const normalizedActions = computed(() => normalizeActions(props.actions.filter(action => !props.audited || !["cancel", "sourceSelect"].includes(action.key)), props.documentMode));
const mainActions = computed(() => {
  const actions = normalizedActions.value.filter(action => !overflow.value.has(action.key));
  if (!props.documentMode) return actions;
  const rank = (action: ActionBarItem) => action.variant === "primary" ? -1
    : fixedOrder.includes(action.key) ? fixedOrder.indexOf(action.key) : fixedOrder.length;
  return actions.sort((a, b) => rank(a) - rank(b));
});
const moreActions = computed(() => normalizedActions.value.filter(action => overflow.value.has(action.key))
  .sort((a, b) => Number(critical.has(a.key)) - Number(critical.has(b.key))));

function closeMenu() {
  expanded.value = false;
  trigger.value?.focus();
}
function runMore(key: string) {
  closeMenu();
  emit("action", key);
}
function closeWhenLeaving(event: FocusEvent) {
  if (event.relatedTarget && !menu.value?.contains(event.relatedTarget as Node)) expanded.value = false;
}
watch(expanded, (open, _, cleanup) => {
  if (!open) return;
  const outside = (event: PointerEvent) => {
    if (!menu.value?.contains(event.target as Node)) expanded.value = false;
  };
  document.addEventListener("pointerdown", outside, true);
  cleanup(() => document.removeEventListener("pointerdown", outside, true));
});

function buttonClass(action: ActionBarItem) {
  return {
    "primary-action": action.variant === "primary",
    "danger-action": action.variant === "danger"
  };
}
</script>
