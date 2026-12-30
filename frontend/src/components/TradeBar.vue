<script setup lang="ts">
import AppNumberInput from "./ui/AppNumberInput.vue"
import { formatNumber } from "../shared/ui-constitution/numberFormat";
import { computed } from "vue";
import { currencies } from "../services/partnerMaterialPriceApi";
import type { OrderForm } from "../app/documentModel";
import PartnerCandidateModal from "./PartnerCandidateModal.vue";
import { validRate, allocateFx, tradeAmounts } from "../app/tradeMath";
import { confirmCurrency, changeCurrency, lookup, sourceLocked } from "../app/trade";
const props=defineProps<{form:OrderForm; summary?:boolean; editable:boolean}>();
const emit=defineEmits<{dirty:[]}>();
const locked=computed(()=>!props.editable || Boolean(props.form.sourceOrderNo) || props.form.lines.some(sourceLocked));
const base=computed(()=>allocateFx(props.form.lines.map(l=>
  !props.editable && l.amount!=null && l.priceTaxTotal!=null
    ? {amount:l.amount,priceTaxTotal:l.priceTaxTotal}
    : tradeAmounts(l.qty,l.unitPrice,l.taxRate,l.taxIncluded)
),props.form.exchangeRate)?.header);
async function change(event:Event) {
  const input=event.target as HTMLSelectElement;
  const form=props.form;
  const currency = input.value;
  if (locked.value || !await confirmCurrency(form) || locked.value || form !== props.form) {
    input.value=form.currency ?? "";
    return;
  }
  changeCurrency(form,currency);
  form.lines.forEach(l=>void lookup(form,l));
  emit("dirty");
}
function rateInput(event:Event) {
  const value=(event.target as HTMLInputElement).value;
  props.form.exchangeRate=value;
  if (props.form.currency && validRate(value)) props.form.fxStatus=undefined;
  emit("dirty");
}
</script>
<template>
  <template v-if="summary">
    <strong v-if="form.fxStatus==='LEGACY_UNKNOWN'">汇率缺失，补齐前暂停退冲</strong>
    <span v-else-if="base">本位币参考 · 金额 {{ formatNumber(String(base.amount), 'amount') }}　税额 {{ formatNumber(String(base.taxAmount), 'amount') }}　含税金额 {{ formatNumber(String(base.priceTaxTotal), 'amount') }}</span>
  </template>
  <template v-else>
    <PartnerCandidateModal :form="form" />
    <label class="trade-currency">币种 <select data-testid="trade-currency" :value="form.currency || ''" :disabled="locked" @change="change"><option v-if="!form.currency" disabled value="">请选择</option><option v-for="c in currencies" :key="c">{{ c }}</option></select></label>
    <label class="trade-rate">汇率 <AppNumberInput :model-value="form.exchangeRate" :readonly="locked || form.currency==='CNY'" data-testid="exchange-rate" inputmode="decimal" placeholder="请输入正汇率" @input="rateInput" /></label>
    <strong v-if="form.fxStatus==='LEGACY_UNKNOWN'">汇率缺失，补齐前暂停退冲</strong>
  </template>
</template>
