<template>
  <div v-if="open" class="modal-mask column-settings-mask" @click.self="emit('cancel')" :data-testid="dialogTestId">
    <div ref="panel" tabindex="-1" class="dialog column-dialog" role="dialog" aria-modal="true" :aria-label="title || '列设置'">
      <ModalClose @close="emit('cancel')" />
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
        <template #cancel><AppButton variant="secondary" @click="emit('cancel')">取消</AppButton></template>
        <template #confirm><AppButton variant="primary" :disabled="missingCode(columns) || !columns.some(c => c.configurable !== false && c.visible)" :data-testid="okTestId" @click="emit('confirm')">确定</AppButton></template>
      </DialogFooter>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from "vue";
import { modalLayer } from "../../modules/workspace/overlayStack";
const panel = ref<HTMLElement>();
watch(panel, (element, _, cleanup) => {
  if (!element) return;
  cleanup(modalLayer(element, () => emit("cancel")));
  element.focus({preventScroll:true});
}, { flush: "post" });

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

withDefaults(defineProps<{
  open: boolean;
  allowFixed?: boolean;
  title?: string;
  columns: ColumnSettingItem[];
  dialogTestId: string;
  okTestId: string;
}>(), { allowFixed: true });

const emit = defineEmits<{
  cancel: [];
  reset: [];
  confirm: [];
}>();
</script>
