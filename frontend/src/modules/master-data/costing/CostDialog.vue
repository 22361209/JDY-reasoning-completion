<script setup lang="ts">
import {ref,onMounted,onBeforeUnmount} from "vue"
import {modalLayer} from "../../workspace/overlayStack"
defineProps<{title:string;wide?:boolean}>()
const emit=defineEmits<{close:[]}>()
const panel=ref<HTMLElement>()
let dispose:(()=>void)|undefined
onMounted(()=>{dispose=modalLayer(panel.value!,()=>emit("close"))})
onBeforeUnmount(()=>dispose?.())
</script>
<template>
<Teleport to="body"><div class="modal-mask cost-mask" @click.self="emit('close')">
<section class="cost cost-panel" :class="{wide}" role="dialog" aria-modal="true" :aria-label="title" ref="panel">
<header class="cost-bar"><strong>{{title}}</strong><button class="end" @click="emit('close')" aria-label="关闭">✕</button></header>
<slot/>
</section></div></Teleport>
</template>
<style src="./cost.css"></style>
