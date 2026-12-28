import { createGrid, edit, trimQuantity, type Bom, type Detail, type Grid, type Parent } from "./masterDetailModel.ts";

type Data = Record<string, unknown>;
export interface TaskParent extends Data {
  parentLineId: string;
  materials: Data[];
}
const str = (value: unknown) => String(value ?? "");
const decimal = (value: unknown) => trimQuantity(str(value ?? "0"));

/** The task freezes direct BOM edges. Descendant demands belong to their own executions. */
export function directBom(code: string, ref: Data, nodes: Data[], warehouse = ""): Bom {
  const direct = nodes.filter(n => Number(n.level) === 1);
  if (!ref.bomId || !ref.revision || !direct.length || direct.some(n => n.productCode !== code ||
      n.bomId !== ref.bomId || n.bomCode !== ref.code || str(n.bomVersion) !== str(ref.versionNo)))
    throw new Error("BOM 版本已变化，请重新选择物料");
  return {
    code, name: str(direct[0].productName), unit: str(direct[0].parentUnit), warehouse,
    bomCode: str(ref.code), bomId: str(ref.bomId), revision: str(ref.revision), version: str(ref.versionNo),
    components: direct.map(n => ({
      lineNo: Number(n.lineNo), materialLineId: str(n.lineNo), code: str(n.childProductCode),
      name: str(n.childProductName), unit: str(n.unit), warehouse: str(n.warehouseCode), warehouseName: str(n.warehouseName),
      materialQty: str(n.approximate ? n.unitUsageText : n.qtyText),
      productQty: str(n.approximate ? "1" : n.productQtyText),
      fixedLossQty: decimal(n.fixedLossQtyText), lossRate: decimal(n.lossRateText)
    }))
  };
}

export function frozenGrid(lines: TaskParent[], selectedKey?: string): Grid {
  if (!lines.length) return createGrid();
  const rows = lines.map((p, index): Parent => {
    const id = index + 1;
    const details = p.materials.map((m): Detail => ({
      parentLineId: id, materialLineId: str(m.materialLineId), lineNo: Number(m.lineNo),
      code: str(m.productCode), name: str(m.productName), unit: str(m.unit), warehouse: str(m.warehouseCode), warehouseName: str(m.warehouseName),
      requiredQty: decimal(m.requiredQty), netIssuedQty: decimal(m.netIssuedQty),
      confirmedLossQty: decimal(m.confirmedLossQty), consumedQty: decimal(m.consumedQty),
      shortageQty: decimal(m.shortageQty), issueStrategy: str(m.issueStrategy),
      unitWithLoss: m.unitWithLoss == null ? "" : decimal(m.unitWithLoss),
      materialQty: str(m.materialQty), productQty: str(m.productQty),
      fixedLossQty: decimal(m.fixedLossQty), lossRate: decimal(m.lossRate)
    }));
    return {
      id, parentLineId: p.parentLineId, productId:str(p.productId), code: str(p.productCode), qty: decimal(p.plannedQty),
      closeStatus: str(p.closeStatus), frozenStatus: str(p.frozenStatus),
      completedQty: decimal(p.completedQty), finalScrapQty: decimal(p.finalScrapQty), progress: str(p.progress),
      start: str(p.plannedStart), due: str(p.dueDate), remark: str(p.remark), warehouse: str(p.warehouseCode),
      warehouseName: str(p.warehouseName), departmentName: str(p.departmentName),
      departmentCode: str(p.departmentCode), sourceLineId: str(p.planLineId), details, error: "",
      bom: { code: str(p.productCode), name: str(p.productName), unit: str(p.unit),
        version: str(p.expectedBomVersion), bomCode: str(p.bomCode), bomId: str(p.expectedBomId),
        revision: str(p.expectedBomRevision), warehouse: str(p.warehouseCode), components: [] }
    };
  });
  return { rows, selectedId: rows.find(p => p.parentLineId === selectedKey)?.id ?? 1, nextId: rows.length + 1 };
}

export function resolveRow(grid: Grid, id: number, bom: Bom): Grid {
  const row = grid.rows.find(r => r.id === id);
  if (!row || row.code.trim() !== bom.code) return grid;
  if (row.bom?.revision && row.bom.revision !== bom.revision)
    throw new Error("当前 BOM 与已保存版本不一致，请重新选料");
  const next = edit(grid, id, { warehouse: row.warehouse || bom.warehouse }, [bom]);
  return patchRow(next, id, { pending: false });
}

export function patchRow(grid: Grid, id: number, fields: Partial<Parent>): Grid {
  return { ...grid, rows: grid.rows.map(row => row.id === id ? { ...row, ...fields } : row) };
}

export function parentPayload(grid: Grid) {
  return grid.rows.map((p, i) => {
    if (p.pending || p.error || !p.bom?.revision || !p.details.length)
      throw new Error(`第 ${i + 1} 行${p.pending ? "正在展开 BOM" : p.error || "请先选择有效物料"}`);
    if (p.start && p.due && p.start > p.due) throw new Error(`第 ${i+1} 行完工日期早于开工日期`);
    return {
      parentLineId: p.parentLineId, productCode: p.code.trim(), plannedQty: trimQuantity(p.qty),
      warehouseCode: p.warehouse.trim() || undefined, departmentCode: p.departmentCode?.trim() || undefined,
      plannedStart: p.start || undefined, dueDate: p.due || undefined, remark: p.remark?.trim() || "",
      bomCode: p.bom.bomCode, expectedBomId: p.bom.bomId,
      expectedBomRevision: p.bom.revision, expectedBomVersion: Number(p.bom.version),
      materials: p.details.map(m => ({
        ...(!p.bom?.components.length && p.parentLineId ? {parentLineId:p.parentLineId,materialLineId:m.materialLineId} : {}),
        lineNo: m.lineNo, productCode: m.code, requiredQty: m.requiredQty
      }))
    };
  });
}

export function taskRowKey(row: { billNo?: string; parentLineId?: string }) {
  return row.parentLineId || row.billNo || "";
}
