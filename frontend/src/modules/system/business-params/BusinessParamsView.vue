<script setup lang="ts">
import { PERMISSIONS } from "../../../shared/standards/permissions/permissionCatalog.generated.ts"
import { permissionReason } from "../../../shared/standards/permissions/permissionReason.ts"
import { appFeedback } from "../../../components/ui/useAppFeedback.ts";
import SettingsShell from "../../../components/SettingsShell.vue";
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

const zones = [
  ["Asia/Shanghai", "中国标准时间 · Asia/Shanghai (UTC+8)"], ["Asia/Tokyo", "东京"],
  ["Asia/Bangkok", "曼谷"], ["Asia/Kolkata", "印度"], ["Asia/Dubai", "迪拜"],
  ["Europe/Berlin", "柏林"], ["Europe/London", "伦敦"], ["America/New_York", "纽约"],
  ["America/Los_Angeles", "洛杉矶"], ["America/Mexico_City", "墨西哥城"],
  ["America/Sao_Paulo", "圣保罗"], ["UTC", "协调世界时 · UTC"]
];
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

async function beforeLeave() {
  return !busy.value && (!dirty.value || await appFeedback.confirm({ title: "确认操作", message: "业务参数尚未保存，确定放弃修改并离开？", danger: true }));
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
  <SettingsShell>
  <form class="business-params" @submit.prevent="submit">
    <DocumentCommandHeader class="settings-command" title="业务参数">
      <template #actions>
        <span class="settings-caption">当前账套 · 版本 {{ draft.version }}{{ !canManage ? ' · 只读（无编辑权限）' : dirty ? ' · 未保存' : '' }}</span>
        <AppButton variant="secondary" type="button" popovertarget="BusinessParamsView-help">说明</AppButton>
        <div popover id="BusinessParamsView-help" class="inline-help">仅影响当前账套后续保存和审核的单据，已审核记录保持原样。仅账套或平台管理员可修改。</div>
        <AppButton variant="secondary" type="button" :disabled="busy || (!dirty && !stale)" @click="reset">
          {{ stale ? '载入最新版本' : '重置' }}
        </AppButton>
        <AppButton variant="primary" type="submit" :disabled="!saveable" :disabled-reason="!canManage ? permissionReason(PERMISSIONS.SYSTEM_BUSINESS_PARAMS_MANAGE) + '（仅管理员）' : '请先修改参数并检查输入'">{{ busy ? '保存中…' : '保存' }}</AppButton>
      </template>
    </DocumentCommandHeader>
    <FeedbackToast :persistent="stale" :message="stale ? '参数已有新版本。请核对修改后载入最新版本，这会放弃本页草稿。' : error" />

    <div class="settings-scroll erp-settings-fields">
    <section class="zone">
      <label for="business-zone">账套默认时区</label>
      <select id="business-zone" v-model="draft.defaultTimeZone" :disabled="!editable">
        <option v-if="!zones.some(([id]) => id === draft.defaultTimeZone)" :value="draft.defaultTimeZone">{{ draft.defaultTimeZone }}</option>
        <option v-for="[id, name] in zones" :key="id" :value="id">{{ name }}</option>
      </select>
    </section>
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
    </div>
  </form>
  </SettingsShell>
</template>

<style scoped>
.business-params { display:flex; flex-direction:column; min-height:0; }
.zone { flex-flow:row wrap; align-items:center; gap:16px; color:#253950; font-weight:600; }
.zone select { max-width:100%; height:32px; padding:0 10px; border:1px solid #899bae; border-radius:4px; color:#20374d; background:white; }
.domains { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,365px),1fr)); }
section { display:flex; flex-direction:column; gap:8px; padding:12px 16px; border-bottom:1px solid #dfe6ed; }
.domains section + section { border-left:1px solid #dfe6ed; }
h3 { margin:0; font-size:13px; }
p { margin:6px 0; color:#465970; }
fieldset { flex:1; min-width:0; border:0; padding:0; margin:0; }
.row, ul { display:flex; flex-wrap:wrap; gap:8px 16px; margin:8px 0; }
.row label { display:grid; flex:1 1 135px; }
input[inputmode] { width:100%; }
.preview { margin-top:auto; border-top:1px solid #e7edf3; padding-top:10px; }
output { color:#174dbd; font-weight:600; }
ul { margin:0; padding-left:18px; gap:6px 32px; }
.rules h3, [role=alert] { color:#a12821; }
.direct { flex-direction:row; align-items:center; flex-wrap:wrap; gap:10px 24px; }
</style>
