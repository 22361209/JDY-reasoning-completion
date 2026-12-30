<script setup lang="ts">
import { dialogDismiss } from "../../workspace/overlayStack";
import FeedbackToast from "../../../components/FeedbackToast.vue";
import { ref } from "vue";
import type { OrderForm } from "../../../app/documentModel";
import { clientUuid } from "../../../services/clientUuid";
import { useTransfer, useTransferDialog } from "./useTransfer";
import { receiptDifference } from "./plantTransferModel";
import type { Option } from "./transferApi";

const props=defineProps<{form:OrderForm}>();
const emit=defineEmits<{posted:[bill:string,version:string,status:"AUDITED"]}>();
const {attempt,run,current,api,error,busy,blocked}=useTransfer();
const dialog=ref<HTMLDialogElement>(), warehouses=ref<Option[]>([]);
const lines=ref<{label:string;limit:string;completionLineId:string;productId:string;sourceId:string;targetId:string;qty:string}[]>([]);
function close(){ if(!busy.value) visible.value=false; }
const dismiss=dialogDismiss(close,()=>busy.value,()=>lines.value.some(line=>!!(line.targetId||line.qty)));
const visible=useTransferDialog(dialog,dismiss.close);
let command="",requestId="";
function open() {
  lines.value=[];
  visible.value=true;
  void run(async()=>{
    const data=await api.options();
    if(!current())return;
    warehouses.value=data.warehouses;
    lines.value=props.form.lines.flatMap((line,i)=>{
      const sourceId=data.warehouses.find(w=>w.code===line.warehouseCode)?.id;
      if(!line.lineId || !line.productId || !sourceId || Number(line.qty)<=0) return [];
      return [{label:`第 ${i+1} 行 · ${line.productCode} · ${line.warehouseCode}`,limit:String(line.qty),
        completionLineId:line.lineId,productId:line.productId,sourceId,targetId:"",qty:""}];
    });
    if(!lines.value.length) throw new Error("未找到可直送的已保存合格行，请重读单据");
  });
}
function post() {
  void run(async()=>{
    const directLines=lines.value.filter(l=>l.targetId||l.qty).map(({label,limit,...leg})=>{
      if(!leg.targetId || leg.targetId===leg.sourceId || "error" in receiptDifference(limit,leg.qty))
        throw new Error(label+" 请选异仓并填写不超过合格入库量的直发量");
      return leg;
    });
    const {billNo,documentId,version,redSourceBillNo,status}=props.form;
    if(!directLines.length || redSourceBillNo || status!=="DRAFT" || version==null) throw new Error("请选择正向草稿的直送行");
    const body={directLines,expectedVersion:version,documentId};
    if(command!==JSON.stringify(body)){command=JSON.stringify(body);requestId=clientUuid();}
    const result=await api.direct(billNo,{...body,requestId});
    if(!current()) return;
    if(result.billNo!==billNo || result.status!=="AUDITED" || result.version==null)
      throw new Error("请核对完工单审核回执");
    visible.value=false;
    emit("posted",billNo,String(result.version),result.status);
  });
}
</script>
<template>
  <button type="button" :disabled="busy||blocked" @click="open">审核并直送下厂区</button>
  <dialog ref="dialog" aria-label="审核并直送下厂区" @cancel.prevent>
    <ModalClose :disabled="busy" @close="dismiss.close" />
    <h2>审核并直送下厂区</h2>
    <p>仅填写需要发运的行。审核后先进入在途，签收后才增加目标仓库存。</p>
    <FeedbackToast :message="error" :attempt="attempt" :persistent="blocked" />
    <fieldset v-if="!blocked" :disabled="busy">
      <div v-for="line in lines" :key="line.completionLineId">
        <b>{{line.label}} · 合格 {{line.limit}}</b>
        <select v-model="line.targetId" aria-label="直送目标仓">
          <option value="">不直送</option>
          <option v-for="w in warehouses.filter(w=>w.id!==line.sourceId)" :key="w.id" :value="w.id">{{w.name}}</option>
        </select>
        <input v-model="line.qty" aria-label="直发量" placeholder="直发量" inputmode="decimal">
      </div>
    </fieldset>
    <button type="button" :disabled="busy" @click="dismiss.close">取消</button>
    <button type="button" :disabled="busy||blocked||!lines.length" class="post primary-action" @click="post">确认审核并发运</button>
  </dialog>
</template>
<style scoped>
dialog{padding:24px;border:0;border-radius:8px;max-width:94vw;color:#163050}
dialog::backdrop{background:#112c4859}
fieldset{padding:0;border:none}
fieldset div{display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin-bottom:14px}
button,select,input{color:#134c89;background:white;border:1px solid #859ebc;border-radius:4px;padding:7px 12px}
.post{margin-left:12px}
.post:enabled,button.post:enabled:hover{background:var(--uc-primary);color:white}
input::placeholder { color:#4b5c70; opacity:1; }
</style>
