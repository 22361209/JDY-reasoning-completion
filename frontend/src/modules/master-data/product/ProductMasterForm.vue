<template>
  <MasterDataFormDialog
    :open="open"
    :editing="editing"
    :title="title"
    :fields="fields"
    :form="form"
    :error="error"
    @close="emit('close')"
    @save="emit('save')"
    @file-input="(field, event) => emit('fileInput', field, event)"
    @update-field="(name, value) => emit('updateField', name, value)"
  />
</template>

<script setup lang="ts">
import type { MasterDataField } from "../types";
import MasterDataFormDialog from "../MasterDataFormDialog.vue";
import { productMasterFields } from "./fields";

import { computed } from "vue";
import { overrideAccess } from "./overrides";
import { useSessionStore } from "../../../stores/session";
const session = useSessionStore();
const fields = computed(() => overrideAccess(productMasterFields, session.hasPermission("master.data.manage")
  && (session.isPlatformAdmin.value || session.userRoleCode.value === "ADMIN")));

defineProps<{
  open: boolean;
  editing: boolean;
  title: string;
  form: Record<string, string>;
  error: string;
}>();

const emit = defineEmits<{
  close: [];
  save: [];
  fileInput: [field: MasterDataField, event: Event];
  updateField: [name: string, value: string];
}>();
</script>
