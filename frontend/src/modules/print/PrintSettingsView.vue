<template>
  <SettingsShell class="pt-settings">
    <DocumentCommandHeader v-if="designing" :title="title" :compact-title="false">
      <template #actions>
        <button class="erp-settings-button" :disabled="busy" @click="back">返回列表</button>
        <slot name="actions" />
      </template>
    </DocumentCommandHeader>
    <FeedbackToast :message="message" data-testid="print-template-message" />
    <PrintTemplateList v-show="!designing" v-bind="{templates,types,roles,busy}" @action="(a,t,n,r)=>emit('action',a,t,n,r)" />
    <slot v-if="designing" />
  </SettingsShell>
</template>
<script setup lang="ts">
import FeedbackToast from "../../components/FeedbackToast.vue";
import SettingsShell from "../../components/SettingsShell.vue";
import DocumentCommandHeader from "../../components/DocumentCommandHeader.vue";
import type { PrintTemplateConfig as Template } from "../../services/documentApi";
import type { RoleChoice } from "./printRoles";
import PrintTemplateList from "./PrintTemplateList.vue";
import "./printControls.css";
const props = defineProps<{
  templates: Template[]; types: Template[]; roles: RoleChoice[] | null;
  busy: boolean; dirty: boolean; designing: boolean; title: string; message: string
}>();
const emit = defineEmits<{ action: [action: string, template: Template, name?: string, scope?: string]; back: [] }>();
function back() {
  if (!props.busy && (!props.dirty || confirm("有未保存的修改，确定放弃并返回列表？"))) emit("back");
}
</script>
