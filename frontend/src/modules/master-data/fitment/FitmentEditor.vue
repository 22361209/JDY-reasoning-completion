<template>
  <section class="fitment" data-testid="fitment">
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-if="!draft && !error">正在读取适配资料…</p>
    <template v-if="draft">
      <p v-if="!draft.enabled">物料已停用，仅可查看。</p>
      <p v-else-if="!manage">仅可查看适配资料。</p>
      <fieldset v-for="kind in kinds" :key="kind" :disabled="!editable || busy">
        <legend>{{ kind === 'vehicles' ? '适配车型' : 'OE 互换码' }}</legend>
        <div class="scroll">
          <table>
            <thead><tr>
              <th class="sequence">序号</th><th class="short">主条</th>
              <template v-if="kind === 'vehicles'"><th>中文车型</th><th>英文车型</th></template>
              <th v-else>OE 号</th>
              <th>备注</th>
            </tr></thead>
            <tbody>
              <template v-for="(row,index) in draft[kind]" :key="row.id || index">
                <tr>
                  <td><EntryRowActions :index="index" :can-add="editable" :can-remove="editable"
                    @add="add(kind,index)" @remove="remove(kind,index)" /></td>
                  <td><input type="radio" :name="kind" aria-label="设为主条" :checked="row.primary" @change="setPrimary(kind,row)" /></td>
                  <template v-if="kind === 'vehicles'">
                    <td><input v-model="row.nameZh" aria-label="中文车型" maxlength="160" @input="search(row,'nameZh')" /></td>
                    <td><input v-model="row.nameEn" aria-label="英文车型" maxlength="160" @input="search(row,'nameEn')" /></td>
                  </template>
                  <td v-else><input v-model="row.oeNo" aria-label="OE 号" maxlength="120" /></td>
                  <td><input v-model="row.remark" aria-label="备注" maxlength="500" />
                    <button v-if="kind === 'vehicles' && !row.modelId && row.nameZh && row.nameEn"
                      @click="row.createModel = !row.createModel">{{ row.createModel ? '取消入库' : '存入字典' }}</button>
                  </td>
                </tr>
                <tr v-if="active === row && options.length">
                  <td colspan="5"><button v-for="m in options" :key="m.id" @click="choose(row,m)">{{ m.nameZh }} · {{ m.nameEn }}</button></td>
                </tr>
              </template>
              <tr v-if="!draft[kind].length"><td :colspan="kind === 'vehicles' ? 5 : 4">
                <button v-if="editable" type="button" @click="add(kind,-1)">新增一行</button>
                <span v-else>暂无记录</span>
              </td></tr>
            </tbody>
          </table>
        </div>
      </fieldset>
      <div v-if="editable">
        <button class="primary-action" :disabled="busy" @click="save()">保存适配</button>
        <button :disabled="busy" @click="reset">撤销修改</button>
      </div>
    </template>
  </section>
</template>

<script setup lang="ts">
import EntryRowActions from "../../../components/EntryRowActions.vue";
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { fitmentApi, type Fitment, type FitmentRow, type Model } from "../../../services/productFitmentApi";

const props = defineProps<{ account: string; product: string; manage: boolean }>();
const emit = defineEmits<{ saved: [version: number]; dirty: [value: boolean] }>();
const controller = new AbortController();
const api = fitmentApi(props.account, props.product, controller.signal);
const kinds = ["vehicles", "oes"] as const;
type Kind = typeof kinds[number];
let baseline: Fitment;
const draft = ref<Fitment>();
watch(draft, value => emit("dirty", JSON.stringify(value) !== JSON.stringify(baseline)), { deep: true });
const editable = computed(() => draft.value?.enabled && props.manage);
const busy = ref(false);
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

function confirmShared(sources: {code: string}[]) {
  const codes = [...new Set(sources.map(s => s.code))].join("、");
  return window.confirm("以下物料也使用了本次 OE 号：" + codes + "。确认共用？");
}

async function save(confirmation?: string): Promise<void> {
  error.value = "";
  cancel();
  busy.value = true;
  try {
    if (!confirmation) {
      const preview = await api.preview(draft.value!);
      if (controller.signal.aborted) return;
      if (preview.sources.length && !confirmShared(preview.sources)) return;
      confirmation = preview.confirmation;
    }
    const data = await api.save(draft.value!, confirmation);
    if (controller.signal.aborted) return;
    baseline = data;
    reset();
    emit("saved", data.version);
  } catch (cause) {
    if (controller.signal.aborted) return;
    const failure = cause as { sources?: {code: string}[]; confirmation?: string; message?: string };
    if (failure.sources && failure.confirmation) {
      if (confirmShared(failure.sources)) {
        await save(failure.confirmation);
      }
    } else error.value = failure.message || "保存失败，请刷新物料后重试。";
  } finally { busy.value = false; }
}
</script>

<style scoped>
.fitment { padding: 18px; color: #243952; }
fieldset { min-width: 0; margin: 0 0 20px; padding: 12px; border: 1px solid #dae3ee; border-radius: 6px; }
legend { font-weight: 600; padding: 0 6px; }
.scroll { overflow-x: auto; margin-bottom: 10px; }
table { width: 100%; min-width: 740px; table-layout: fixed; border-collapse: collapse; }
td, th { padding: 7px; border-bottom: 1px solid #e2eaf3; text-align: left; }
th { background: #f3f7fc; }
.short { width: 52px; }
.sequence { width: 58px; }
input:not([type=radio]) { width: 100%; box-sizing: border-box; height: 32px; border: 1px solid #cddaea; padding: 5px; }
button { margin-right: 6px; padding: 6px 10px; }
[role=alert] { color: #b73726; }
th.short:nth-child(2) { width:72px; }
td:has(input[type=radio]) { text-align:center; padding:0; }
td input[type=radio] { width:16px; height:16px; margin:0; vertical-align:middle; }
</style>
