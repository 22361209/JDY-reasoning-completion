<script setup lang="ts">
import { onBeforeUnmount, onMounted, reactive, ref } from "vue"
import { prospectError, type Customer, type Prospect } from "./catalogModel"

const props = defineProps<{
  existing: Customer[]
  owner?: string
  create: (fields: Prospect) => Promise<Customer>
}>()
const emit = defineEmits<{ created: [customer: Customer], close: [] }>()
const dialog = ref<HTMLDialogElement>()
const first = ref<HTMLInputElement>()
const fields = reactive<Prospect>({ name: "", region: "", contact: "", owner: props.owner ?? "" })
const error = ref("")
const busy = ref(false)
let previous: HTMLElement | null = null
onMounted(() => {
  previous = document.activeElement as HTMLElement | null
  dialog.value?.showModal()
  first.value?.focus()
})
onBeforeUnmount(() => {
  dialog.value?.close()
  previous?.focus()
})
async function submit() {
  if (busy.value) return
  error.value = prospectError(fields, props.existing)
  if (error.value) return
  busy.value = true
  try {
    const customer = await props.create({ ...fields })
    emit("created", customer)
    emit("close")
  } catch {
    error.value = "未能建档，请核对重名和归属后重试"
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <dialog ref="dialog" aria-label="新建潜在客户" @cancel.prevent="!busy && emit('close')">
    <form @submit.prevent="submit">
      <h3>新建潜在客户</h3>
      <label>客户简称 / 公司名<input ref="first" v-model.trim="fields.name" required maxlength="120" autofocus></label>
      <label>国家 / 地区<input v-model.trim="fields.region" required maxlength="80"></label>
      <label>联系方式<input v-model.trim="fields.contact" placeholder="联系人、WhatsApp 或邮箱" required maxlength="160"></label>
      <label>归属业务员<input v-model.trim="fields.owner" required maxlength="80"></label>
      <span role="alert" v-if="error">{{ error }}</span>
      <footer>
        <button type="button" :disabled="busy" @click="emit('close')">取消</button>
        <button type="submit" :disabled="busy">{{ busy ? "保存中…" : "保存并选用" }}</button>
      </footer>
    </form>
  </dialog>
</template>
<style scoped>
dialog { width:min(380px,86vw); border:1px solid #d1ddea; border-radius:10px; color:#173252; padding:22px }
dialog::backdrop { background:#132c4a55 }
form,label { display:grid; gap:7px }
form { gap:14px }
h3 { margin:0 }
input,button { border:1px solid #bacadd; border-radius:5px; padding:8px; background:white; color:inherit }
footer { display:flex; gap:8px; justify-content:flex-end }
button[type=submit] { color:white; background:#1565af }
span { color:#a72219 }
</style>
