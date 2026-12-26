<template>
  <div class="table-core-frame" :class="kindClass" :data-testid="testId">
    <div v-if="$slots.tools" ref="toolbar" class="grid-tools">
      <slot name="tools" />
    </div>
    <div class="table-viewport" :class="{ 'with-settings': settings }">
      <slot />
      <div v-if="settings" class="gear-anchor">
        <button type="button" title="列设置" aria-label="列设置" aria-haspopup="dialog"
          :data-testid="settingsId" @click="($event.currentTarget as HTMLButtonElement).focus(); settings()">
          <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
            <path d="M10 2h4l.5 2.5 2 .8 2.1-1.4 2.8 2.8-1.4 2.1.8 2 2.2.5v3.4l-2.2.5-.8 2 1.4 2.1-2.8 2.8-2.1-1.4-2 .8L14 24h-4l-.5-2.5-2-.8-2.1 1.4-2.8-2.8L4 17.2l-.8-2-2.2-.5v-3.4l2.2-.5.8-2-1.4-2.1 2.8-2.8 2.1 1.4 2-.8Z" transform="translate(1.2 .3) scale(.9)" />
            <circle cx="12" cy="12" r="3.5" />
          </svg>
        </button>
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
