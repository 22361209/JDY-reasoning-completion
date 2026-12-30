<script setup lang="ts">
import AppReferenceInput from "../../../components/ui/AppReferenceInput.vue";
import { computed, onBeforeUnmount, reactive, ref, watch } from "vue";
import KitDialog from "./KitDialog.vue";
import { addSupplier, cloneKit, kitContent, piecesPerKit, type Kit, type QuickCreate, type Part } from "./kitModel";

const props = defineProps<{ kit: Kit; access: QuickCreate; mode: "kit" | "product" | "supplier"; target?: Part }>();
const emit = defineEmits<{ close: []; saved: [kit: Kit, focus?: string] }>();
const title = { kit: "复制建套", product: "快速新建物料", supplier: "快速新建供应商" };
const product = reactive({ code: "", name: "", unit: "", position: "", perKit: "1" });
const supplier = reactive({ name: "", currency: "CNY", contact: "" });
const removed = ref(new Set<string>());
const error = ref(""), busy = ref(false);
const allowed = computed(() => props.mode === "supplier" ? props.access.canCreateSupplier
  && !!props.access.createSupplier && !!props.target && props.target.offers.length < 3
  : props.access.canCreateProduct && (props.mode === "kit" ? !!props.access.createKit : !!props.access.createProduct));
let active = true;
onBeforeUnmount(() => { active = false; });
watch([allowed, () => kitContent(props.kit, "edit"), () => props.target?.id, () => props.mode], () => {
  if (!active) return;
  active = false;
  emit("close");
}, { flush: "sync" });

async function save() {
  if (!active || !allowed.value || busy.value) return;
  busy.value = true;
  error.value = "";
  const kit = props.kit;
  let next: Kit, focus: string | undefined;
  try {
    if (props.mode === "supplier") {
      const target = props.target!;
      if (!supplier.name) throw new Error("请填写供应商名称");
      const saved = await props.access.createSupplier!({ ...supplier });
      const updated = addSupplier(target, saved);
      next = { ...kit, parts: kit.parts.map(p => p.id === target.id ? updated : p) };
      focus = target.id;
    } else {
      const { code, name } = product;
      if (!code || !name) throw new Error("请填写物料编码和物料名称");
      const temporary = "draft:" + code;
      if (props.mode === "kit") {
        const draft = cloneKit(kit, { id: temporary, code, name }, removed.value);
        const saved = await props.access.createKit!({ code, name, parts: draft.parts });
        next = cloneKit(kit, saved, removed.value);
      } else {
        if (!product.unit || kit.parts.some(p => p.code === code) || code === kit.code)
          throw new Error("请检查单位和物料编码");
        const part: Part = { ...product, id: temporary, enabled: true, audited: false, isKit: false, source: "purchased", offers: [] };
        piecesPerKit({ ...kit, parts: [...kit.parts, part] });
        const saved = await props.access.createProduct!({ ...product });
        next = { ...kit, parts: [...kit.parts, { ...part, ...saved }] };
        focus = saved.id;
      }
    }
    piecesPerKit(next);
    if (active && allowed.value) emit("saved", next, focus);
  } catch (e) {
    error.value = e instanceof Error ? e.message : "未能保存，请核对后重试";
  } finally { busy.value = false; }
}
</script>
<template>
  <KitDialog v-if="allowed" :title="title[mode]" :busy="busy" @close="emit('close')">
    <form @submit.stop.prevent="save">
      <fieldset :disabled="busy">
        <template v-if="mode === 'supplier'">
          <label>供应商名称<input v-model.trim="supplier.name" class="kit-field" required maxlength="200" /></label>
          <label>供应商编码<span>自动编码</span></label>
          <label>币种<select v-model="supplier.currency" class="kit-field">
            <option v-for="(name, code) in { CNY:'人民币', USD:'美元', EUR:'欧元', HKD:'港元', JPY:'日元', GBP:'英镑' }" :key="code" :value="code">{{ name }}</option>
          </select></label>
          <label>联系人<input v-model.trim="supplier.contact" class="kit-field" maxlength="80" /></label>
        </template>
        <template v-else>
          <label>物料编码<input v-model.trim="product.code" required maxlength="80" class="kit-field" /></label>
          <label>物料名称<input v-model.trim="product.name" required maxlength="200" class="kit-field" /></label>
          <template v-if="mode === 'product'">
            <label>单位<AppReferenceInput kind="unit" label="计量单位" v-model="product.unit" class="kit-field" required :disabled="busy" /></label>
            <label>安装位置<input v-model.trim="product.position" class="kit-field" required maxlength="120" /></label>
            <label>每套数量<input v-model.trim="product.perKit" class="kit-field" required inputmode="decimal" /></label>
          </template>
          <template v-else>
            <b>从 {{ kit.name }} 复制 · 勾选要删减的子件</b>
            <div class="remove-list">
              <label v-for="p in kit.parts" :key="p.id">
                <input type="checkbox" :value="p.id" v-model="removed" :disabled="p.source === 'carton'" />
                {{ p.code }}　{{ p.name }}　{{ p.position }}　× {{ p.perKit }}
              </label>
            </div>
          </template>
        </template>
      </fieldset>
      <div v-if="error" role="alert" class="kit-alert">{{ error }}</div>
      <footer class="kit-bar">
        <button class="uc-btn kit-end" type="button" :disabled="busy" @click="emit('close')">取消</button>
        <button class="uc-btn primary" data-kind="primary" :disabled="busy" type="submit">保存并回填</button>
      </footer>
    </form>
  </KitDialog>
</template>
<style scoped>
fieldset { border: 0; margin: 0; padding: 10px 16px; }
fieldset > label { display: grid; grid-template-columns: 94px minmax(0,1fr); align-items: center; height: 34px; }
.remove-list { margin-top: 6px; max-height: 38dvh; overflow: auto; }
.remove-list label { display:flex; align-items:center; gap: 8px; min-height: var(--uc-row); border-bottom: 1px solid var(--uc-border); }
</style>
