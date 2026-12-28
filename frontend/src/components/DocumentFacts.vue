<script setup lang="ts">
import { useSessionStore } from "../stores/session";
defineProps<{ billNo?: string; maker?: string; count?: number; date?: string }>();
const session=useSessionStore();
</script>
<template>
  <label v-if="date!==undefined" data-field="billDate"><span>单据日期</span><input readonly :value="billNo ? date : session.accountToday.value" /></label>
  <label data-field="createdByName"><span>制单人员</span><input readonly :value="billNo ? maker || '历史未留存' : session.userName.value" /></label>
  <slot />
  <label data-field="printCount"><span>打印次数</span><input readonly :value="billNo ? count ?? 0 : 0" /></label>
</template>
