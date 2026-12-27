import type { MasterDataField } from "../types";
import { writeProductPreset } from "../../../services/listApi";
import { fetchMasterCandidates } from "../../../services/masterCandidateApi";

export function isProductPreset(field: MasterDataField) {
  return (field.name === "name" && field.lookup?.listKey === "product-name-list")
    || (field.name === "category" && field.lookup?.listKey === "product-category-list");
}

type Row = Record<string, unknown>;
const normalize = (value: unknown) => String(value ?? "").trim().toLowerCase();

export async function findPresets(category: boolean, text: string, signal: AbortSignal) {
  const list = category ? "product-category-list" : "product-name-list";
  const keyword = text.trim();
  const keys = category ? ["name", "code"] : ["name"];
  const result = await fetchMasterCandidates(list, { keyword, page: 1, pageSize: 24 }, signal);
  if (!result.ok || !result.data) throw Error(result.message);
  const { rows, total } = result.data;
  const exact = (row: Row) => keys.some(key => normalize(row[key]) === normalize(keyword));
  // An exact match may be beyond the first page of a broad keyword search.
  if (keyword && total > rows.length && !rows.some(exact)) {
    for (const key of keys) {
      const match = await fetchMasterCandidates(list, { keyword: "", page: 1, pageSize: 1,
        columnFilters: { [key]: { operator: "等于", value: keyword } } }, signal);
      if (!match.ok || !match.data) throw Error(match.message);
      const row = match.data.rows.find(exact);
      if (row) {
        rows.unshift(row);
        break;
      }
    }
  }
  return { rows, total, canCreate: !keyword || !rows.some(exact) };
}

export async function createPreset(category: boolean, account: string, current: () => boolean,
  form: { name: string; code: string; remark: string }) {
  const type = category ? "productCategory" : "productName";
  const name = form.name.trim();
  const code = category ? form.code.trim() : name;
  if (!name || !code) return { error: "请填写必填项。", locked: false };
  if (!account || !current()) return { error: "账套或权限已变更，请重新打开。", locked: true };
  const created = await writeProductPreset(type, account, { create: { code, name, remark: form.remark.trim() } });
  if (!created.ok) return { error: created.message, locked: !!created.accountConflict || created.writeOutcome !== "rejected" };

  const draft = created.data?.rows[0];
  const pending = "已创建草稿，审核未完成，请稍后审核。";
  if (!current() || !draft || draft.code !== code || draft.name !== name || typeof draft.id !== "string" || !draft.id.trim()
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
  return { row };
}
