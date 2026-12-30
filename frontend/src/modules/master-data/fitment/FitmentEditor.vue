<template>
  <section class="fitment" data-testid="fitment">
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-if="!draft && !error">正在读取适配资料…</p>
    <template v-if="draft">
      <p v-if="!draft.enabled">物料已停用，仅可查看。</p>
      <p v-else-if="!manage">仅可查看适配资料。</p>
      <fieldset v-for="kind in kinds" :key="kind" :disabled="!editable">
        <header>{{ kind === 'vehicles' ? '适配车型' : 'OE 互换码' }}
          <AppButton size="xs" variant="link" v-if="editable && !draft[kind].length" type="button" :disabled="busy" @click="add(kind,-1)">新增一行</AppButton>
        </header>
        <TableCore :ref="element => registerGrid(kind,element)" fill-last class="master-grid" :test-id="'edit-'+kind" :columns="columns[kind]" :rows="draft[kind]"
          :row-key="(row,index)=>row.id || index" :filter-value="(row,col)=>col.key==='primary' ? (row.primary?'是':'否') : row[col.key]">
          <template #cell="{row,column,rowIndex:index}">
            <EntryRowActions v-if="column.key==='sequence'" :index="index" :can-add="editable && !busy" :can-remove="editable && !busy"
              @add="add(kind,index)" @remove="remove(kind,index)" />
            <input v-else-if="column.key==='primary'" type="radio" :name="kind" aria-label="设为主条" :disabled="!editable || busy"
              :checked="row.primary" @change="setPrimary(kind,row)" />
            <input v-else-if="column.key==='nameZh'" v-model="row.nameZh" aria-label="中文车型" maxlength="160" :disabled="!editable || busy" @input="search(row,'nameZh')" />
            <input v-else-if="column.key==='nameEn'" v-model="row.nameEn" aria-label="英文车型" maxlength="160" :disabled="!editable || busy" @input="search(row,'nameEn')" />
            <input v-else-if="column.key==='oeNo'" v-model="row.oeNo" aria-label="OE 号" maxlength="120" :disabled="!editable || busy" />
            <div v-else class="grid-actions">
              <input v-model="row.remark" aria-label="备注" maxlength="500" :disabled="!editable || busy" />
              <AppButton size="xs" variant="link" v-if="editable && kind === 'vehicles' && !row.modelId && row.nameZh && row.nameEn" :disabled="busy"
                @click="row.createModel = !row.createModel">{{ row.createModel ? '取消入库' : '存入字典' }}</AppButton>
            </div>
          </template>
          <template #overlay><AppEmpty variant="table" v-if="!draft[kind].length" class="query-empty">暂无记录</AppEmpty></template>
        </TableCore>
        <div class="suggestions" v-if="kind==='vehicles' && active && options.length">
          第 {{ draft.vehicles.indexOf(active)+1 }} 行候选
          <AppButton size="xs" variant="link" v-for="m in options" :key="m.id" :disabled="busy" @click="active && choose(active,m)">{{ m.nameZh }} · {{ m.nameEn }}</AppButton>
        </div>
      </fieldset>
      <footer>
        <button v-if="editable" class="uc-btn" :disabled="busy" @click="reset">撤销修改</button>
        <AppButton variant="primary" :disabled="busy || !editable" :disabled-reason="!manage ? permissionReason(PERMISSIONS.MASTER_FITMENT_MANAGE) : '物料已停用或正在处理'" @click="editable && !busy && save()">保存适配</AppButton>
      </footer>
    </template>
  </section>
</template>

<script setup lang="ts">
import { PERMISSIONS } from "../../../shared/standards/permissions/permissionCatalog.generated.ts"
import { permissionReason } from "../../../shared/standards/permissions/permissionReason.ts"
import AppEmpty from "../../../components/ui/AppEmpty.vue"
import { appFeedback } from "../../../components/ui/useAppFeedback.ts";
import TableCore from "../../../components/table/TableCore.vue";
import { masterColumns } from "../masterGrid";
import EntryRowActions from "../../../components/EntryRowActions.vue";
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { fitmentApi, type Fitment, type FitmentRow, type Model } from "../../../services/productFitmentApi";

const props = defineProps<{ account: string; product: string; manage: boolean }>();
const emit = defineEmits<{ saved: [version: number]; dirty: [value: boolean]; writing: [value: boolean] }>();
const controller = new AbortController();
const api = fitmentApi(props.account, props.product, controller.signal);
const grids = new Map<Kind, InstanceType<typeof TableCore>>();
function registerGrid(kind: Kind, element: unknown) {
  if (element) grids.set(kind, element as InstanceType<typeof TableCore>);
  else grids.delete(kind);
}
const kinds = ["vehicles", "oes"] as const;
type Kind = typeof kinds[number];
let baseline: Fitment;
const draft = ref<Fitment>();
watch(draft, value => emit("dirty", JSON.stringify(value) !== JSON.stringify(baseline)), { deep: true });
const editable = computed(() => draft.value?.enabled && props.manage);
const busy = ref(false);
const writing = ref(false);
watch(writing, value => emit("writing", value), { flush: "sync" });
defineExpose({busy: writing});
const columns = {
  vehicles: masterColumns(["sequence","序号",66],["primary","主条",80,"center"],["nameZh","中文车型",188],["nameEn","英文车型",188],["remark","备注",202]),
  oes: masterColumns(["sequence","序号",66],["primary","主条",80,"center"],["oeNo","OE 号",220],["remark","备注",204])
};
const error = ref("");
const active = ref<FitmentRow>();
let activeSide: "nameZh" | "nameEn" = "nameZh";
const options = ref<Model[]>([]);
let timer: number | undefined;
let serial = 0;

function cancel() {
  serial++;
  clearTimeout(timer);
  active.value = undefined;
  options.value = [];
}
onBeforeUnmount(() => { cancel(); controller.abort(); });

function reset() {
  cancel();
  draft.value = structuredClone(baseline);
  error.value = "";
}
api.load().then(data => {
  if (controller.signal.aborted) return;
  baseline = data;
  reset();
}).catch(() => { error.value = "无法读取适配资料，请重新打开。"; });

function add(kind: Kind, index: number) {
  cancel();
  const rows = draft.value![kind];
  grids.get(kind)?.clearFilters();
  rows.splice(index + 1, 0, { primary: !rows.length, sortNo: index + 1 });
  rows.forEach((row, i) => { row.sortNo = i; });
}
function setPrimary(kind: Kind, row: FitmentRow) {
  draft.value![kind].forEach(item => { item.primary = item === row; });
}
function remove(kind: Kind, index: number) {
  cancel();
  const rows = draft.value![kind];
  if (rows.splice(index, 1)[0].primary && rows.length) rows[0].primary = true;
}

const key = (s?: string) => (s || "").normalize("NFKC").trim().replace(/\s+/g, " ").toUpperCase();
function choose(row: FitmentRow, model: Model) {
  const other = activeSide === "nameZh" ? "nameEn" : "nameZh";
  if (key(row[other]) && key(row[other]) !== key(model[other])) {
    error.value = "已填译名不同，已保留原文。";
    return;
  }
  error.value = "";
  row.nameZh = model.nameZh;
  row.nameEn = model.nameEn;
  row.modelId = model.id;
  row.createModel = false;
  cancel();
}
function search(row: FitmentRow, side: "nameZh" | "nameEn") {
  cancel();
  row.modelId = undefined;
  row.createModel = false;
  const stamp = serial;
  timer = window.setTimeout(async () => {
    const q = key(row[side]);
    if (!q) return;
    try {
      const results = await api.suggest(q);
      if (stamp !== serial) return;
      activeSide = side;
      active.value = row;
      options.value = results;
      const exact = results.filter(m => key(m[side]) === q || m.aliases.includes(q));
      if (exact.length === 1 && results.length < 30) choose(row,exact[0]);
    } catch {
      if (stamp === serial) error.value = "暂时无法联想，可继续填写。";
    }
  },250);
}

async function confirmShared(sources: {code: string}[]) {
  const codes = [...new Set(sources.map(s => s.code))].join("、");
  return await appFeedback.confirm({ title: "确认操作", message: "以下物料也使用了本次 OE 号：" + codes + "。确认共用？" });
}

async function save(confirmation?: string): Promise<void> {
  if (!editable.value) return;
  error.value = "";
  cancel();
  busy.value = true;
  try {
    if (!confirmation) {
      const preview = await api.preview(draft.value!);
      if (controller.signal.aborted) return;
      if (preview.sources.length && !await confirmShared(preview.sources)) return;
      if (controller.signal.aborted) return;
      confirmation = preview.confirmation;
    }
    writing.value = true;
    const data = await api.save(draft.value!, confirmation);
    if (controller.signal.aborted) return;
    baseline = data;
    reset();
    emit("saved", data.version);
  } catch (cause) {
    if (controller.signal.aborted) return;
    const failure = cause as { sources?: {code: string}[]; confirmation?: string; message?: string };
    if (failure.sources && failure.confirmation) {
      if (await confirmShared(failure.sources) && !controller.signal.aborted) {
        await save(failure.confirmation);
      }
    } else error.value = failure.message || "保存失败，请刷新物料后重试。";
  } finally { writing.value = busy.value = false; }
}
</script>

<style scoped>
:where(.fitment fieldset) { margin:0; padding:0; border:0; min-width:0 }
.fitment header { display:flex; gap:10px; align-items:center; min-height:34px; font-weight:600 }
.fitment .master-grid { height:clamp(140px,26vh,290px) }
.fitment input:not([type=radio]) { width:100%; height:28px; box-sizing:border-box; border:0; font:inherit; background:none; color:inherit; opacity:1 }
.fitment input[type=radio] { width:16px; height:16px; margin:0; vertical-align:middle }
.suggestions { padding:6px; max-height:100px; overflow:auto }
</style>
