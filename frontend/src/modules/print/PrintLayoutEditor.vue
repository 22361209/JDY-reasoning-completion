<template>
  <fieldset :disabled="busy" @input="edit" @change="edit">
    <div class="pt-usage" :class="{'pt-warning':space.warning}">
      已用 {{ space.used.toFixed(2) }} / 可打印 {{ space.available.toFixed(2) }} mm　{{ space.warning }}
      <progress :value="space.used" :max="Math.max(space.available,1)" />
    </div>
    <details class="erp-settings-section" open>
      <summary>纸张与联次 · {{ p.widthMm }} × {{ p.heightMm }} mm</summary>
      <div class="pt-row">
        <button v-for="(pair,key) in paperPresets" :key="key" @click="preset(key)">{{ key==='A4'||key==='A5'?key:pair.join('×') }}</button>
        <button @click="rotate">横竖互换</button>
      </div>
      <div class="pt-grid">
        <label>纸宽 mm<input type="number" v-model.number="p.widthMm" @input="custom" /></label>
        <label>纸高 mm<input type="number" v-model.number="p.heightMm" @input="custom" /></label>
        <label v-for="(label,key) in margins" :key="key">{{ label }}边距<input type="number" step=".1" v-model.number="p.margins[key]" /></label>
        <label v-for="key in (['xMm','yMm'] as const)" :key="key">{{ key[0].toUpperCase() }} 偏移<input type="number" min="-10" max="10" step=".1" v-model.number="p.offset[key]" /></label>
        <label>打印机<select v-model="p.preset"><option value="DOT_MATRIX">针式 · 纯黑</option><option value="LASER">激光 · 彩色</option></select></label>
        <label>联次<select :value="p.copyMode" @change="setMode(($event.target as HTMLSelectElement).value)">
          <option value="CARBON_SINGLE">无碳复写 · 单打</option><option value="PLAIN_MULTI">白纸 · 多联</option></select></label>
      </div>
      <template v-if="p.copyMode==='CARBON_SINGLE'">
        <label>联次位置<select v-model="p.carbonPlacement"><option value="RIGHT_VERTICAL">右侧竖排</option><option value="FOOTER_RIGHT">右下页脚</option><option value="NONE">不显示</option></select></label>
        <label>联次说明<input v-model="p.carbonText" maxlength="60" /></label>
      </template>
      <template v-else>
        <div v-for="(_,i) in p.copyLabels" :key="i" class="pt-row">
          第 {{ i+1 }} 联<input v-model="p.copyLabels[i]" maxlength="12" />
          <button :disabled="p.copies===1" @click="p.copyLabels.splice(i,1);p.copies--;edit()">移除</button>
          <button v-if="i===p.copies-1" :disabled="p.copies>=5" @click="p.copyLabels.push('第 '+(++p.copies)+' 联');edit()">新增联次</button>
        </div>
      </template>
      <label><input type="checkbox" v-model="p.qrCode.enabled" />右上角单据二维码</label>
    </details>
    <details class="erp-settings-section">
      <summary>字体与配色 · 八区独立设置</summary>
      <div v-for="(label,key) in names" :key="key" class="pt-row pt-style">
        {{ label }}
        <select v-model="l.styles[key].fontId" :aria-label="label+'字体'"><option value="SANS">默认</option><option value="SONG">宋体</option><option value="HEI">黑体</option><option value="MONO">等宽</option></select>
        <input type="number" min="6" max="36" step=".5" v-model.number="l.styles[key].sizePt" :aria-label="label+'字号'" />pt
        <label><input type="checkbox" v-model="l.styles[key].bold" />粗</label>
        <input type="color" v-model="l.styles[key].color" :aria-label="label+'颜色'" />
        <select v-model="l.styles[key].align" :aria-label="label+'对齐'"><option value="left">左</option><option value="center">中</option><option value="right">右</option></select>
      </div>
    </details>
    <details class="erp-settings-section">
      <summary>公司抬头与表头字段</summary>
      <label>公司名称<input v-model="l.header.companyName" maxlength="200" placeholder="留空使用账套名称" /></label>
      <label>单据标题<input v-model="l.header.titleOverride" maxlength="120" /></label>
      <label>页眉备注<textarea v-model="l.header.headerNote" maxlength="240" /></label>
      <label>分栏<select v-model.number="l.header.columns"><option v-for="n in [2,3,4]" :key="n">{{ n }}</option></select></label>
      <label><input type="checkbox" v-model="l.header.showPrintTime" />打印时间</label>
      <div v-for="(field,i) in l.header.fields" :key="field.key" class="pt-row" v-bind="drop(l.header.fields,i)">
        <button v-bind="handle(l.header.fields,i)">⋮⋮</button>
        <input type="checkbox" v-model="field.visible" /><input v-model="field.label" maxlength="24" />
      </div>
    </details>
    <details class="erp-settings-section" open>
      <summary>明细列与行高 · 拖动表头右边线调宽</summary>
      <div class="pt-grid">
        <label>表头高 mm<input v-model.number="t.headMinHeightMm" type="number" /></label>
        <label>正文高 mm<input v-model.number="t.rowMinHeightMm" type="number" /></label>
        <label>每页固定行<input v-model.number="t.fixedRowsPerPage" type="number" min="0" max="50" title="0 为自动分页" /></label>
        <label>超长<select v-model="t.overflowMode"><option value="WRAP">折行</option><option value="TRUNCATE">截断</option></select></label>
        <label><input v-model="t.repeatHead" type="checkbox" />重复表头</label>
        <label v-if="trade">编码<select v-model="l.codeMode" @change="t.columns=modeColumns(t.columns,l.codeMode,undefined,l.documentType)"><option v-for="(label,key) in printModes(l.documentType)" :key="key" :value="key">{{ label }}</option></select></label>
      </div>
      <div v-for="(c,i) in t.columns" :key="c.key" class="pt-row pt-column" v-bind="drop(t.columns,i)">
        <button v-bind="handle(t.columns,i)">⋮⋮</button>
        <input type="checkbox" :aria-label="'显示'+c.label" v-model="c.visible" :disabled="excluded(c.key)" @change="if(c.visible&&!(c.widthMm>=1))c.widthMm=12;" />
        <input aria-label="明细列名称" v-model="c.label" maxlength="40" />
        <select aria-label="明细对齐" :value="c.align||''" @change="align(c,$event)"><option value="">随区</option><option value="left">左</option><option value="center">中</option><option value="right">右</option></select>
        <input type="number" aria-label="列宽毫米" v-model.number="c.widthMm" step=".01" />mm
      </div>
    </details>
    <details class="erp-settings-section">
      <summary>合计与页脚</summary>
      <div class="pt-grid">
        <label v-for="(label,key) in sums" :key="key"><input type="checkbox" v-model="l.summary[key]" />{{ label }}</label>
        <label><input type="checkbox" v-model="l.footer.showPageNumber" />页码</label>
        <label><input type="checkbox" v-model="l.footer.showCopyLabel" />白纸联次</label>
      </div>
      <label>左侧页脚<textarea v-model="l.footer.leftText" maxlength="120" /></label>
    </details>
    <details class="erp-settings-section">
      <summary>签章与手写留白</summary>
      <div class="pt-grid">
        <label><input v-model="s.visible" type="checkbox" />签章栏</label>
        <label><input v-model="s.showSeal" type="checkbox" />盖章框</label>
        <label>分栏<input v-model.number="s.columns" type="number" /></label>
        <label>间距 mm<input v-model.number="s.gapMm" type="number" /></label>
      </div>
      <label>位置<select v-model="s.placement"><option value="BEFORE_TABLE">明细前</option><option value="AFTER_SUMMARY">合计后</option><option value="PAGE_BOTTOM">页底</option></select></label>
      <div v-for="(item,i) in s.slots" :key="item.key" class="pt-row" v-bind="drop(s.slots,i)">
        <button v-bind="handle(s.slots,i)">⋮⋮</button>
        <input v-model="item.visible" type="checkbox" /><input v-model="item.label" maxlength="24" />
        <select v-model="item.kind" @change="normalizeLine(item)"><option value="LINE">签字线</option><option value="DATE">日期</option><option value="TEXT">文字</option></select>
        <input v-if="item.kind==='LINE'" type="number" title="线宽 mm" v-model.number="item.lineWidthMm" />
        <button @click="s.slots.splice(i,1);edit()">移除</button>
      </div>
      <div class="pt-row"><button :disabled="s.slots.length>=12" @click="add">新增手写项</button></div>
    </details>
  </fieldset>
</template>
<script setup lang="ts">
import {computed} from "vue";
import {printModes} from "../../app/displayMode";
import {carbonDefaults,paperPresets,type PrintLayoutV2} from "./printLayout";
import {modeColumns,widths} from "./printMillimeters";
import {usePrintReorder} from "./usePrintReorder";
const props=defineProps<{layout:PrintLayoutV2;busy:boolean;trade:boolean}>();
const emit=defineEmits<{edit:[]}>();
function edit(){if(!props.busy) emit("edit");}
const {handle,drop}=usePrintReorder(()=>!props.busy,edit);
const l=computed(()=>props.layout),p=computed(()=>l.value.page),s=computed(()=>l.value.signature),t=computed(()=>l.value.table);
const space=computed(()=>widths(l.value));
const names={company:"公司抬头",title:"单据标题",header:"表头信息",tableHead:"明细表头",tableBody:"明细正文",summary:"合计栏",footer:"页脚",signature:"签章"};
const margins={topMm:"上",rightMm:"右",bottomMm:"下",leftMm:"左"};
const sums={showTotalQty:"总合计 · 数量",showTotalAmount:"总合计 · 金额",showPageSubtotal:"每页小计",showAmountUpper:"人民币大写"};
function setMode(value:string) {
  const {size,widthMm,heightMm,margins,offset,preset,qrCode,orientation}=p.value;
  const common={size,widthMm,heightMm,margins,offset,preset,qrCode,orientation};
  l.value.page=value==="CARBON_SINGLE"?{...common,...carbonDefaults}:{...common,copyMode:"PLAIN_MULTI",copies:3,copyLabels:["包装联","核对联","分拣联"]};
  edit();
}
function custom() {
  p.value.size="CUSTOM";
  p.value.orientation=p.value.widthMm>p.value.heightMm?"LANDSCAPE":"PORTRAIT";
}
function preset(key:keyof typeof paperPresets) {
  [p.value.widthMm,p.value.heightMm]=paperPresets[key];
  custom();
  if(key==="A4"||key==="A5") {
    p.value.size=key;
    p.value.preset="LASER";
    if(p.value.copyMode==="CARBON_SINGLE") setMode("PLAIN_MULTI");
  } else {
    p.value.preset="DOT_MATRIX";
    if(p.value.copyMode!=="CARBON_SINGLE") setMode("CARBON_SINGLE");
  }
  edit();
}
function rotate() {
  [p.value.widthMm,p.value.heightMm]=[p.value.heightMm,p.value.widthMm];
  p.value.orientation=p.value.orientation==="LANDSCAPE"?"PORTRAIT":"LANDSCAPE";
  edit();
}
function excluded(key:string) {
  return l.value.codeMode==="OWN" && /^partner(Code|Name)$/.test(key) || l.value.codeMode==="PARTNER" && /^own(Code|Name)$/.test(key);
}
function align(c:PrintLayoutV2["table"]["columns"][number],event:Event) {
  const value=(event.target as HTMLSelectElement).value;
  if(value) c.align=value as typeof c.align;
  else delete c.align;
}
let serial=0;
function normalizeLine(item:PrintLayoutV2["signature"]["slots"][number]) {
  const n=item.lineWidthMm;
  if(item.kind!=="LINE" && (!Number.isFinite(n)||n<5||n>100||Math.round(n*100)/100!==n)) item.lineWidthMm=25;
}
function add() {
  s.value.visible=true;
  s.value.slots.push({key:"custom_"+Date.now()+"_"+(++serial),visible:true,label:"收货人签字",kind:"LINE",lineWidthMm:25});
  edit();
}
</script>
