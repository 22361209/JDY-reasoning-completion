import { PERMISSIONS } from "../shared/standards/permissions/permissionCatalog.generated.ts";
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { fetchListRows, type ListFetchResult } from "../services/listApi";
import { buildProductCandidateFilters, fetchProductCandidates, type ProductSelection } from "../services/masterCandidateApi";
import { useSessionStore } from "../stores/session";
import { sumDecimals } from "../shared/ui-constitution/numberFormat";
import { compareCategoryCode } from "../modules/master-data/product/categoryTree";
import type { Material, Category } from "../shared/ui-constitution/materialPickerModel";
import type { MasterOption } from "./entry-table/types";

type Row = Record<string,unknown>;
async function collect(fetchPage: (page:number)=>Promise<ListFetchResult>, signal:AbortSignal) {
  const rows:Row[] = [];
  let total:number|undefined;
  for (let page=1; ; page++) {
    const result=await fetchPage(page);
    const data=result.data;
    if (signal.aborted || !result.ok || !data || !Number.isSafeInteger(data.total) || data.page!==page || (total!=null && total!==data.total))
      throw new Error(result.message || "资料已变化，请重查");
    total=data.total;
    rows.push(...data.rows);
    if (rows.length===total) return rows;
    if (rows.length>total || !data.rows.length) throw new Error("资料分页已变化，请重查");
  }
}
function option(row:Row):MasterOption {
  return { ...Object.fromEntries(Object.entries(row).map(([k,v])=>[k,String(v ?? "")])),
    code:String(row.code ?? ""),name:String(row.name ?? "") };
}

// A single lazy catalog per host. Never keep the previous account's options or create callback.
export function useMaterialCatalog(selection:()=>ProductSelection|undefined, context:()=>unknown) {
  const session=useSessionStore();
  const scope=computed(()=>JSON.stringify([session.masterDataSessionKey.value, session.accountSetId.value,
    session.permissionCodes.value, selection(), context()]));
  const canCreate=computed(()=>session.hasPermission(PERMISSIONS.MASTER_PRODUCT_WRITE));
  const canStock=computed(()=>session.hasPermission(PERMISSIONS.INVENTORY_STOCK_VIEW));
  const items=shallowRef<Material[]>([]), categories=shallowRef<Category[]>([]);
  const accept=shallowRef<((item:Material)=>void)>();
  const message=ref("");
  let controller:AbortController|undefined;
  let options=new Map<string,MasterOption>();
  function reset() {
    controller?.abort();
    controller=undefined;
    options.clear();
    items.value=[]; categories.value=[]; accept.value=undefined; message.value="";
  }
  watch(scope,reset,{flush:"sync"});
  onBeforeUnmount(reset);
  async function load(force=false) {
    if (controller && !force) return;
    reset();
    controller=new AbortController();
    const request=controller;
    const {signal}=request;
    const timeout=setTimeout(()=>{
      if (controller!==request) return;
      reset();
      message.value="物料查询超时，请重试";
    },15_000);
    const purpose=selection() ?? "all";
    const query={keyword:"",pageSize:200,sortField:"code",sortOrder:"asc" as const};
    const filters=buildProductCandidateFilters(purpose);
    filters.status={operator:"等于",value:"禁用"};
    message.value="正在加载商品…";
    try {
      const enabled=await collect(page=>fetchProductCandidates({...query,page},purpose,signal),signal);
      if (signal.aborted) return;
      const build=(rows:Row[],disabled=false):Material[]=>rows.map(row=>{
        const record=option(row);
        const id=record.id || record.code;
        if (!id || options.has(id)) throw new Error("商品身份重复，请重查");
        options.set(id,record);
        return {id,code:record.code,name:record.name,spec:record.spec,unit:record.unit,
          category:record.category || record.categoryName,categoryId:record.categoryId,
          barcode:record.barcode || record.barCode,disabled};
      });
      items.value=build(enabled);
      message.value="";
      const [groups,disabled,stock]=await Promise.all([
        collect(page=>fetchListRows("product-category-selector",{...query,page},{signal}),signal),
        session.hasPermission(PERMISSIONS.MASTER_PRODUCT_READ) ? collect(page=>fetchListRows("product-master-list",{...query,page,status:"禁用",columnFilters:filters},{signal}),signal) : [],
        canStock.value ? collect(page=>fetchListRows("inventory-query-list",{keyword:"",page,pageSize:200},{signal}),signal) : []
      ]);
      if (signal.aborted) return;
      const ids=new Map(groups.map(row=>[String(row.code),String(row.id || row.name)]));
      categories.value=groups.map(row=>({id:String(row.id || row.name),code:String(row.code),name:String(row.name),
        parentId:ids.get(String(row.parentCode)), disabled:row.status!=="启用" || row.auditStatus!=="已审核"})).sort(compareCategoryCode);
      const quantities=new Map<string,string>();
      for (const row of stock) {
        const code=String(row.code);
        quantities.set(code,sumDecimals([quantities.get(code) || "0",String(row.available ?? 0)]));
      }
      items.value=[...items.value,...build(disabled.filter(row=>row.status==="禁用"),true)].map(item=>{
        const category=categories.value.find(group=>item.categoryId ? group.id===item.categoryId : group.name===item.category);
        return {...item,categoryId:category?.id,category:category?.name || item.category,
          stock:canStock.value ? quantities.get(item.code) ?? "0" : undefined};
      });
    } catch(error) {
      if (signal.aborted) return;
      message.value=error instanceof Error ? error.message : "商品加载失败";
      controller=undefined;
    } finally {
      clearTimeout(timeout);
    }
  }
  async function created(code:string) {
    const callback=accept.value;
    const origin=scope.value;
    await load(true);
    if (origin!==scope.value || !canCreate.value) return;
    const item=items.value.find(row=>row.code===code && !row.disabled);
    if (item) callback?.(item);
    else message.value="已建档，审核启用且满足单据用途后可选。";
  }
  function resolve(rows:Material[]) {
    const live=new Map(items.value.filter(item=>!item.disabled).map(item=>[item.id,item.code]));
    return rows.every(row=>live.get(row.id)===row.code && options.has(row.id)) ? rows.map(row=>options.get(row.id)!) : [];
  }
  return {scope,canCreate,canStock,items,categories,message,accept,load,created,resolve};
}
