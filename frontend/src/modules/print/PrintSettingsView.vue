<template>
  <div class="print-template-page" :class="{ designing }">
    <section class="print-template-head">
      <div>
        <h2>{{ designing?title+' · 版式设计':'打印模板' }}</h2>
        <p>{{ designing?'保存为草稿后，发布即可应用到单据打印。':'按单据与角色管理打印版式。系统内置模板只读，复制后可自定义。' }}</p>
      </div>
      <div v-if="designing" class="print-template-head__actions pt-bar">
        <button :disabled="busy" @click="back">返回列表</button>
        <slot name="actions" />
      </div>
    </section>
    <p v-if="message" class="form-message" data-testid="print-template-message">{{ message }}</p>
    <PrintTemplateList v-show="!designing" v-bind="{templates,types,roles,busy}" @action="(a,t,n,r)=>emit('action',a,t,n,r)" />
    <slot v-if="designing" />
  </div>
</template>
<script setup lang="ts">
import type {PrintTemplateConfig as Template} from "../../services/documentApi";
import PrintTemplateList from "./PrintTemplateList.vue";
import "./printControls.css";
const props=defineProps<{templates:Template[];types:Template[];roles:string[];busy:boolean;dirty:boolean;designing:boolean;title:string;message:string}>();
const emit=defineEmits<{action:[action:string,template:Template,name?:string,scope?:string];back:[]}>();
function back(){
  if(!props.dirty || confirm("有未保存的修改，确定放弃并返回列表？")) emit("back");
}
</script>
