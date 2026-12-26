<template>
  <div class="table-core-frame" :class="kindClass" :data-testid="testId">
    <div v-if="$slots.tools" ref="toolbar" class="grid-tools">
      <slot name="tools" />
    </div>
    <div class="table-viewport" :class="{ 'with-settings': settings }">
      <slot />
      <div v-if="settings" class="gear-anchor">
        <button type="button" title="列设置" aria-label="列设置" aria-haspopup="dialog"
          :data-testid="settingsId" @click="($event.currentTarget as HTMLButtonElement).focus(); settings()">⚙</button>
        <div v-if="footerHeight" class="gear-footer" aria-hidden="true" :style="{height: footerHeight + 'px'}" />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from "vue";

const toolbar = ref<HTMLElement>();
watch(toolbar, (element, _, cleanup) => {
  if (!element || typeof ResizeObserver === "undefined") return;
  const observer = new ResizeObserver(() => {
    element.parentElement?.style.setProperty("--tools-height", element.offsetHeight + "px");
  });
  observer.observe(element);
  cleanup(() => observer.disconnect());
});

const props = withDefaults(defineProps<{
  kind?: "list" | "entry";
  testId?: string;
  settings?: () => void;
  settingsId?: string;
  footerHeight?: number;
}>(), {
  kind: "list"
});

const kindClass = `table-core-frame--${props.kind}`;
</script>
