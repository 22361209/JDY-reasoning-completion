<script setup lang="ts">
import {ref,inject,watch} from "vue"
import {modalLayer} from "../../workspace/overlayStack"
defineProps<{title:string;wide?:boolean}>()
const emit=defineEmits<{close:[]}>()
const panel=ref<HTMLElement>()
const visible=inject("costVisible",ref(true))
watch([panel,visible],([element,shown],_,cleanup)=>{
  if(element && shown)cleanup(modalLayer(element,()=>emit("close")))
},{flush:"post"})
</script>
<template>
<Teleport to="body"><div v-show="visible" class="modal-mask cost-mask" @click.self="emit('close')">
<section class="cost cost-panel" :class="{wide}" role="dialog" aria-modal="true" :aria-label="title" ref="panel">
<header class="cost-bar"><strong>{{title}}</strong><button class="end" @click="emit('close')" aria-label="关闭">✕</button></header>
<slot/>
</section></div></Teleport>
</template>
<style src="./cost.css"></style>
