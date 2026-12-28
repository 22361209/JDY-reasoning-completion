<template>
  <button type="button" class="wb-pin" :aria-pressed="pinned" :disabled="disabled"
    :aria-label="title" :title="title" @click.stop="$emit('toggle')">
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" stroke="currentColor"
      stroke-linejoin="round" stroke-width="1.7" :fill="pinned ? 'currentColor' : 'none'">
      <path d="m12 2 3 6.4 7 .9-5.1 5 1.3 7L12 18l-6.2 3.3 1.3-7-5.1-5 7-.9Z"/>
    </svg>
  </button>
</template>
<script setup lang="ts">
import { computed } from "vue";
const props = defineProps<{ label: string; pinned: boolean; disabled: boolean }>();
defineEmits<{ toggle: [] }>();
const title = computed(() => (props.pinned ? "取消钉选" : "钉入工作台") + " · " + props.label);
</script>
<style scoped>
.erp-shell button.wb-pin { display:grid; place-items:center; width:28px; height:28px; padding:0; color:var(--erp-color-text-muted); }
.erp-shell button.wb-pin[aria-pressed=true], .erp-shell button.wb-pin:hover { color:#104fa8; }
@media (hover:hover) {
  .entry-row:not(:hover, :focus-within) .wb-pin[aria-pressed=false] { opacity:0; }
}
</style>
