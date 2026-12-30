<script setup lang="ts">
import AppLoading from "../../components/ui/AppLoading.vue"
import AppSearchTagInput from "../../components/ui/AppSearchTagInput.vue"
import AppSearchEmpty from "../../components/ui/AppSearchEmpty.vue"
import { computed, reactive, ref, watch } from 'vue'
import ShipmentDialog from './ShipmentDialog.vue'
import type { Options } from './shipmentPhotoApi'

const searchBox = ref<InstanceType<typeof AppSearchTagInput>>()
const props = defineProps<{ options?:Options; writing:boolean; reading:boolean; error:string; active:boolean }>()
const emit = defineEmits<{ close:[]; search:[string[]]; create:[object] }>()
const q = ref<string[]>([])
const kind = ref('独立批次')
const selected = ref('')
const fields = reactive({ batch:'', partNo:'', product:'', packing:'', marking:'', containers:'', extraItem:'', extraLoad:'' })
watch(kind, () => { selected.value = '' })
const standalone = computed(() => kind.value === '独立批次')
const choices = computed(() => standalone.value ? props.options?.customers : props.options?.orders.filter(o => o.kind === kind.value))
const split = (value:string) => value.split(/[，,]/).map(v => v.trim()).filter(Boolean)
function submit() {
  if (props.writing || props.reading) return
  const source = choices.value?.find(o => o.id === selected.value)
  if (!source) return
  emit('create', { ...fields, sourceType:kind.value,
    customerId:'customerId' in source ? source.customerId : source.id,
    sourceId:standalone.value ? undefined : source.id,
    containers:split(fields.containers), extraItem:split(fields.extraItem), extraLoad:split(fields.extraLoad) })
}
</script>
<template>
  <ShipmentDialog v-if="active" title="新建货照任务" :busy="writing" :error="error" @close="emit('close')">
    <form class="sp-bar" @submit.prevent="searchBox?.submit()">
      <select v-model="kind" aria-label="来源" :disabled="writing"><option>独立批次</option><option>订单</option><option>发货通知</option></select>
      <AppSearchTagInput ref="searchBox" v-model="q" :disabled="writing || reading" aria-label="查找客户或来源" placeholder="单号、客户名称或编码" @query="emit('search',q)" autofocus />
      <button class="uc-btn" :disabled="writing || reading"><AppLoading v-if="reading" label="查询中" /><template v-else>查找</template></button>
    </form>
    <AppSearchEmpty v-if="!reading && !error && !choices?.length" :terms="q" @clear="searchBox?.clear()" />
    <form @submit.prevent="submit">
      <fieldset class="sp-fields" :disabled="writing">
        <label>{{ standalone ? '客户' : '来源单' }}
          <select v-model="selected" required :disabled="reading">
            <option value="" disabled>请选择</option>
            <option v-for="o in choices" :key="o.id" :value="o.id">{{ o.code }} · {{ o.name }}{{ 'isNewCustomer' in o ? o.isNewCustomer ? ' · 新客户' : ' · 老客户' : '' }}</option>
          </select>
        </label>
        <template v-if="standalone">
          <label>出货批次<input v-model.trim="fields.batch" maxlength="120" required></label>
          <label>客户料号<input v-model.trim="fields.partNo" maxlength="120" required></label>
          <label>品名<input v-model.trim="fields.product" maxlength="120" required></label>
        </template>
        <label>集装箱号<input v-model="fields.containers" placeholder="多个用逗号分隔，留空按整票"></label>
        <label>包装要求<input v-model="fields.packing" maxlength="1000"></label>
        <label>激光打标要求<input v-model="fields.marking" maxlength="1000"></label>
        <label>单品追加必拍<input v-model="fields.extraItem" placeholder="多个用逗号分隔"></label>
        <label>整批追加必拍<input v-model="fields.extraLoad" placeholder="多个用逗号分隔"></label>
        <button class="uc-btn" data-kind="primary" :disabled="reading || writing || !choices?.some(o => o.id === selected)">创建任务</button>
      </fieldset>
    </form>
  </ShipmentDialog>
</template>
