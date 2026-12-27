<template>
  <div class="print-template-page" :class="{ designing }">
    <h2 v-if="!designing" class="semantic-title">打印模板</h2>
    <section v-else class="print-template-head">
      <div>
        <h2>{{ title }} · 版式设计</h2>
      </div>
      <div class="print-template-head__actions pt-bar">
        <button :disabled="busy" @click="back">返回列表</button>
        <slot name="actions" />
      </div>
    </section>
    <FeedbackToast :message="message" data-testid="print-template-message" />
    <PrintTemplateList v-show="!designing" v-bind="{templates,types,roles,busy}" @action="(a,t,n,r)=>emit('action',a,t,n,r)" />
    <slot v-if="designing" />
  </div>
</template>
<script setup lang="ts">
import FeedbackToast from "../../components/FeedbackToast.vue";
import type {PrintTemplateConfig as Template} from "../../services/documentApi";
import PrintTemplateList from "./PrintTemplateList.vue";
import "./printControls.css";
const props=defineProps<{templates:Template[];types:Template[];roles:string[];busy:boolean;dirty:boolean;designing:boolean;title:string;message:string}>();
const emit=defineEmits<{action:[action:string,template:Template,name?:string,scope?:string];back:[]}>();
function back(){
  if(!props.dirty || confirm("有未保存的修改，确定放弃并返回列表？")) emit("back");
}
</script>
