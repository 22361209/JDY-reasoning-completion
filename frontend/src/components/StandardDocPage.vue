<script setup lang="ts">
import { appFeedback } from "./ui/useAppFeedback.ts";
import { isReadOnlyDocument } from "./actions/documentActionRules";
import ControlIcon from "./ui/ControlIcon.vue";
import { computed, inject, nextTick, onDeactivated, ref, watch, type ComputedRef } from "vue";
import { pushOverlay } from "../modules/workspace/overlayStack";
import DocumentCommandHeader from "./DocumentCommandHeader.vue";
import DocStamp from "../shared/ui-constitution/DocStamp.vue";
import RecordPager from "../shared/ui-constitution/RecordPager.vue";

const props = defineProps<{
  title: string; billNo?: string; subtitle?: string; showSubtitle?: boolean; statusLabel: string; statusClass: string; dirty: boolean;
}>();
const sequence = inject<ComputedRef<{ current:number; total:number; busy:boolean; go:(page:number)=>void }>>("recordSequence");
const full = ref(false);
const toggle = ref<Pick<HTMLButtonElement, "focus">>();
const tone = computed(() => /作废|红冲|禁用/.test(props.statusLabel) ? "danger"
  : /已审核|已完成|已下达/.test(props.statusLabel) ? "success"
  : /草稿|未审核|待审/.test(props.statusLabel) ? "pending" : "muted");
async function turn(page:number) {
  if (!sequence?.value.current || sequence.value.busy) return;
  if (props.dirty && !await appFeedback.confirm({ title: "确认操作", message: "当前单据尚未保存，切换后保留在原页签。继续翻单？", danger: true })) return;
  if (sequence.value.current && !sequence.value.busy) sequence.value.go(page);
}
function toggleFull() {
  full.value = !full.value;
  nextTick(() => toggle.value?.focus({preventScroll:true}));
}
watch(full,(active,_,cleanup)=>{
  if (active) cleanup(pushOverlay(toggleFull));
},{flush:"sync"});
function escape(event: KeyboardEvent) {
  if (!full.value || event.defaultPrevented || event.isComposing || event.repeat ||
      document.querySelector("dialog[open], .modal-mask, .column-filter-popover, .column-bulk-popover, .entry-date-popover, :popover-open:not([role=\"status\"])")) return;
  event.preventDefault();
  event.stopPropagation();
  toggleFull();
}
onDeactivated(() => { full.value = false; });
</script>

<template>
  <div class="business-page document-page standard-doc" :class="{ 'entry-full': full }" @keydown.esc="escape">
    <DocumentCommandHeader compact-title :title="title" :subtitle="subtitle" :show-subtitle="showSubtitle">
      <template #actions>
        <div class="document-identity">
          <strong :title="billNo">{{ billNo || "新单据" }}</strong>
          <DocStamp v-if="!full && statusLabel" :label="statusLabel === '未审核' ? '草稿' : statusLabel" :tone="tone" :class="statusClass" data-testid="document-status" />
          <span v-if="dirty" class="dirty-tip">未保存</span>
        </div>
        <slot name="actions" :audited="isReadOnlyDocument(statusLabel)" />
        <AppButton size="md" variant="link" ref="toggle" type="button" class="detail-toggle" :aria-pressed="full"
          :aria-label="full ? '退出全屏' : '明细全屏'" :title="full ? '退出全屏' : '明细全屏'"
          data-testid="entry-fullscreen" @click="toggleFull"><ControlIcon name="fullscreen" />
          <span class="doc-wide-label">{{ full ? "退出全屏" : "明细全屏" }}</span>
        </AppButton>
        <RecordPager v-if="!full" :current="sequence?.current || 0" :total="sequence?.total || 0"
          :busy="!sequence?.current || sequence.busy" @change="turn" />
      </template>
    </DocumentCommandHeader>
    <slot name="parent-lines" />
    <slot />
    <slot name="child-lines" />
  </div>
</template>
