<template>
  <section v-if="notice" class="capability-boundary form-message" role="note" :data-testid="`capability-boundary-${entryId}`">
    <span>{{ notice }}</span>
  </section>
</template>
<script setup lang="ts">
import { computed } from "vue";
import { entryNotice } from "../app/deliveryEntryPolicy";
const props = defineProps<{ entryId: string }>();
const notice = computed(() => entryNotice(props.entryId));
</script>
<style scoped>
.capability-boundary { display: flex; flex-wrap: wrap; gap: 4px 10px; padding: 10px 14px; margin: 0 0 12px; border: 1px solid #d8e1eb; border-radius: 6px; background: #f5f7fa; line-height: 1.6; }
</style>
