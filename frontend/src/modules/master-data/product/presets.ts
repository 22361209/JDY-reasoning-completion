import { compareCategoryCode } from "./categoryTree";
import type { MasterDataField } from "../types";
import { writeProductPreset } from "../../../services/listApi";
import { fetchMasterCandidates } from "../../../services/masterCandidateApi";

export function isProductPreset(field: MasterDataField) {
  return (field.name === "name" && field.lookup?.listKey === "product-name-list")
    || (field.name === "category" && field.lookup?.listKey === "product-category-list");
}

type Row = Record<string, unknown>;
const normalize = (value: unknown) => String(value ?? "").trim().toLowerCase();

export async function findPresets(category: boolean, text: string, signal: AbortSignal, categoryId = "") {
  const scope: Record<string,{operator:string;value:string}> = !category && categoryId
    ? {categoryId:{operator:"等于",value:categoryId}} : {};
  const list = category ? "product-category-list" : "product-name-list";
  const keyword = text.trim();
  const keys = category ? ["name", "code"] : ["name"];
  const result = await fetchMasterCandidates(list, { keyword, page: 1, pageSize: 24, ...(Object.keys(scope).length ? {columnFilters:scope} : {}) }, signal);
  if (!result.ok || !result.data) throw Error(result.message);
  const { rows, total } = result.data;
  const exact = (row: Row) => keys.some(key => normalize(row[key]) === normalize(keyword));
  // An exact match may be beyond the first page of a broad keyword search.
  if (keyword && total > rows.length && !rows.some(exact)) {
    for (const key of keys) {
      const match = await fetchMasterCandidates(list, { keyword: "", page: 1, pageSize: 1,
        columnFilters: { ...scope, [key]: { operator: "等于", value: keyword } } }, signal);
      if (!match.ok || !match.data) throw Error(match.message);
      const row = match.data.rows.find(exact);
      if (row) {
        rows.unshift(row);
        break;
      }
    }
  }
  if (!category && keyword && categoryId && !rows.some(exact)) {
    const global = await fetchMasterCandidates(list, {keyword:"",page:1,pageSize:1,
      columnFilters:{name:{operator:"等于",value:keyword}}},signal);
    if (!global.ok || !global.data) throw Error(global.message);
    if (global.data.rows.some(exact)) return {rows,total,canCreate:false,
      message:"已有该名称，请在物料名称中调整适用分类。"};
  }
  if (category) rows.sort((a,b) => compareCategoryCode({code:String(a.code)},{code:String(b.code)}));
  return { rows, total, canCreate: !keyword || !rows.some(exact) };
}

export async function createPreset(category: boolean, account: string, current: () => boolean,
  form: { name: string; code: string; remark: string; isUniversal?: boolean; categoryIds?: string; parentCode?: string; expectedParentId?: string; defaults?: Record<string,string> }) {
  const type = category ? "productCategory" : "productName";
  const name = form.name.trim();
  let code = category ? form.code : name;
  if (category && code && !/^[0-9]{1,80}$/.test(code)) return { error: "分类编码只能填写 1 至 80 位数字。", locked: false };
  if (!name) return { error: "请填写必填项。", locked: false };
  if (!account || !current()) return { error: "账套或权限已变更，请重新打开。", locked: true };
  const create: Record<string,string> = { code, name, remark: form.remark.trim() };
  if (category && form.defaults) for (const [key,value] of Object.entries(form.defaults)) {
    if (key.startsWith("default") && value) create[key] = value;
  }
  if (category && form.parentCode) {
    if (!form.expectedParentId) return { error:"请重新选择上级分类。",locked:false };
    create.parentCode = form.parentCode;
    create.expectedParentId = form.expectedParentId;
  }
  if (!category && form.isUniversal !== undefined) {
    if (!form.isUniversal && !form.categoryIds) return {error:"请至少选择一个适用分类。",locked:false};
    create.isUniversal = String(form.isUniversal);
    if (!form.isUniversal) create.categoryIds = form.categoryIds!;
  }
  const created = await writeProductPreset(type, account, { create });
  if (!created.ok) return { error: created.message, locked: !!created.accountConflict || created.writeOutcome !== "rejected" };

  const draft = created.data?.rows[0];
  if (category && !code && typeof draft?.code === "string" && /^[0-9]{1,80}$/.test(draft.code)) code = draft.code;
  const pending = "已创建草稿，审核未完成，请稍后审核。";
  if (!current() || !draft || !code || draft.code !== code || draft.name !== name || typeof draft.id !== "string" || !draft.id.trim()
    || draft.status !== "启用"
    || draft.auditStatus !== "未审核" || typeof draft.version !== "number"
    || !Number.isSafeInteger(draft.version) || draft.version < 0) return { error: pending, locked: true };

  const audited = await writeProductPreset(type, account, { code, id: draft.id, version: draft.version });
  if (!audited.ok) return { error: pending + (audited.accountConflict ? audited.message : ""), locked: true };
  const row = audited.data?.rows[0];
  if (!current() || !row || row.id !== draft.id || row.code !== code || row.name !== name
    || row.version !== draft.version + 1 || row.auditStatus !== "已审核" || row.status !== "启用") {
    return { error: "审核结果与新建资料不一致，请核实后重新选择。", locked: true };
  }
  return { row: category ? { ...form.defaults, ...draft, ...row } : row };
}
