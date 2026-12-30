<template>
  <AppDialog v-if="open" class="dialog column-dialog" size="sm" custom-header title="列设置"
    :data-testid="dialogTestId" :dirty="JSON.stringify(columns) !== initial" @close="emit('cancel')" v-slot="{ close }">
      <h3>{{ title }}</h3>
      <p class="column-help">勾选显示的列。按住表头文字拖动换序，拖动列边缘调宽。</p>
      <div class="column-setting-list">
        <div v-for="column in columns" :key="column.key || column.field" class="column-setting-row">
          <label><input v-model="column.visible" type="checkbox" :disabled="column.configurable === false || column.visibilityLocked === true" /> {{ column.title || "勾选" }}</label>
          <select v-if="allowFixed !== false" v-model="column.fixed" :aria-label="column.title+'固定位置'" :disabled="column.configurable === false">
            <option value="">不固定</option>
            <option value="left">固定左侧</option>
            <option value="right">固定右侧</option>
          </select>
        </div>
      </div>
      <span v-if="missingCode(columns)" role="alert">至少保留一个编码列</span>
      <DialogFooter>
        <template #auxiliary><AppButton variant="secondary" @click="emit('reset')">恢复默认</AppButton></template>
        <template #cancel><AppButton variant="secondary" @click="close">取消</AppButton></template>
        <template #confirm><AppButton variant="primary" :disabled="missingCode(columns) || !columns.some(c => c.configurable !== false && c.visible)" :data-testid="okTestId" @click="emit('confirm')">确定</AppButton></template>
      </DialogFooter>
  </AppDialog>
</template>

<script setup lang="ts">
import AppDialog from "../ui/AppDialog.vue"
import { ref, watch } from "vue";
const initial = ref("")

function missingCode(columns: ColumnSettingItem[]) {
  const codes = columns.filter(c => ["productCode","partnerMaterialCode"].includes(c.key ?? c.field ?? ""));
  return codes.length === 2 && !codes.some(c => c.visible);
}

export interface ColumnSettingItem {
  key?: string;
  field?: string;
  title: string;
  visible: boolean;
  fixed?: "" | "left" | "right";
  configurable?: boolean;
  visibilityLocked?: boolean;
}

const props = withDefaults(defineProps<{
  open: boolean;
  allowFixed?: boolean;
  title?: string;
  columns: ColumnSettingItem[];
  dialogTestId: string;
  okTestId: string;
}>(), { allowFixed: true });

watch(() => props.open, open => {
  if (open) initial.value = JSON.stringify(props.columns)
}, { immediate: true, flush: "sync" })

const emit = defineEmits<{
  cancel: [];
  reset: [];
  confirm: [];
}>();
</script>
