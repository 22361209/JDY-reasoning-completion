<template>
  <div ref="host" class="print-renderer">
    <p v-if="layout.page.qrCode.enabled && !url" class="pt-warning">部署云端公网域名后自动生成扫码二维码</p>
    <p v-if="result.error || overflow" role="alert">{{ result.error || overflow }}</p>
    <div v-if="model" class="print-pages" :style="{zoom:scale}">
      <div v-if="design" class="pt-ruler" :style="{width:page.widthMm+'mm'}">
        <span v-for="i in Math.floor(page.widthMm/10)" :key="i">{{ (i-1)*10 }}</span>mm
      </div>
      <template v-for="copy in model.copies" :key="copy.index">
        <article v-for="(sheet,i) in model.pages" :key="i" class="erp-paper mm-paper" :class="{dot:black}"
          :style="{width:page.widthMm+'mm',height:page.heightMm+'mm',padding:[m.topMm,m.rightMm,m.bottomMm,m.leftMm].map(v=>v+'mm').join(' ')}">
          <div class="erp-sheet" :style="{left:page.offset.xMm+'mm',top:page.offset.yMm+'mm'}">
            <aside v-if="model.vertical">{{ model.vertical }}</aside>
            <div class="mm-heading">
              <svg v-if="result.matrix" :viewBox="'-4 -4 '+(result.matrix.length+8)+' '+(result.matrix.length+8)" shape-rendering="crispEdges" aria-label="单据二维码">
                <g v-for="(row,y) in result.matrix" :key="y">
                  <template v-for="(cell,x) in row" :key="x"><rect v-if="cell" :x="x" :y="y" width="1" height="1" /></template>
                </g>
              </svg>
              <div :style="css(styles.company,black)">{{ layout.header.companyName }}</div>
              <div :style="css(styles.title,black)">{{ model.title }}</div>
            </div>
            <div class="mm-fields" :style="{...css(styles.header,black),gridTemplateColumns:'repeat('+layout.header.columns+',1fr)'}">
              <span v-for="(field,k) in model.fields" :key="k">{{ field }}</span>
            </div>
            <div :style="css(styles.header,black)">{{ layout.header.headerNote }}</div>
            <table :style="{width:model.used+'mm'}">
              <colgroup><col v-for="col in model.columns" :key="col.key" :style="{width:col.widthMm+'mm'}" /></colgroup>
              <thead v-if="sheet.repeat" :style="css(styles.tableHead,black)">
                <tr :style="{height:model.head.height+'mm'}">
                  <th v-for="(label,k) in model.head.cells" :key="k">{{ label }}<b v-if="design" class="mm-grip" title="拖动调整列宽" @pointerdown.prevent="resize($event,model.columns[k])" /></th>
                </tr>
              </thead>
              <tbody :style="css(styles.tableBody,black)">
                <tr v-for="(row,j) in sheet.rows" :key="j" :style="{height:row.height+'mm'}">
                  <td v-for="(cell,k) in row.cells" :key="k" :style="{textAlign:model.columns[k].align||styles.tableBody.align}">{{ cell }}</td>
                </tr>
              </tbody>
            </table>
            <div :style="css(styles.summary,black)">
              <div>{{ sheet.subtotal }}</div><div>{{ sheet.total }}</div>
            </div>
            <div v-if="model.slots.length || sign.showSeal" class="mm-sign" :class="sign.placement" :style="{...css(styles.signature,black),paddingTop:sign.gapMm+'mm'}">
              <div :style="{display:'grid',gap:sign.gapMm+'mm',gridTemplateColumns:'repeat('+sign.columns+',minmax(0,1fr))'}">
                <span v-for="slot in model.slots" :key="slot.key">{{ slot.label }}{{ slot.kind==='DATE'?'：____年__月__日':slot.kind==='LINE'?'：':'' }}<i v-if="slot.kind==='LINE'" :style="{width:slot.lineWidthMm+'mm'}" /></span>
              </div>
              <div v-if="sign.showSeal" class="erp-seal">盖章</div>
            </div>
            <footer :style="css(styles.footer,black)">
              <span>{{ printFooter(data.documentType, data.template.templateCode, layout.footer.leftText) }}</span>
              <span v-if="layout.footer.showPageNumber">第 {{ i+1 }} 页 / 共 {{ model.pages.length }} 页</span>
              <span>{{ page.copyMode==='CARBON_SINGLE'||layout.footer.showCopyLabel?copy.label:'' }}</span>
            </footer>
          </div>
        </article>
      </template>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watchPostEffect } from "vue";
import { useSessionStore } from "../../stores/session";
import type { PrintData } from "../../services/documentApi";
import { printFooter,buildCloudScanQrUrl,isPrintLayoutV2,type PrintLayoutV2 } from "./printLayout";
import { css,paginateMm,widths } from "./printMillimeters";
import { qrMatrix } from "./printQr";
import "./printRenderer.css";

const props=defineProps<{layout:PrintLayoutV2;data:PrintData;zoom:number;design?:boolean;selected?:number[]}>();
const emit=defineEmits<{resize:[key:string,width:number]}>();
const session=useSessionStore();
const host=ref<HTMLElement>(),width=ref(640),ready=ref(false),overflow=ref("");
const page=computed(()=>props.layout.page),m=computed(()=>page.value.margins);
const styles=computed(()=>props.layout.styles),sign=computed(()=>props.layout.signature);
const black=computed(()=>page.value.preset==="DOT_MATRIX");
const url=computed(()=>page.value.qrCode.enabled?buildCloudScanQrUrl(props.data.template.publicBaseUrl,
  session.accountSetId.value,props.data.documentType,props.data.header.billNo):"");
const scale=computed(()=>props.zoom||Math.max(.1,(width.value-4)*25.4/96/page.value.widthMm));
const observer=new ResizeObserver(entries=>width.value=entries[0].contentRect.width);
const time=new Date().toLocaleString("zh-CN",{hour12:false});
const canvas=document.createElement("canvas").getContext("2d")!;
onMounted(async()=>{observer.observe(host.value!);await document.fonts.ready;ready.value=true;});
let drag:AbortController|undefined;
onBeforeUnmount(()=>{observer.disconnect();drag?.abort();});
function resize(event:PointerEvent,c:PrintLayoutV2["table"]["columns"][number]) {
  if(event.button!==0 || drag && !drag.signal.aborted) return;
  drag=new AbortController();
  const controller=drag,{signal}=controller,ratio=25.4/96/scale.value,start=c.widthMm;
  const {available,used}=widths(props.layout);
  const maxW=Math.max(1,Math.round((available-used+start)*100)/100);
  const rollback=()=>{
    controller.abort();
    if(props.design) emit("resize",c.key,start);
  };
  window.addEventListener("pointermove",e=>{
    if(e.pointerId!==event.pointerId) return;
    if((e.buttons&1)===0) return controller.abort();
    if(props.design) emit("resize",c.key,Math.min(maxW,Math.max(1,Math.round((start+(e.clientX-event.clientX)*ratio)*100)/100)));
  },{signal});
  window.addEventListener("pointerup",e=>{if(e.pointerId===event.pointerId) controller.abort();},{signal});
  window.addEventListener("pointercancel",rollback,{signal});
  window.addEventListener("blur",rollback,{signal});
  window.addEventListener("keydown",e=>{if(e.key==="Escape") rollback();},{signal});
}
const result=computed(()=>{
  if(!ready.value) return {};
  try {
    const l=props.layout;
    if(!isPrintLayoutV2(l)) throw new Error(widths(l).warning||"请检查纸张、字号、文本与可见列宽等版式设置");
    const matrix=url.value?qrMatrix(url.value):undefined;
    const model=paginateMm(l,props.data,props.selected??Array.from({length:l.page.copies},(_,i)=>i),!!matrix,time,
      (text,font)=>{canvas.font=font;return canvas.measureText(text).width;});
    return {model,matrix};
  } catch(e) {return {error:e instanceof Error?e.message:"版式无法分页"};}
});
const model=computed(()=>result.value.model);
watchPostEffect(()=>{
  overflow.value="";
  if(!model.value || !host.value || !scale.value) return;
  for(const sheet of host.value.querySelectorAll<HTMLElement>(".erp-sheet")) {
    if(sheet.scrollHeight>sheet.clientHeight+1 || sheet.querySelector("footer")!.scrollWidth>sheet.clientWidth+1 || sheet.querySelector("table")!.getBoundingClientRect().right>sheet.getBoundingClientRect().right+1) {
      overflow.value="版面超出纸张，请调整边距、字号或行高";
      break;
    }
  }
});
defineExpose({host,model:computed(()=>overflow.value?undefined:model.value)});
</script>
