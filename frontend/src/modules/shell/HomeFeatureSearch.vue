<template>
  <div class="home-feature-search" @focusin="focused = true" @focusout="handleFocusOut" @keydown.esc.stop="focused = false">
    <label class="global-search">
      <span>搜索</span>
      <input
        :value="modelValue"
        placeholder="搜索功能名称"
        aria-label="搜索功能名称"
        aria-controls="home-feature-search-results"
        :aria-expanded="Boolean(focused && modelValue.trim())"
        data-testid="home-feature-search"
        @input="updateKeyword"
        @keydown.enter.prevent="openFirstResult"
      />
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
        <div class="quick-card__head"><strong>{{ group.module }}</strong><span>{{ group.entries.length }}</span></div>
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
import { ref } from "vue";
import { deliveryEntryLabel } from "../../app/deliveryEntryPolicy";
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
const resultsRef = ref<HTMLElement | null>(null);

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

function openFirstResult() {
  if (!focused.value || !props.modelValue.trim()) return;
  const entries = props.groups.flatMap((group) => group.entries);
  if (entries.length === 1) openResult(entries[0]);
  else resultsRef.value?.querySelector<HTMLButtonElement>("button")?.focus();
}
</script>

<style scoped>
.home-feature-search {
  position: relative;
  min-width: 0;
}

.home-feature-search__results {
  left: 0;
  right: 0;
  max-height: min(420px, 65vh);
  overflow-y: auto;
}
</style>
