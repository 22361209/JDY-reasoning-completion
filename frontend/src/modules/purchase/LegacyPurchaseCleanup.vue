<template>
  <button type="button" @click="open">历史采购清理</button>
  <dialog ref="panel" aria-label="历史采购清理" @close="reset">
    <header><h2>历史采购清理 · {{ account }}</h2><button type="button" :disabled="busy" @click="panel?.close()">关闭</button></header>
    <p>先处理没有收货记录的旧订单，再退役无活动订单的计划。作废后保留来源记录。</p>
    <p role="status">{{ message }}</p>
    <template v-if="!target">
      <table>
        <thead><tr><th>单据</th><th>原状态</th><th>来源核查</th><th>未结数量</th><th>下游单据</th><th>操作</th></tr></thead>
        <tbody><tr v-for="row in rows" :key="row.id">
          <td>{{ row.billNo }}</td><td>{{ row.status === "AUDITED" ? "已审核" : "草稿" }}</td>
          <td>{{ row.issue }}</td><td>{{ row.remaining }}</td><td>{{ row.downstream || "无" }}</td>
          <td><button type="button" :disabled="busy || !!row.downstream" @click="target=row">
            {{ row.kind === "PLAN" ? "预览退役" : "预览作废" }}
          </button></td>
        </tr></tbody>
      </table>
      <button type="button" :disabled="busy || page === 1" @click="load(page-1)">上一页</button>
      第 {{ page }} 页
      <button type="button" :disabled="busy || rows.length < 30" @click="load(page+1)">下一页</button>
    </template>
    <form v-else @submit.prevent="submit">
      <h3>{{ target.billNo }} · 版本 {{ target.version }}</h3>
      <p>{{ target.issue }}，未结数量 {{ target.remaining }}。{{ target.kind === "PLAN" ? "将退役计划并重算请购占用。" : "将作废此订单，保留原始关联。" }}</p>
      <label>处理原因<input required maxlength="500" v-model.trim="reason"></label>
      <label>当前密码<input required type="password" autocomplete="current-password" v-model="password"></label>
      <button type="button" :disabled="busy" @click="reset">取消</button>
      <button :disabled="busy || !reason || !password">确认处理该单</button>
    </form>
  </dialog>
</template>
<script setup lang="ts">
import { ref } from "vue";
defineProps<{account:string}>();
type Item = {kind:"ORDER"|"PLAN";id:string;billNo:string;status:string;version:number;issue:string;
  remaining:number;downstream?:string;digest:string};
const panel=ref<HTMLDialogElement>();
const rows=ref<Item[]>([]);
const target=ref<Item>();
const reason=ref("");
const password=ref("");
const page=ref(1);
const message=ref("");
const busy=ref(false);
function reset() {
  target.value=undefined;
  password.value="";
  reason.value="";
}
function open() {
  panel.value?.showModal();
  void load(1);
}
async function load(index:number) {
  busy.value=true;
  rows.value=[];
  message.value="";
  try {
    const response=await fetch("/api/purchase-legacy?page="+index);
    if (!response.ok) { message.value="无法读取历史采购，请核对权限。"; return; }
    rows.value=await response.json();
    page.value=index;
    if (!rows.value.length) message.value="本页没有待处理单据。";
  } catch { message.value="读取失败，请重试。"; }
  finally { busy.value=false; }
}
async function submit() {
  if (busy.value || !target.value) return;
  const {id,version,kind,digest,billNo}=target.value;
  busy.value=true;
  try {
    const response=await fetch("/api/purchase-legacy/cleanup",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({id,kind,digest,expectedVersion:version,reason:reason.value,password:password.value})});
    if (!response.ok) { message.value=(await response.json()).message || "处理失败，请刷新预览。"; return; }
    reset();
    await load(page.value);
    message.value=billNo+" 已处理。";
  } catch { message.value="请求结果未知，请重新盘点。"; }
  finally { password.value=""; busy.value=false; }
}
</script>
<style scoped>
dialog { width:min(900px,90vw); max-height:85vh; padding:24px; border:1px solid #cad5de }
header { display:flex; align-items:center; justify-content:space-between }
table { width:100%; border-collapse:collapse }
td,th { padding:10px; border-bottom:1px solid #dce3ea; text-align:left }
label { display:block; margin:12px 0 }
input,button { margin:6px; padding:6px 10px }
</style>
