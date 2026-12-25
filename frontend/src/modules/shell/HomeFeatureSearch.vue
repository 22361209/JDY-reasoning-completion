<template>
  <div
    class="home-feature-search"
    @focusin="focused = true"
    @focusout="handleFocusOut"
    @keydown.down="moveFocus($event, 1)"
    @keydown.up="moveFocus($event, -1)"
    @keydown.esc.stop="!blocked($event) && closeSearch()"
  >
    <label class="global-search">
      <ShellIcon name="搜索" :size="16" />
      <input
        ref="input"
        :value="modelValue"
        type="search" maxlength="64" :disabled="!ready"
        autocomplete="off"
        title="搜索 (Ctrl+K)" placeholder="搜索菜单 / 单号 / 物料 / OE (Ctrl+K)"
        aria-label="搜索功能、单号、物料或 OE"
        aria-keyshortcuts="Control+K Meta+K"
        aria-controls="home-feature-search-results"
        :aria-expanded="Boolean(ready && focused && modelValue.trim())"
        data-testid="home-feature-search"
        @click="focused = true"
        @compositionstart="composing=true" @compositionend="updateKeyword($event); composing=false"
        @input="updateKeyword"
        @keydown.enter="openFirstResult"
      />
      <kbd>{{ shortcut }}</kbd>
    </label>
    <section
      v-if="ready && focused && modelValue.trim()"
      id="home-feature-search-results"
      ref="resultsRef"
      class="global-menu home-feature-search__results"
      aria-label="功能搜索结果"
      data-testid="home-feature-search-results"
    >
      <strong v-if="groups.length">功能菜单</strong>
      <p v-if="!groups.length && modelValue.trim().length < 3" class="form-message" data-testid="home-feature-search-empty">未找到当前可用的功能，请换个关键词。</p>
      <section v-for="group in groups" :key="group.module">
        <div class="quick-card__head">
          <ShellIcon :name="group.module" :size="16" />
          <strong>{{ group.module }}</strong>
          <span>{{ group.entries.length }}</span>
        </div>
        <div class="quick-card__body">
          <button
            v-for="entry in group.entries"
            :key="entry.id"
            type="button"
            class="quick-entry"
            :data-testid="`home-search-entry-${entry.id}`"
            @click="openResult(entry)"
          >{{ entry.label }}<small v-if="deliveryEntryLabel(entry.id)"> · {{ deliveryEntryLabel(entry.id) }}</small></button>
        </div>
      </section>
      <section v-for="group in searchGroups(hits)" :key="group.title">
        <strong>{{ group.title }}</strong>
        <button v-for="(hit,index) in group.rows" :key="index" type="button" class="direct-result"
          :data-testid="'direct-'+hit.kind" @click="openHit(hit)">
          {{ hit.matchedOe }} {{ hit.billNo || hit.code }} · {{ hit.displayName }} {{ statusLabel(hit.status) }}
        </button>
      </section>
      <p v-if="note" role="status">{{ note }}</p>
    </section>
  </div>
</template>

<script setup lang="ts">
import {pushOverlay} from "../workspace/overlayStack";
import { quickSearchWorkspace, type SearchHit } from "../../services/workspaceApi";
import { createQuickLookup, searchGroups } from "./quickLookup";
import { useSessionStore } from "../../stores/session";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { deliveryEntryLabel } from "../../app/deliveryEntryPolicy";
import ShellIcon from "./ShellIcon.vue";
import type { HomeNavigationEntry } from "./homeNavigation";

const props = defineProps<{
  switching: boolean;
  modelValue: string;
  groups: { module: string; entries: HomeNavigationEntry[] }[];
}>();
const emit = defineEmits<{
  "update:modelValue": [value: string];
  direct: [hit: SearchHit];
  open: [entry: HomeNavigationEntry];
}>();
const focused = ref(false);
const shortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘ K" : "Ctrl K";
const input = ref<HTMLInputElement | null>(null);
const resultsRef = ref<HTMLElement | null>(null);

const session = useSessionStore();
function statusLabel(status?:string) {
  const labels: Record<string,string> = { DRAFT:"草稿", AUDITED:"已审核", VOID:"已作废", REVERSED:"已反审核", CLOSED:"已关闭" };
  return status && Object.hasOwn(labels,status) ? labels[status] : "";
}
const ready = computed(()=>!props.switching && !!session.accountSetId.value && !!session.masterDataSessionKey.value);
const lookup = createQuickLookup();
const hits = ref<SearchHit[]>([]);
const note = ref("");
let previous: HTMLElement | null = null;
watch(() => JSON.stringify([props.switching, session.accountSetId.value, session.masterDataSessionKey.value,
  session.loginEpoch.value, [...session.permissionCodes.value].sort()]), () => {
  lookup.cancel();
  composing.value=false;
  previous=null;
  hits.value=[];
  focused.value = false;
  emit("update:modelValue", "");
}, {flush:"sync"});
watch(focused,(open,_,cleanup)=>{if(open) cleanup(pushOverlay(closeSearch));},{flush:"sync"});
const composing=ref(false);
watch([focused, () => props.modelValue, composing], ([open, value]) => {
  lookup.cancel();
  hits.value = [];
  note.value = "";
  const accountSetId = session.accountSetId.value;
  const scope=session.masterDataSessionKey.value;
  if (!ready.value || !open || composing.value || !accountSetId || value.trim().length < 3) return;
  note.value = "正在查找…";
  lookup.schedule(value, (q, signal) => quickSearchWorkspace(q, {accountSetId, signal}), result => {
    if (!ready.value || !focused.value || scope!==session.masterDataSessionKey.value || accountSetId !== session.accountSetId.value) return;
    if (result.ok) {
      hits.value = result.data.items;
      note.value = result.data.message || (hits.value.length ? "" : "没有匹配的单据或物料");
    } else note.value = result.aborted ? "" : result.accountConflict ? "账套已切换，请刷新后重试"
      : result.status===403 ? "无权限检索" : result.status===400 ? "请检查关键词长度或格式（最多64个字符）" : "暂时无法查询，请稍后重试";
  });
}, {flush:"sync"});
onBeforeUnmount(lookup.cancel);
onMounted(() => window.addEventListener("keydown", focusSearch));
onBeforeUnmount(() => window.removeEventListener("keydown", focusSearch));

function blocked(event:KeyboardEvent) {
  return !ready.value || composing.value || event.isComposing || event.keyCode===229 ||
    !!input.value?.closest("[inert]") || (event.target instanceof Element && !!event.target.closest("[inert]"));
}
function focusSearch(event: KeyboardEvent) {
  if (event.defaultPrevented || blocked(event) || event.altKey || event.shiftKey
    || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k") return;
  const overlays = document.querySelectorAll(".modal-mask, [aria-modal=true], dialog[open]");
  if ([...overlays].some(overlay => overlay.getClientRects().length)) return;
  event.preventDefault();
  const current = document.activeElement;
  if (current instanceof HTMLElement && !focused.value) previous = current;
  input.value?.focus();
  input.value?.select();
  focused.value = true;
}

function moveFocus(event: KeyboardEvent, step: number) {
  const results = resultsRef.value?.querySelectorAll<HTMLButtonElement>("button");
  if (blocked(event) || !results?.length) return;
  event.preventDefault();
  const items = [...results];
  const index = items.findIndex(item => item === document.activeElement);
  items[index<0 ? (step>0 ? 0 : items.length-1) : (index+step+items.length)%items.length]?.focus();
}

function closeSearch() {
  const target=previous;
  if (target?.isConnected && !target.closest("[inert]")) target.focus();
  if (!target || document.activeElement !== target) input.value?.focus();
  previous = null;
  focused.value = false;
}

function updateKeyword(event: Event) {
  focused.value = true;
  emit("update:modelValue", (event.target as HTMLInputElement).value);
}

function handleFocusOut(event: FocusEvent) {
  if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) { focused.value = false; composing.value=false; previous=null; }
}

function openHit(hit:SearchHit) {
  if (!ready.value || !focused.value || !hits.value.includes(hit)) return;
  previous=null;
  emit("direct",hit);
  focused.value=false;
}
function openResult(entry: HomeNavigationEntry) {
  previous=null;
  emit("open", entry);
  focused.value = false;
}

function openFirstResult(event: KeyboardEvent) {
  if (blocked(event) || !focused.value || !props.modelValue.trim()) return;
  event.preventDefault();
  const entries = props.groups.flatMap((group) => group.entries);
  if (entries.length === 1) openResult(entries[0]);
  else resultsRef.value?.querySelector<HTMLButtonElement>("button")?.click();
}
</script>
