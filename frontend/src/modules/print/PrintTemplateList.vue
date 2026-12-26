<template>
  <div class="pt-list">
    <div class="pt-bar">
      <label>单据类型 <select v-model="type" data-testid="print-template-document-type" :disabled="busy">
        <option v-for="doc in types" :key="doc.documentType" :value="doc.documentType">{{ doc.documentTitle }}</option>
      </select></label>
      <label>适用角色 <select v-model="role" :disabled="busy"><option value="*">全部角色</option><option value="">通用</option>
        <option v-for="r in roles" :key="r">{{ r }}</option>
      </select></label>
      <button class="uc-btn" data-kind="create" :disabled="busy || !builtin" @click="builtin && startName(builtin,true)">＋ 新建模板</button>
      <span>共 {{ rows.length }} 个模板</span>
    </div>
    <form v-if="target" class="pt-bar pt-name" @submit.prevent="submit">
      <span v-if="creating">适用角色 · {{ role==="*"||!role?"通用":role }}</span>
      <label>{{ creating?'新模板名称':'重命名模板' }}<input ref="nameInput" v-model="name" maxlength="120" required /></label>
      <button type="button" @click="target=undefined">取消</button>
      <button class="primary-action" :disabled="busy || !name.trim()">确定</button>
    </form>
    <table>
      <colgroup><col style="width:20%" /><col style="width:15%" /><col style="width:12%" /><col style="width:17%" /><col /></colgroup>
      <thead><tr><th>模板名称</th><th>纸张规格 · mm</th><th>适用角色</th><th>版本状态</th><th>操作</th></tr></thead>
      <tbody>
        <tr v-for="row in rows" :key="row.templateCode">
          <td><strong>{{ row.isBuiltin?'系统内置标准版':row.templateName }}</strong> <em v-if="row.isDefault">默认</em></td>
          <td>{{ paper(row) }}</td><td>{{ row.roleCode || '通用' }}</td>
          <td>{{ row.isBuiltin?'只读':row.enabled?(row.publishedRevisionNo?'已发布 V'+row.publishedRevisionNo:'已发布 · 旧版'):'' }} {{ row.hasDraft?'草稿':'' }}</td>
          <td><div class="pt-bar">
            <button :disabled="busy" @click="emit('action','design',row)">{{ row.isBuiltin?'查看版式':'进入设计' }}</button>
            <button :disabled="busy" @click="emit('action','clone',row)">复制</button>
            <AppButton v-if="!row.isBuiltin">
              <template #menu>
                <button :disabled="busy" @click="startName(row,false)">重命名</button>
                <button :disabled="busy || !row.enabled || row.isDefault" @click="emit('action','default',row)">设默认</button>
                <button :disabled="busy" @click="emit('action','history',row)">查看历史</button>
                <hr>
                <button :disabled="busy" @click="emit('action','archive',row)">删除</button>
              </template>
            </AppButton>
            <button v-else :disabled="busy || !hasCommon" @click="emit('action','restore',row)">恢复通用默认</button>
          </div></td>
        </tr>
      </tbody>
    </table>
    <p v-if="!rows.length">当前范围暂无模板，可新建或切换角色。</p>
  </div>
</template>
<script setup lang="ts">
import {computed,ref,nextTick,watch} from "vue";
import type {PrintTemplateConfig as Template} from "../../services/documentApi";
import {paperPresets} from "./printLayout";
const props=defineProps<{templates:Template[];types:Template[];roles:string[];busy:boolean}>();
const emit=defineEmits<{action:[action:string,template:Template,name?:string,scope?:string]}>();
const type=ref("sales-out"),role=ref("*");
const target=ref<Template>(),creating=ref(false),name=ref(""),nameInput=ref<HTMLInputElement>();
watch([type,role,()=>props.templates],()=>{target.value=undefined;});
function startName(row:Template,create:boolean) {
  target.value=row;
  creating.value=create;
  name.value=create?row.documentTitle+" 自定义版":row.templateName;
  void nextTick(()=>nameInput.value?.select());
}
function submit(){
  if(!target.value || !name.value.trim() || props.busy) return;
  emit("action",creating.value?"new":"rename",target.value,name.value.trim(),role.value==="*"?"":role.value);
  target.value=undefined;
}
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
