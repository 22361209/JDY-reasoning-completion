<template>
  <div class="action-bar" :class="barClass">
    <AppButton
      v-for="action in mainActions"
      :key="action.key"
      :variant="action.variant"
      :size="size"
      :class="buttonClass(action)"
      :disabled="!action.enabled" :title="documentMode && action.key === 'save' && action.enabled ? '保存 (Ctrl+S)' : action.title"
      :data-action="action.key" :data-testid="action.testId"
      @click="emit('action', action.key)"
    >
      {{ action.label }}
    </AppButton>
    <div v-if="moreActions.length || (compactActions && hasCollaboration())" ref="menu" class="command-menu"
      @keydown.esc.stop="closeMenu" @focusout="closeWhenLeaving">
      <button ref="trigger" class="command-trigger" :data-testid="moreTestId" type="button"
        :aria-expanded="expanded" @click="expanded = !expanded">更多 <span aria-hidden="true">⌄</span></button>
      <div v-if="expanded" class="command-panel" role="group" aria-label="更多操作">
        <AppButton v-for="action in moreActions" :key="action.key"
          :class="{ 'command-critical': critical.has(action.key) }"
          :size="size" :disabled="!action.enabled" :title="action.title" :data-action="action.key" :data-testid="action.testId"
          @click="runMore(action.key)">{{ action.label }}</AppButton>
        <div v-if="compactActions && hasCollaboration()" data-slot="doc-collab-action-slot"><slot name="collaboration"><button v-if="co?.doc.value" type="button" @click="co.begin(co.doc.value)">发待办 / 催审核</button></slot></div>
      </div>
    </div>
    <div v-if="documentMode && !(compactActions && hasCollaboration())" data-slot="doc-collab-action-slot"><slot name="collaboration"><button v-if="co?.doc.value" type="button" @click="co.begin(co.doc.value)">发待办 / 催审核</button></slot></div>
    <slot />
  </div>
</template>

<script setup lang="ts">
import {inject as injectCo} from "vue";
import {collaborationKey} from "../modules/collaboration/collaboration";
const co=injectCo(collaborationKey,null);
import { Comment, Fragment, Text, isVNode, useSlots, computed, ref, watch, onBeforeUnmount } from "vue";
import AppButton from "./ui/AppButton.vue";
import type { ActionBarItem } from "./actions/actionRegistry";
import { normalizeActions } from "./actions/actionRegistry";

const props = withDefaults(defineProps<{
  actions: ActionBarItem[];
  barClass?: string;
  documentMode?: boolean;
  overflowKeys?: string[];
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

const slots = useSlots();
function visible(node:unknown):boolean {
  if (!isVNode(node)) return typeof node==="string" && !!node.trim();
  if (node.type===Comment || node.props?.hidden || node.props?.style?.display==="none") return false;
  if (node.type===Fragment) return Array.isArray(node.children) && node.children.some(visible);
  return node.type!==Text || !!String(node.children ?? "").trim();
}
function hasCollaboration() { return !!(props.documentMode && co?.doc.value) || !!slots.collaboration?.().some(visible); }
const narrow = props.documentMode ? window.matchMedia("(max-width: 1120px)") : null;
const compactActions = ref(narrow?.matches);
function resizeActions(e:MediaQueryListEvent) { compactActions.value = e.matches; }
narrow?.addEventListener("change",resizeActions);
onBeforeUnmount(()=>narrow?.removeEventListener("change",resizeActions));
const menu = ref<HTMLElement>();
const trigger = ref<HTMLButtonElement>();
const expanded = ref(false);
const critical = new Set(["void", "redReverse", "delete", "batchVoid", "batchDelete"]);
const overflow = computed(() => new Set(props.overflowKeys ?? (props.documentMode
  ? ["reverse", "close", "unclose", "freeze", "unfreeze", "redReverse", "void", "delete", "export", "print", "disable", "enable"]
  : [])));
const normalizedActions = computed(() => normalizeActions(props.actions));
const mainActions = computed(() => {
  const actions = normalizedActions.value.filter(action => !overflow.value.has(action.key));
  if (!props.documentMode) return actions;
  const primary = ["save", "audit", "pushDown", "edit"].find(key => actions.some(a => a.key === key && a.enabled));
  return actions.map(action => ({
    ...action, variant: action.key === primary ? "primary" as const : "default" as const
  })).sort((a, b) => Number(a.key === primary) - Number(b.key === primary));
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
