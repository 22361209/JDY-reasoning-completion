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
        placeholder="搜索功能名称"
        aria-label="搜索功能名称"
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
      <p v-if="!groups.length" class="form-message" data-testid="home-feature-search-empty">未找到当前可用的功能，请换个关键词。</p>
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
    </section>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import { deliveryEntryLabel } from "../../app/deliveryEntryPolicy";
import ShellIcon from "./ShellIcon.vue";
import type { HomeNavigationEntry } from "./homeNavigation";

const props = defineProps<{
  modelValue: string;
  groups: { module: string; entries: HomeNavigationEntry[] }[];
}>();
const emit = defineEmits<{
  "update:modelValue": [value: string];
  open: [entry: HomeNavigationEntry];
}>();
const focused = ref(false);
const shortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘ K" : "Ctrl K";
const input = ref<HTMLInputElement | null>(null);
const resultsRef = ref<HTMLElement | null>(null);

onMounted(() => window.addEventListener("keydown", focusSearch));
onBeforeUnmount(() => window.removeEventListener("keydown", focusSearch));

function focusSearch(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey
    || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k") return;
  const overlays = document.querySelectorAll(".modal-mask, [aria-modal=true], dialog[open]");
  if ([...overlays].some(overlay => overlay.getClientRects().length)) return;
  event.preventDefault();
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
  input.value?.focus();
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
  else resultsRef.value?.querySelector<HTMLButtonElement>("button")?.focus();
}
</script>
