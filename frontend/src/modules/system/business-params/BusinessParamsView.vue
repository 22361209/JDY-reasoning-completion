<script setup lang="ts">
import FeedbackToast from "../../../components/FeedbackToast.vue";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import DocumentCommandHeader from "../../../components/DocumentCommandHeader.vue";
import {
  canEdit, canSave, copyParams, DEFAULT_TOLERANCE, isDirty, PERMANENT_RULES, previewLimit,
  toleranceError, validationError, type BusinessParams
} from "./businessParamsModel";

const props = defineProps<{
  params: BusinessParams;
  canManage: boolean;
  busy?: boolean;
}>();
const emit = defineEmits<{
  save: [params: BusinessParams];
  dirtyChange: [dirty: boolean];
}>();

const cards = [
  { key: "purchase", title: "采购参数", toggle: "允许采购超收", source: "订单行数量", result: "最多可收" },
  { key: "production", title: "生产参数", toggle: "允许完工超产", source: "任务数量", result: "完工上限" }
] as const;
const sample = ref({ purchase: "100", production: "500" });
const override = ref("");
const saved = ref(copyParams(props.params));
const draft = ref(copyParams(saved.value));
const busy = computed(() => !!props.busy);
const dirty = computed(() => isDirty(draft.value, saved.value));
const stale = computed(() => draft.value.version !== props.params.version);
const editable = computed(() => canEdit(props.canManage, busy.value, draft.value, props.params));
const saveable = computed(() => canSave(props.canManage, busy.value, draft.value, props.params));
const error = computed(() => validationError(draft.value));
const previews = computed(() => ({
  purchase: previewLimit(sample.value.purchase, draft.value.purchase, override.value),
  production: previewLimit(sample.value.production, draft.value.production)
}));

function reset() {
  if (busy.value) return;
  saved.value = copyParams(props.params);
  draft.value = copyParams(saved.value);
}

function submit() {
  if (saveable.value) emit("save", copyParams(draft.value));
}

// The host returns the authoritative snapshot after saving. Retain conflicting edits until reset.
watch(() => props.params, next => {
  if (!dirty.value || !isDirty(draft.value, next)) {
    saved.value = copyParams(next);
    draft.value = copyParams(next);
  }
}, { deep: true });
watch(dirty, value => emit("dirtyChange", value), { flush: "sync" });

function beforeLeave() {
  return !busy.value && (!dirty.value || window.confirm("业务参数尚未保存，确定放弃修改并离开？"));
}
function beforeUnload(event: BeforeUnloadEvent) {
  if (!dirty.value && !busy.value) return;
  event.preventDefault();
  event.returnValue = true;
}
onMounted(() => window.addEventListener("beforeunload", beforeUnload));
onBeforeUnmount(() => window.removeEventListener("beforeunload", beforeUnload));
defineExpose({ beforeLeave });
</script>

<template>
  <form class="business-params" @submit.prevent="submit">
    <DocumentCommandHeader title="业务参数" :status-label="!canManage ? '只读' : dirty ? '未保存' : '当前账套'">
      <template #actions>
        <button type="button" popovertarget="BusinessParamsView-help">说明</button>
        <div popover id="BusinessParamsView-help" class="inline-help">仅影响当前账套后续保存和审核的单据，已审核记录保持原样。仅账套或平台管理员可修改。</div>
        <span>版本 {{ draft.version }}</span>
        <button type="button" :disabled="busy || (!dirty && !stale)" @click="reset">
          {{ stale ? '载入最新版本' : '重置' }}
        </button>
        <button type="submit" class="primary" :disabled="!saveable">{{ busy ? '保存中…' : '保存' }}</button>
      </template>
    </DocumentCommandHeader>
    <FeedbackToast :persistent="stale" :message="stale ? '参数已有新版本。请核对修改后载入最新版本，这会放弃本页草稿。' : error" />

    <div class="domains">
      <section v-for="card in cards" :key="card.key">
        <h3>{{ card.title }}</h3>
        <fieldset :disabled="!editable" :aria-label="card.title">
          <label><input v-model="draft[card.key].enabled" type="checkbox" />{{ card.toggle }}</label>
          <div class="row">
            <label>超量比例（%）<input v-model="draft[card.key].percent" inputmode="decimal" /></label>
            <label>固定件数（件）<input v-model="draft[card.key].pieces" inputmode="numeric" /></label>
          </div>
          <p>开启时按原数量乘比例与固定件数中的较大值计算超量。默认 {{ DEFAULT_TOLERANCE.percent }}% 和
            {{ DEFAULT_TOLERANCE.pieces }} 件。关闭时不能超过原数量。</p>
          <p v-if="card.key === 'production'">实际可完工数量还受净领料支持套数限制。合格品和报废品合计占用额度。</p>
        </fieldset>

        <div class="preview">
          <strong>单行预演</strong> · 仅供试算，不保存
          <div class="row">
            <label>{{ card.source }}（件）<input v-model="sample[card.key]" inputmode="decimal" /></label>
            <label v-if="card.key === 'purchase'">物料覆盖比例（%）
              <input v-model="override" inputmode="decimal" placeholder="留空继承账套" />
            </label>
          </div>
          <p v-if="card.key === 'purchase'">物料填 0% 时禁止超收，固定件数也不生效。</p>
          <output v-if="previews[card.key]">{{ card.result }} {{ previews[card.key]?.maximum }} 件（含超量 {{ previews[card.key]?.extra }} 件）</output>
          <p v-else role="alert">{{ toleranceError(draft[card.key]) || '原数量须大于 0，比例须在 0 至 100 之间，最多四位小数。' }}</p>
        </div>
      </section>
    </div>
    <section class="direct">
      <h3>采购入库来源</h3>
      <label><input v-model="draft.directPurchaseIn" type="checkbox" :disabled="!editable" />允许无采购订单直接入库</label>
      <span>关闭后，每一行都须关联可执行的采购订单。</span>
    </section>
    <section class="rules">
      <h3>永久红线</h3>
      <ul><li v-for="rule in PERMANENT_RULES" :key="rule">{{ rule }}</li></ul>
    </section>
  </form>
</template>

<style scoped>
.business-params { min-height: 0; flex: 1; overflow: auto; padding: 12px 16px; color: #24364a; background: #f5f7fa; }
.domains { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 370px), 1fr)); gap: 16px; }
section { display: flex; flex-direction: column; gap: 8px; background: white; border: 1px solid #d8e1eb; border-radius: 6px; padding: 14px 18px; }
h3 { margin: 0; font-size: 16px; }
p { margin: 10px 0; color: #526479; line-height: 1.6; }
fieldset { min-width: 0; border: 0; padding: 0; margin: 0; }
.row, ul { display: flex; flex-wrap: wrap; gap: 12px 24px; margin: 8px 0; }
.row label { display: grid; flex: 1 1 120px; gap: 6px; }
input[inputmode] { width: 100%; min-width: 0; box-sizing: border-box; padding: 7px; border: 1px solid #a8b8c8; border-radius: 4px; }
input[type=checkbox] { margin-right: 8px; }
.preview { margin-top: auto; background: #f0f6fc; padding: 14px; border-radius: 4px; }
output { color: #165997; font-weight: 600; }
.rules { margin-top: 16px; gap: 0; }
ul { margin-bottom: 0; padding-left: 18px; gap: 10px 36px; }
[role=alert] { color: #a12821; }
.direct { flex-direction:row; align-items:center; flex-wrap:wrap; gap:10px 24px; margin-top:12px; }
.direct span { color:#44586c; }
.business-params :deep(.document-command-actions) { display:flex; gap:10px; align-items:center; color:#394e64; }
.business-params .document-command-actions button { background:#fff; color:#163955; border:1px solid #8ba4bc; border-radius:4px; min-height:32px; padding:0 18px; }
.business-params .document-command-actions button:enabled:hover { background:#e3effb; }
.business-params .document-command-actions button.primary { color:white; background:#135fae; border-color:#135fae; }
.business-params .document-command-actions button.primary:enabled:hover { background:#104883; }
.business-params .document-command-actions button:disabled, .business-params input:disabled {
  color:#42556c; background:#edf1f6; border-color:#b5c4d4; opacity:1; cursor:not-allowed; }
.business-params input::placeholder { color:#556579; }
.business-params :deep(.status-stamp) { color:#18568b; background:#fff; }
</style>
