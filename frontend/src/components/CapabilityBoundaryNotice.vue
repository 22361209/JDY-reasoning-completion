<template>
  <section v-if="policy?.accessible && policy.notice" class="capability-boundary form-message" role="note" :data-testid="`capability-boundary-${entryId}`">
    <strong>{{ policy.label }}</strong>
    <span>{{ policy.notice }}</span>
    <span v-if="policy.exposure === 'hold'">当前保留有限试用，不代表正式发布。</span>
  </section>
</template>
<script setup lang="ts">
import { computed } from "vue";
import { deliveryPolicyForEntry } from "../app/deliveryEntryPolicy";
const props = defineProps<{ entryId: string }>();
const policy = computed(() => deliveryPolicyForEntry(props.entryId));
</script>
<style scoped>
.capability-boundary { display: flex; flex-wrap: wrap; gap: 4px 10px; padding: 10px 14px; margin: 0 0 12px; border: 1px solid #d8e1eb; border-radius: 6px; background: #f5f7fa; line-height: 1.6; }
.capability-boundary strong { color: #526277; }
</style>
