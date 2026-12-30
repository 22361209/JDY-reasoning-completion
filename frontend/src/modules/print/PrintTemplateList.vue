<template>
  <StandardListPage class="pt-list" title="打印模板" :detail="false" :switchable="false"
    :left-tree="false" :busy="busy" :page="1" :pages="1">
    <template #filters>
      <div class="erp-settings-toolbar">
        <label class="erp-settings-field">单据类型
          <select v-model="type" data-testid="print-template-document-type" :disabled="busy">
            <option v-for="doc in types" :key="doc.documentType" :value="doc.documentType">{{ doc.documentTitle }}</option>
          </select>
        </label>
        <label class="erp-settings-field">适用角色
          <select v-model="role" :disabled="busy" data-testid="print-template-filter-role">
            <option value="*">全部角色</option><option value="">通用</option>
            <option v-for="r in roles" :key="r.code" :value="r.code">{{ r.label }}</option>
            <option v-if="inactive" :value="role" disabled>{{ roleLabel(roles,role) }}</option>
          </select>
        </label>
        <AppButton variant="secondary" :disabled="busy" @click="resetFilters">重置</AppButton>
        <span v-if="!busy && !builtin" role="status">缺少内置模板，暂时无法新建</span>
        <span v-else-if="rows.length" role="status">共 {{ rows.length }} 个模板</span>
        <AppButton :variant="target ? 'secondary' : 'create'" :disabled="busy || !builtin || inactive" @click="builtin && startName(builtin,true)">＋ 新建模板</AppButton>
      </div>
    </template>
    <form v-if="target" class="erp-settings-toolbar pt-name" @submit.prevent="submit">
      <span v-if="creating">适用角色 · {{ roleLabel(roles,scope) }}</span>
      <label class="erp-settings-field">{{ creating?'新模板名称':'重命名模板' }}<input ref="nameInput" v-model="name" maxlength="120" required /></label>
      <AppButton variant="secondary" type="button" @click="target=undefined">取消</AppButton>
      <AppButton variant="primary" type="submit" :disabled="busy || !name.trim() || (creating && inactive)">确定</AppButton>
    </form>
    <TableCore :loading="busy" test-id="print-template-grid" table-label="打印模板" layout-key="settings:print-templates"
      :columns="columns" :rows="rows" :row-key="row=>row.templateCode" :filter-value="cell" fill-width :min-width="780">
      <template #cell="{ row, column }">
        <template v-if="column.key==='name'">
          {{ cell(row,column) }} <span v-if="row.isDefault" class="pt-default">默认</span>
        </template>
        <template v-else-if="column.key==='state'">
          <StatusBadge v-if="state(row)" appearance="text" :status="row.enabled && !row.archived && !row.isBuiltin ? 'print.PUBLISHED' : state(row)" :label="state(row)" />
          <StatusBadge v-if="row.hasDraft" appearance="text" status="doc.DRAFT" />
        </template>
        <div v-else-if="column.key==='actions'" class="pt-links">
          <AppButton size="xs" variant="link" :disabled="busy" @click="emit('action','design',row)">{{ row.isBuiltin?'查看':'设计' }}</AppButton>
          <AppButton size="xs" variant="link" :disabled="busy || !canCopy(row)" @click="emit('action','clone',row)">复制</AppButton>
          <AppButton size="xs" variant="link" v-if="!row.isBuiltin" :disabled="busy || row.archived">
            <template #menu>
              <AppButton size="xs" variant="link" :disabled="busy" @click="startName(row,false)">重命名</AppButton>
              <AppButton size="xs" variant="link" :disabled="busy || !row.enabled || row.isDefault" @click="emit('action','default',row)">设默认</AppButton>
              <AppButton size="xs" variant="link" :disabled="busy" @click="emit('action','history',row)">查看历史</AppButton>
              <hr>
              <AppButton size="xs" variant="link" tone="danger" :disabled="busy" @click="emit('action','archive',row)">删除</AppButton>
            </template>
          </AppButton>
          <AppButton size="xs" variant="link" v-else :disabled="busy || !hasCommon" @click="emit('action','restore',row)">恢复通用默认</AppButton>
        </div>
        <template v-else>{{ cell(row,column) }}</template>
      </template>
      <template #overlay>
        <AppEmpty variant="table" v-if="!rows.length" class="query-empty">当前范围暂无模板</AppEmpty>
      </template>
    </TableCore>
  </StandardListPage>
</template>
<script setup lang="ts">
import StatusBadge from "../../components/ui/StatusBadge.vue"
import AppEmpty from "../../components/ui/AppEmpty.vue"
import {computed,ref,nextTick,watch} from "vue";
import type {PrintTemplateConfig as Template} from "../../services/documentApi";
import StandardListPage from "../../components/StandardListPage.vue";
import TableCore, { type TableCoreColumn } from "../../components/table/TableCore.vue";
import { roleLabel, type RoleChoice } from "./printRoles";
import {paperPresets} from "./printLayout";
const props=defineProps<{templates:Template[];types:Template[];roles:RoleChoice[] | null;busy:boolean}>();
const emit=defineEmits<{action:[action:string,template:Template,name?:string,scope?:string]}>();
const type=ref("sales-out"),role=ref("*");
const scope=computed(()=>role.value==="*" ? "" : role.value);
const inactive=computed(()=>!!scope.value && !props.roles?.some(item=>item.code===scope.value));
const columns: TableCoreColumn[] = [
  { key:"name", title:"模板名称", width:200, visibilityLocked:true },
  { key:"paper", title:"纸张规格 · mm", width:145 },
  { key:"role", title:"适用角色", width:130 },
  { key:"state", title:"版本状态", width:130 },
  { key:"actions", title:"操作", width:175, minWidth:175, filterable:false, visibilityLocked:true }
];
function canCopy(row:Template) {
  return !row.roleCode || props.roles?.some(item=>item.code===row.roleCode);
}
function state(row:Template & { archived?: boolean }) {
  if (row.archived) return "已归档";
  if (row.isBuiltin) return "只读";
  if (row.enabled) return row.publishedRevisionNo ? "已发布 V"+row.publishedRevisionNo : "已发布 · 旧版";
  return row.hasDraft ? "" : "未启用";
}
function cell(row:Template, column:TableCoreColumn) {
  switch (column.key) {
    case "name": return row.isBuiltin ? "系统内置标准版" : row.templateName;
    case "paper": return paper(row);
    case "role": return roleLabel(props.roles,row.roleCode);
    case "state": return state(row)+(row.hasDraft ? " 草稿" : "");
    default: return "";
  }
}
const target=ref<Template>(),creating=ref(false),name=ref(""),nameInput=ref<HTMLInputElement>();
watch([type,role,()=>props.templates],()=>{target.value=undefined;});
function startName(row:Template,create:boolean) {
  target.value=row;
  creating.value=create;
  name.value=create?row.documentTitle+" 自定义版":row.templateName;
  void nextTick(()=>nameInput.value?.select());
}
function submit(){
  if(!target.value || !name.value.trim() || props.busy || (creating.value && inactive.value)) return;
  emit("action",creating.value?"new":"rename",target.value,name.value.trim(),scope.value);
  target.value=undefined;
}
function resetFilters() {
  const available = props.types.filter(t => props.templates.some(item => item.documentType === t.documentType && item.isBuiltin));
  type.value = available.find(t => t.documentType === "sales-out")?.documentType
    ?? available[0]?.documentType ?? props.types[0]?.documentType ?? "";
  role.value = "*";
}
// Choose an actual clone source when the account does not offer the default bill type.
watch(() => props.types, types => {
  if (types.length && !types.some(t => t.documentType === type.value)) resetFilters();
}, { immediate:true });
watch(() => props.templates, (items, previous) => {
  if (!previous.length && items.length && !items.some(t => t.documentType===type.value && t.isBuiltin)) resetFilters();
});
const all=computed(()=>props.templates.filter(t=>t.documentType===type.value));
const rows=computed(()=>all.value.filter(t=>role.value==="*" || (t.roleCode||"")===role.value));
const builtin=computed(()=>all.value.find(t=>t.isBuiltin));
const hasCommon=computed(()=>all.value.some(t=>!t.isBuiltin && t.enabled && !t.roleCode && t.isDefault));
function paper(t:Template) {
  const p=t.editLayout?.page;
  if(p && "widthMm" in p) return p.widthMm+" × "+p.heightMm;
  const size=p?.size || t.paperSize;
  const pair=[...paperPresets[size==="A5"?"A5":"A4"]];
  if((p?.orientation||t.pageOrientation)==="LANDSCAPE") pair.reverse();
  return size+" · "+pair.join(" × ");
}
</script>
