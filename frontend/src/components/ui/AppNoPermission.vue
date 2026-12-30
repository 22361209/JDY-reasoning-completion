<script setup lang="ts">
import AppButton from "./AppButton.vue"
import { permissionReason } from "../../shared/standards/permissions/permissionReason.ts"
import { useTabStore } from "../../stores/tabs"
const tabs = useTabStore()
defineProps<{ code?: string }>()
</script>
<template>
  <section class="erp-no-permission" role="status" data-testid="document-read-forbidden">
    <svg aria-hidden="true" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
      <rect x="4" y="10" width="16" height="12" rx="3" /><path d="M7 10V7a5 5 0 0 1 10 0v3M12 15v2" />
    </svg>
    <strong>暂时无法打开此页面</strong>
    <span>{{ code ? permissionReason(code) : '此入口尚未开放或当前账号没有读取权限，请联系管理员' }}</span>
    <AppButton variant="primary" size="lg" @click="tabs.activeTabId.value = 'home'">返回工作台</AppButton>
  </section>
</template>
<style>
:where(.erp-no-permission) {
  display: grid;
  place-items: center;
  align-content: center;
  gap: 14px;
  padding: 24px;
  text-align: center;
  color: #24384f;
  background: #fff;
  overflow-wrap: anywhere;
}
:where(.erp-no-permission button) { min-width: 44px; min-height: 44px; }
</style>
