<template>
  <MasterDataFormDialog product :embedded="embedded" :busy="busy" :saving="saving"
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
  >
    <template #close><slot name="close" /></template>
  </MasterDataFormDialog>
</template>

<script setup lang="ts">
import type { MasterDataField } from "../types";
import MasterDataFormDialog from "../MasterDataFormDialog.vue";
import { productMasterFields } from "./fields";

import { computed } from "vue";
import { overrideAccess, maySetOverrides } from "./overrides";
import { useSessionStore } from "../../../stores/session";
const session = useSessionStore();
const fields = computed(() => overrideAccess(productMasterFields, maySetOverrides(session)));

defineProps<{
  open: boolean;
  embedded?: boolean;
  busy?: boolean;
  saving?: boolean;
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
