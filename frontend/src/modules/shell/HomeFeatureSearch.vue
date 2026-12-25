<template>
  <div
    class="home-feature-search"
    @focusin="focused = true"
    @focusout="handleFocusOut"
    @keydown.down="moveFocus($event, 1)"
    @keydown.up="moveFocus($event, -1)"
    @keydown.esc.stop="!$event.isComposing && closeSearch()"
  >
    <label class="global-search">
      <ShellIcon name="搜索" :size="16" />
      <input
        ref="input"
        :value="modelValue"
        type="search"
        autocomplete="off"
        placeholder="功能、单号、物料、OE"
        aria-label="搜索功能、单号、物料或 OE"
        aria-keyshortcuts="Control+K Meta+K"
        aria-controls="home-feature-search-results"
        :aria-expanded="Boolean(focused && modelValue.trim())"
        data-testid="home-feature-search"
        @click="focused = true"
        @input="updateKeyword"
        @keydown.enter="openFirstResult"
      />
      <kbd>{{ shortcut }}</kbd>
    </label>
    <section
      v-if="focused && modelValue.trim()"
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
          :data-testid="'direct-'+hit.kind" @click="emit('direct',hit); focused=false">
          {{ hit.matchedOe }} {{ hit.billNo || hit.code }} · {{ hit.displayName }} {{ statusLabel(hit.status) }}
        </button>
      </section>
      <p v-if="note" role="status">{{ note }}</p>
    </section>
  </div>
</template>

<script setup lang="ts">
import { quickSearchWorkspace, type SearchHit } from "../../services/workspaceApi";
import { createQuickLookup, searchGroups } from "./quickLookup";
import { useSessionStore } from "../../stores/session";
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { deliveryEntryLabel } from "../../app/deliveryEntryPolicy";
import ShellIcon from "./ShellIcon.vue";
import type { HomeNavigationEntry } from "./homeNavigation";

const props = defineProps<{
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
const lookup = createQuickLookup();
const hits = ref<SearchHit[]>([]);
const note = ref("");
let previous: HTMLElement | null = null;
watch(() => JSON.stringify([session.accountSetId.value, session.masterDataSessionKey.value,
  session.loginEpoch.value, [...session.permissionCodes.value].sort()]), () => {
  focused.value = false;
  emit("update:modelValue", "");
}, {flush:"sync"});
watch([focused, () => props.modelValue], ([open, value]) => {
  lookup.cancel();
  hits.value = [];
  note.value = "";
  const accountSetId = session.accountSetId.value;
  if (!open || !accountSetId || value.trim().length < 3) return;
  note.value = "正在查找…";
  lookup.schedule(value, (q, signal) => quickSearchWorkspace(q, {accountSetId, signal}), result => {
    if (accountSetId !== session.accountSetId.value) return;
    if (result.ok) {
      hits.value = result.data.items;
      note.value = result.data.message || (hits.value.length ? "" : "没有匹配的单据或物料");
    } else note.value = result.aborted ? "" : "暂时无法查询，请稍后重试";
  });
}, {flush:"sync"});
onBeforeUnmount(lookup.cancel);
onMounted(() => window.addEventListener("keydown", focusSearch));
onBeforeUnmount(() => window.removeEventListener("keydown", focusSearch));

function focusSearch(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey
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
  if (event.isComposing || !results?.length) return;
  event.preventDefault();
  const items = [input.value, ...results];
  const index = items.findIndex(item => item === document.activeElement);
  items[(index + step + items.length) % items.length]?.focus();
}

function closeSearch() {
  (previous?.isConnected ? previous : input.value)?.focus();
  previous = null;
  focused.value = false;
}

function updateKeyword(event: Event) {
  focused.value = true;
  emit("update:modelValue", (event.target as HTMLInputElement).value);
}

function handleFocusOut(event: FocusEvent) {
  if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) focused.value = false;
}

function openResult(entry: HomeNavigationEntry) {
  emit("open", entry);
  focused.value = false;
}

function openFirstResult(event: KeyboardEvent) {
  if (event.isComposing || !focused.value || !props.modelValue.trim()) return;
  event.preventDefault();
  const entries = props.groups.flatMap((group) => group.entries);
  if (entries.length === 1) openResult(entries[0]);
  else resultsRef.value?.querySelector<HTMLButtonElement>("button")?.click();
}
</script>
