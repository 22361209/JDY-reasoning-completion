<script setup lang="ts">
import StatusBadge from "../../../components/ui/StatusBadge.vue"
import {computed} from "vue"
import {ticketQr} from "../../print/printQr"
import {quantity,type Shipment} from "./transferApi"
const props=defineProps<{line:Shipment; status:string; guidance?:string}>()
const qr=computed(()=>ticketQr(props.line.ticket))
</script>
<template>
  <section class="ticket">
    <header><b>跨厂发运跟车签收码</b><StatusBadge domain="inventory" :status="status" /></header>
    <div class="ticket-content">
      <div>
        <b class="number">调拨单号　{{ line.billNo }}</b>
        <p>{{ line.material }}　{{ line.name }}　{{ line.spec || '—' }}</p>
        <p>{{ line.source }} → {{ line.destination }}</p>
        <p>实发　<b>{{ quantity(line.dispatchQty) }} {{ line.unit }}</b></p>
        <p>发运日期　{{ line.dispatchDate || '__________' }}</p>
        <p>承运车辆　____________　备注　____________</p>
      </div>
      <figure>
        <svg :viewBox="qr.viewBox" aria-label="跟车二维码" shape-rendering="crispEdges"><path :d="qr.path"/></svg>
        <figcaption>手机扫码签收</figcaption>
      </figure>
    </div>
    <p v-if="guidance">收货后去向　{{ guidance }}</p>
    <small>备用码　{{ line.ticket }}</small>
    <div class="handover">发货：________　司机：________　收货：________</div>
  </section>
</template>
<style scoped>
.ticket { overflow-wrap:anywhere; width:158mm; max-width:100%; box-sizing:border-box; padding:4mm; background:white; color:#111827; font:10pt/1.45 sans-serif; break-inside:avoid; border:1px dashed #334155; }
.ticket header,.ticket-content { display:flex; justify-content:space-between; align-items:center; gap:3mm; }
.ticket header { font-size:14pt; border-bottom:1px solid #334155; padding-bottom:2mm; margin-bottom:2mm; }
.number,.handover { white-space:nowrap; }
.ticket p { margin:1.2mm 0; }
figure { margin:0; text-align:center; }
svg { display:block; width:38mm; height:38mm; padding:3mm; box-sizing:content-box; background:white; fill:#000; }
small { font:8pt monospace; color:#475569; }
.handover { margin-top:2mm; border-top:1px solid #64748b; padding-top:3mm; }
</style>
