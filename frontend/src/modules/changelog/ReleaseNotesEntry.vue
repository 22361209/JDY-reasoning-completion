<script setup lang="ts">
import { onBeforeUnmount, onMounted } from "vue"
import { refreshSeenVersion, SEEN_VERSION_KEY, unread } from "./releaseNotes"

function sync(event: StorageEvent) {
  if (event.key === SEEN_VERSION_KEY || event.key === null) refreshSeenVersion()
}

onMounted(() => {
  refreshSeenVersion()
  window.addEventListener("storage", sync)
})
onBeforeUnmount(() => window.removeEventListener("storage", sync))
</script>

<template>
  <button class="release-entry" type="button" title="更新日志">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"
      stroke-linecap="round" stroke-linejoin="round" width="17" height="17" aria-hidden="true">
      <path d="M3 11a9 9 0 1 1 2.5 7M3 5v6h6M12 7v5l3 2" />
    </svg>
    <span>更新日志</span>
    <span v-if="unread" class="release-dot" role="img" aria-label="有新的系统更新日志"></span>
  </button>
</template>

<style scoped>
.release-entry {
  position: relative;
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 0 10px 0 6px;
  min-height: 32px;
  font-size: 13px;
  white-space: nowrap;
}
.erp-shell .global-bar button.release-entry:hover {
  background: var(--uc-source);
  color: var(--uc-primary);
}
.release-dot {
  position: absolute;
  top: 4px;
  right: 1px;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--uc-primary);
}
.mw .release-entry svg { display: none; }
.mw .release-dot { position: static; margin-left: 4px; }
</style>
