<script setup lang="ts">
import AppSearchTagInput from "../../components/ui/AppSearchTagInput.vue"
import AppSearchEmpty from "../../components/ui/AppSearchEmpty.vue"
import { computed, onMounted, ref } from "vue"
import { filterReleases, LATEST_RELEASE_VERSION, markReleaseSeen, TAG_LABELS, type ReleaseTag } from "./releaseNotes"

const searchBox = ref<InstanceType<typeof AppSearchTagInput>>()
const filters = { all: "全部", ...TAG_LABELS }
const tag = ref<ReleaseTag | "all">("all")
const keyword = ref<string[]>([])
const releases = computed(() => filterReleases(tag.value, keyword.value))

onMounted(markReleaseSeen)
</script>

<template>
  <section class="release-notes" aria-label="系统更新日志">
    <header class="release-toolbar">
      <div class="release-heading">
        <h1>系统更新日志</h1>
        <span class="release-version">当前版本 {{ LATEST_RELEASE_VERSION }}</span>
      </div>
      <div class="release-filters" role="group" aria-label="更新类型">
        <button v-for="(label, key) in filters" :key="key" type="button"
          :aria-pressed="tag === key" @click="tag = key">{{ label }}</button>
      </div>
      <AppSearchTagInput ref="searchBox" v-model="keyword" aria-label="搜索更新日志" placeholder="搜索模块或更新内容" />
    </header>

    <AppSearchEmpty v-if="!releases.length" :terms="keyword" @clear="searchBox?.clear()">没有匹配的更新，请更换关键词或筛选类型。</AppSearchEmpty>
    <article v-for="note in releases" :key="note.version" class="release-card"
      :class="{ latest: note.version === LATEST_RELEASE_VERSION }">
      <header>
        <h2><time :datetime="note.date">{{ note.date.replaceAll("-", ".") }}</time> · {{ note.title }}</h2>
        <span v-if="note.version === LATEST_RELEASE_VERSION" class="release-latest">最新</span>
        <span class="release-version">{{ note.version }}</span>
      </header>
      <p v-if="note.summary">{{ note.summary }}</p>
      <ul>
        <li v-for="item in note.items" :key="item.text">
          <span class="release-tag" :class="item.tag">{{ TAG_LABELS[item.tag] }}</span>
          <strong>{{ item.module }}</strong>
          <span class="release-text">{{ item.text }}</span>
        </li>
      </ul>
    </article>
  </section>
</template>

<style scoped>
.release-notes {
  color: var(--uc-ink);
  font-size: 14px;
  line-height: 1.55;
  overflow-wrap: anywhere;
  container-type: inline-size;
}
.release-toolbar, .release-heading, .release-card header, .release-filters {
  display: flex;
  align-items: center;
  gap: 10px;
}
.release-toolbar { flex-wrap: wrap; margin-bottom: 14px; }
.release-heading { margin-right: auto; flex-wrap: wrap; }
.release-heading h1 { font-size: 18px; margin: 0; }
.release-version, .release-tag, .release-latest {
  background: var(--erp-color-disabled);
  color: var(--uc-muted);
  padding: 1px 7px;
  border-radius: 4px;
  font-size: 12px;
  white-space: nowrap;
}
.release-heading .release-version, .feature, .release-filters button[aria-pressed="true"] {
  background: var(--uc-selected);
  color: var(--uc-primary);
}
.release-latest { background: var(--uc-primary); color: white; }
.improve { background: var(--uc-total); color: var(--erp-color-warning); }
.release-filters {
  gap: 2px;
  padding: 2px;
  border-radius: 6px;
  background: white;
  border: 1px solid var(--uc-border);
}
.release-filters button {
  border: none;
  background: transparent;
  border-radius: 4px;
  padding: 0 12px;
  height: 28px;
  color: var(--uc-ink);
  font-size: 13px;
}
.release-filters button:hover { color: var(--uc-primary); background: var(--uc-source); }
.release-toolbar input {
  height: 34px;
  width: 220px;
  padding: 0 10px;
  font-size: 13px;
  border: 1px solid var(--erp-color-border);
  border-radius: 6px;
  background: white;
  color: var(--uc-ink);
}
.release-toolbar input::placeholder { opacity: 1; color: var(--uc-muted); }
.release-card {
  position: relative;
  margin: 0 0 12px 26px;
  padding: 12px 18px 8px;
  background: white;
  border: 1px solid var(--uc-border);
  border-radius: var(--erp-radius-md);
}
.release-card:not(:last-child)::before {
  content: "";
  position: absolute;
  top: 24px;
  left: -20px;
  width: 2px;
  height: calc(100% + 14px);
  background: var(--erp-color-border);
}
.release-card::after {
  content: "";
  position: absolute;
  top: 18px;
  left: -25px;
  width: 8px;
  height: 8px;
  background: white;
  border: 2px solid var(--erp-color-text-secondary);
  border-radius: 50%;
}
.latest::after { background: var(--uc-primary); border-color: var(--uc-primary); }
.release-card header { flex-wrap: wrap; gap: 8px; margin-bottom: 4px; }
.release-card h2 { font-size: 16px; margin: 0; }
.release-card .release-version { margin-left: auto; }
.release-card ul { margin: 0; padding: 0; list-style: none; }
.release-card li {
  display: grid;
  grid-template-columns: 64px 7em 1fr;
  align-items: start;
  gap: 12px;
  padding: 7px 0;
}
.release-card li + li { border-top: 1px solid var(--erp-color-border-subtle); }
.release-tag { text-align: center; font-weight: 600; }
.mw .release-notes { padding: 12px; overflow: auto; }
.mw .release-toolbar input { font-size: 16px; }
@container (min-width: 661px) and (max-width: 840px) {
  .release-filters button { padding-inline: 7px; }
  .release-toolbar input { width: 144px; }
}
@container (max-width: 660px) {
  .release-heading { width: 100%; }
  .release-toolbar input { flex: 1; min-width: min(100%, 160px); }
}
@container (max-width: 620px) {
  .release-card { margin-left: 0; padding: 12px; }
  .release-card::before, .release-card::after { display: none; }
  .release-card li { grid-template-columns: 64px 1fr; gap: 6px 10px; }
  .release-text { grid-column: 1 / -1; }
  .release-filters { width: 100%; }
  .release-filters button { flex: auto; padding: 0 2px; }
  .release-card h2 { font-size: 15px; }
}
</style>
