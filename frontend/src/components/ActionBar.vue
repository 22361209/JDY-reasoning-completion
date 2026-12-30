<template>
  <div ref="bar" class="action-bar" :class="[barClass, { 'batch-actions': selectedCount != null, 'doc-toolbar': documentMode || desk, 'desk-commands': desk }]">
    <template v-for="(group, index) in groups" :key="index">
      <template v-for="action in group" :key="action.key">
        <AppButton
          :variant="action.variant" :aria-pressed="action.pressed"
          :size="size"
          :class="buttonClass(action)"
          :disabled="!action.enabled || overflow.has(action.key)" :title="documentMode && action.key === 'save' && action.enabled ? '保存 (Ctrl+S)' : action.title"
          :data-measure="action.key"
          :style="overflow.has(action.key) ? hiddenStyle : undefined"
          :aria-hidden="overflow.has(action.key) || undefined"
          :data-action="overflow.has(action.key) ? undefined : action.key" :data-testid="overflow.has(action.key) ? undefined : action.testId"
          @click="invoke(action)"
        >
          <span v-if="selectedCount != null" class="batch-icon" aria-hidden="true"><ControlIcon :name="icons.get(action.key) ?? action.key" /></span>
          {{ action.key === "create" && !documentMode && !desk && !action.label.startsWith("+") ? "+ " : "" }}{{ action.label }}
        </AppButton>
        <slot v-if="action.key === 'audit'" name="joint" />
      </template>
      <div v-if="index === 0 && hasCollaboration() && !menuCollaboration" data-slot="doc-collab-action-slot">
        <slot name="collaboration" />
        <AppButton :size="size" v-if="co?.doc.value?.draft && !audited" type="button" title="发待办 / 催审核" aria-label="发待办 / 催审核"
          @click="co.begin(co.doc.value)"><span class="doc-wide-label">发待办 / 催审核</span><span class="doc-short-label">待办</span></AppButton>
      </div>
    </template>
    <div v-if="moreActions.length || (menuCollaboration && hasCollaboration())" ref="menu" class="command-menu"
      @keydown.esc.stop="closeMenu" @focusout="closeWhenLeaving">
      <AppButton :size="size" ref="trigger" class="command-trigger" :data-testid="moreTestId" type="button"
        :aria-expanded="expanded" @click="expanded = !expanded">更多 <ControlIcon name="down" /></AppButton>
      <div v-if="expanded" class="command-panel" role="group" aria-label="更多操作">
        <div v-if="menuCollaboration && hasCollaboration()" data-slot="doc-collab-action-slot"><slot name="collaboration" /><AppButton :size="size" v-if="co?.doc.value?.draft && !audited" type="button" @click="co.begin(co.doc.value)">发待办 / 催审核</AppButton></div>
        <AppButton v-for="action in moreActions" :key="action.key"
          :class="{ 'command-critical': critical.has(action.key) }"
          :size="size" :aria-pressed="action.pressed" :disabled="!action.enabled" :title="action.title" :data-action="action.key" :data-testid="action.testId"
          @click="runMore(action)">{{ action.label }}</AppButton>
      </div>
    </div>
    <slot />
  </div>
</template>

<script setup lang="ts">
import ControlIcon from "./ui/ControlIcon.vue";
import { inject, Comment, Fragment, Text, isVNode, useSlots, computed, ref, watch, onMounted, onUpdated, onBeforeUnmount } from "vue";
import AppButton from "./ui/AppButton.vue";
import type { ActionBarItem } from "./actions/actionRegistry";
import { normalizeActions } from "./actions/actionRegistry";

const props = withDefaults(defineProps<{
  actions: ActionBarItem[];
  barClass?: string;
  selectedCount?: number;
  documentMode?: boolean;
  masterRecord?: boolean;
  desk?: boolean;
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
// The save command remains available even when the overflow panel has no mounted buttons.
const registerSave=inject<((save:()=>boolean)=>()=>void) | undefined>("entry-save",undefined);
const unregisterSave=props.documentMode ? registerSave?.(()=>{
  const save=props.actions.find(a=>a.key==="save");
  if (!save || save.visible===false || save.enabled===false) return false;
  emit("action","save");
  return true;
}) : undefined;
onBeforeUnmount(()=>unregisterSave?.());
function visible(node:unknown):boolean {
  if (!isVNode(node)) return typeof node==="string" && !!node.trim();
  if (node.type===Comment || node.props?.hidden || node.props?.style?.display==="none") return false;
  if (node.type===Fragment) return Array.isArray(node.children) && node.children.some(visible);
  return node.type!==Text || !!String(node.children ?? "").trim();
}
function hasCollaboration() { return !!(props.documentMode && !props.audited && co?.doc.value?.draft) || !!slots.collaboration?.().some(visible); }
const bar = ref<HTMLElement>();
const overflow=ref(new Set(props.actions.filter(a=>a.menuOnly).map(a=>a.key)));
const menuCollaboration=ref(false);
// Desk commands are right-aligned. Hidden measurement copies must not enlarge
// the scroll area when their text is wider than the More trigger.
const hiddenStyle={position:"absolute",visibility:"hidden",pointerEvents:"none",width:"max-content",
  ...(props.desk ? {right:"0"} : {left:"0"})} as const;
let observer: ResizeObserver | undefined;
let frame=0;
let collaborationWidth=0;
let lastHostWidth=0;
function schedule() {
  if (frame) return;
  frame=requestAnimationFrame(()=>{frame=0; measure();});
}
function measure() {
  const el=bar.value, host=el?.parentElement;
  if (!el || !host || !host.clientWidth || props.barClass.includes("list-create")) return;
  // A hidden collaboration group has no current width after a container breakpoint changes.
  if (lastHostWidth!==host.clientWidth) {
    lastHostWidth=host.clientWidth;
    if (menuCollaboration.value) {
      menuCollaboration.value=false;
      schedule();
      return;
    }
  }
  const visibleChildren=(node:HTMLElement)=>Array.from(node.children).filter((c):c is HTMLElement=>
    c instanceof HTMLElement && getComputedStyle(c).display!=="none" && getComputedStyle(c).position!=="absolute"
    && getComputedStyle(c).position!=="fixed");
  // Floating output panels affect scrollWidth but never occupy toolbar space.
  const width=(node:HTMLElement)=>{
    const rect=node.getBoundingClientRect();
    if (!node.classList.contains("uc-stamp")) return rect.width;
    const css=getComputedStyle(node);
    // Auto margins absorb free space and must not be counted as required width.
    return rect.width+parseFloat(css.marginLeft)+parseFloat(css.marginRight);
  };
  const style=getComputedStyle(host), gap=parseFloat(getComputedStyle(el).columnGap)||0;
  const siblings=visibleChildren(host).filter(c=>c!==el);
  const identityReserve=parseFloat(style.getPropertyValue("--doc-identity-reserve")) || 96;
  const parentGap=parseFloat(style.columnGap)||0;
  // Compare fractional CSS pixels on both sides. Rounding clientWidth and
  // subtracting a pixel makes an exact fit collapse again on every resize.
  const available=host.getBoundingClientRect().width-parseFloat(style.borderLeftWidth)-parseFloat(style.borderRightWidth)
    -parseFloat(style.paddingLeft)-parseFloat(style.paddingRight)
    -siblings.reduce((sum,c)=>{
      // A flexible identity expands into spare space when actions move to the menu.
      if (props.desk) {
        // Titles with flex-grow (SOP, costing) occupy the space freed by each
        // collapsed command. Reserve their minimum, not that expanded width.
        const css=getComputedStyle(c);
        if (Number(css.flexGrow)>0) {
          return sum+Math.min(width(c),Math.max(identityReserve,parseFloat(css.minWidth)||0))+parentGap;
        }
      }
      const children=c.classList.contains("document-identity") ? visibleChildren(c) : [];
      // The bill number can ellipsize (full value is in its title). Keep the stamp and dirty hint intact.
      const content=children.reduce((n,child)=>n+(child.matches("strong:first-child") ? Math.min(child.scrollWidth,identityReserve) : width(child)),0)
        + Math.max(0,children.length-1)*(parseFloat(getComputedStyle(c).columnGap)||0);
      return sum+(children.length ? content : width(c))+parentGap;
    },0);
  const widths=new Map(Array.from(el.querySelectorAll<HTMLElement>(":scope > [data-measure]"),
    button=>[button.dataset.measure!,width(button)]));
  let fixed=0;
  for (const child of visibleChildren(el)) {
    if (child.dataset.measure || child===menu.value) continue;
    if (child.dataset.slot==="doc-collab-action-slot") collaborationWidth=width(child);
    else fixed+=width(child)+gap;
  }
  if (!el.querySelector(":scope > [data-slot=doc-collab-action-slot]") && (!menuCollaboration.value || !menu.value)) collaborationWidth=0;
  const result=fitActions(orderedActions.value, widths, available-fixed, gap,
    trigger.value?.getBoundingClientRect()?.width||72, collaborationWidth, props);
  if (result.keys.size!==overflow.value.size || [...result.keys].some(k=>!overflow.value.has(k))) overflow.value=result.keys;
  menuCollaboration.value=result.collaboration;
  if (mainActions.value.length===orderedActions.value.length && !result.collaboration) expanded.value=false;
}
onMounted(()=>{
  const host=bar.value?.parentElement;
  if (!host) return;
  if (typeof ResizeObserver!=="undefined") {
    observer=new ResizeObserver(schedule);
    observer.observe(host);
    for (const child of host.children) observer.observe(child);
  }
  schedule();
});
onUpdated(schedule);
onBeforeUnmount(()=>{observer?.disconnect();cancelAnimationFrame(frame);});
const menu = ref<HTMLElement>();
const trigger = ref<InstanceType<typeof AppButton>>();
const expanded = ref(false);
const icons = new Map([["batchAttributes","edit"],["batchAudit", "audit"], ["batchReverse", "reverse"], ["batchDelete", "delete"]]);
const critical = new Set(["void", "redReverse", "delete", "batchVoid", "batchDelete", "publishConfirm", "clearSpec"]);
const frequent = new Set(["save", "create", "sourceSelect", "edit", "audit", "batchAudit", "refresh", "export"]);
function fitActions(actions:ActionBarItem[], widths:Map<string,number>, available:number, gap:number,
  triggerWidth:number, collaborationWidth:number, options:Pick<typeof props,"overflowKeys"|"keepVisible"|"compactExtras"|"documentMode"|"desk">) {
  const keys=new Set(actions.filter(a=>a.menuOnly).map(a=>a.key));
  actions=actions.filter(a=>!a.menuOnly);
  let used=actions.reduce((sum,a)=>sum+(widths.get(a.key)??0)+gap,0)
    +(collaborationWidth?collaborationWidth+gap:0)-gap;
  if (used+(keys.size ? triggerWidth+gap : 0)<=available) return {keys,collaboration:false};
  used+=triggerWidth+gap;
  const collaboration=collaborationWidth>0;
  if (collaboration) used-=collaborationWidth+gap;
  const priority=({key,variant}:ActionBarItem)=>variant==="primary" ? -1:
    options.keepVisible?.includes(key)?0:
    options.overflowKeys?.includes(key) || options.compactExtras && key==="extra" ? 4:
    options.desk && (key==="export" || key==="print") ? 3:
    critical.has(key) ? 3:frequent.has(key)?1:2;
  for (const action of [...actions].reverse().sort((a,b)=>priority(b)-priority(a))) {
    if (used<=available) break;
    keys.add(action.key);
    used-=(widths.get(action.key)??0)+gap;
  }
  return {keys,collaboration};
}
const normalizedActions = computed(() => normalizeActions(props.actions.filter(action => !props.audited || !["cancel", "sourceSelect"].includes(action.key)), props.documentMode, props.masterRecord, props.desk));
const orderedActions = normalizedActions;
const groups = computed(() => {
  const actions = orderedActions.value;
  const output = props.documentMode ? actions.findIndex(a => a.key === "print" || a.key === "export") : -1;
  return output < 0 ? [actions] : [actions.slice(0, output), actions.slice(output)];
});
const mainActions = computed(() => orderedActions.value.filter(action => !overflow.value.has(action.key)));
const moreActions = computed(() => normalizedActions.value.filter(action => overflow.value.has(action.key))
  .sort((a, b) => Number(critical.has(a.key)) - Number(critical.has(b.key))));

function closeMenu() {
  expanded.value = false;
  trigger.value?.focus();
}
function invoke(action: ActionBarItem) {
  if (!action.enabled) return;
  if (action.run) action.run();
  else emit("action", action.key);
}
function runMore(action: ActionBarItem) {
  closeMenu();
  invoke(action);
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
    "desk-ghost": props.desk && ["cancel", "refresh", "fullscreen"].includes(action.key),
    "primary-action": action.variant === "primary",
    "danger-action": action.variant === "danger",
    "command-critical": critical.has(action.key)
  };
}
</script>

<style scoped>
.action-bar > [data-measure] { flex:none; white-space:nowrap; }
</style>
