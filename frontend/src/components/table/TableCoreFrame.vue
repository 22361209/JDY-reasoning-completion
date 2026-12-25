<template>
  <div class="table-core-frame" :class="kindClass" :data-testid="testId">
    <slot name="tools" />
    <div v-if="settings" class="gear-anchor">
      <button type="button" title="列设置" aria-label="列设置" aria-haspopup="dialog"
        :data-testid="settingsId" @click="settings">⚙</button>
    </div>
    <slot />
  </div>
</template>

<script setup lang="ts">
const props = withDefaults(defineProps<{
  kind?: "list" | "entry";
  testId?: string;
  settings?: () => void;
  settingsId?: string;
}>(), {
  kind: "list"
});

const kindClass = `table-core-frame--${props.kind}`;
</script>
