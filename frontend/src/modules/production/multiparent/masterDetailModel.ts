import { lossUsage, scaled } from "../bom/bomDecimal.ts";

export const maxParents = 100;
const maxComponents = 500;
const maxTotal = 5000;

export interface Component {
  lineNo?: number;
  issueStrategy?: string;
  warehouse?: string;
  warehouseName?: string;
  netIssuedQty?: string;
  confirmedLossQty?: string;
  shortageQty?: string;
  consumedQty?: string;
  materialLineId: string;
  code: string;
  name: string;
  unit: string;
  materialQty: string;
  productQty: string;
  lossRate: string;
  fixedLossQty: string;
}

export interface Bom {
  bomId?: string;
  bomCode?: string;
  revision?: string;
  code: string;
  name: string;
  unit: string;
  version: string;
  warehouse: string;
  components: readonly Component[];
  sources?: readonly { id: string; label: string }[];
}

export interface Detail extends Component {
  parentLineId: number;
  unitWithLoss: string;
  requiredQty: string;
}

export interface Fields {
  remark?: string;
  departmentCode?: string;
  code: string;
  qty: string;
  start: string;
  due: string;
  warehouse: string;
  sourceLineId: string;
}

export interface Parent extends Fields {
  productId?: string;
  departmentName?: string;
  warehouseName?: string;
  parentLineId?: string;
  completedQty?: string;
  finalScrapQty?: string;
  progress?: string;
  closeStatus?: string;
  frozenStatus?: string;
  pending?: boolean;
  id: number;
  bom?: Bom;
  details: readonly Detail[];
  error: string;
}

export interface Grid {
  rows: readonly Parent[];
  selectedId: number;
  nextId: number;
}

function empty(id: number): Parent {
  return { id, code: "", qty: "1", start: "", due: "", warehouse: "", sourceLineId: "", details: [], error: "" };
}

export function createGrid(): Grid {
  return { rows: [empty(1)], selectedId: 1, nextId: 2 };
}

function index(grid: Grid, id: number) {
  const i = grid.rows.findIndex(row => row.id === id);
  if (i < 0) throw new RangeError("母件行不存在");
  return i;
}

export function selected(grid: Grid) {
  const i = index(grid, grid.selectedId);
  const row = grid.rows[i];
  const label = [row.code.trim(), row.bom?.name].filter(Boolean).join(" ") || "待录入";
  return { row, title: `当前母件：行${i + 1} · ${label}` };
}

export function select(grid: Grid, id: number): Grid {
  index(grid, id);
  return { ...grid, selectedId: id };
}

export function insertAfter(grid: Grid, id: number): Grid {
  if (grid.rows.length >= maxParents) throw new RangeError("最多 100 个母件行");
  const rows = grid.rows.slice();
  rows.splice(index(grid, id) + 1, 0, empty(grid.nextId));
  return { rows, selectedId: grid.nextId, nextId: grid.nextId + 1 };
}

export function remove(grid: Grid, id: number): Grid {
  const i = index(grid, id);
  if (grid.rows.length === 1) return grid;
  const rows = grid.rows.filter(row => row.id !== id);
  const selectedId = grid.selectedId === id ? (rows[i] ?? rows[i - 1]).id : grid.selectedId;
  return { ...grid, rows, selectedId };
}

function format(value: bigint) {
  const fraction = String(value % 10000n).padStart(4, "0").replace(/0+$/, "");
  return String(value / 10000n) + (fraction ? "." + fraction : "");
}

export function trimQuantity(raw: string) {
  const value = scaled(raw);
  return value === null ? raw : format(value);
}

export function totals(lines: readonly { unit: string; qty: string }[]) {
  const groups = new Map<string, bigint>();
  for (const line of lines) {
    const qty = scaled(line.qty);
    if (qty === null) return "—";
    groups.set(line.unit, (groups.get(line.unit) ?? 0n) + qty);
  }
  return [...groups].map(([unit, qty]) => format(qty) + " " + unit).join(" · ") || "—";
}

function expand(row: Parent, bom: Bom, budget: number): readonly Detail[] {
  if (!bom.version.trim() || !bom.components.length) throw new Error("BOM 缺少版本或子件");
  if (bom.components.length > maxComponents || bom.components.length > budget)
    throw new Error("每个母件最多 500 个子件，整单最多 5000 个子件");
  const qty = scaled(row.qty);
  if (!qty) throw new Error("任务量须为正数，整数最多 14 位，小数最多 4 位");
  const seen = new Set<string>();
  return bom.components.map(part => {
    if (!part.materialLineId.trim() || seen.has(part.materialLineId) || !part.code.trim() || part.code === bom.code)
      throw new Error("请核对子件行标识和编码");
    seen.add(part.materialLineId);
    const material = scaled(part.materialQty);
    const product = scaled(part.productQty);
    const rate = scaled(part.lossRate, 5);
    const fixed = scaled(part.fixedLossQty);
    if (!material || !product || rate === null || fixed === null) throw new Error("请核对 BOM 用量与损耗");
    // Keep the ratio exact until the batch boundary. Rate units are 0.0001 percent.
    const divisor = product * 1000000n;
    const required = (qty * material * (1000000n + rate) + divisor - 1n) / divisor + fixed;
    if (required >= 10n ** 18n) throw new Error("应领量超限");
    return { ...part, parentLineId: row.id, unitWithLoss: trimQuantity(lossUsage(part)), requiredQty: format(required) };
  });
}

/** Catalog contains the current authorized BOM for each code. No implicit version substitution. */
export function edit(grid: Grid, id: number, patch: Partial<Fields>, catalog: readonly Bom[]): Grid {
  const i = index(grid, id);
  const previous = grid.rows[i];
  const row: Parent = { ...previous, ...patch, error: "" };
  const code = row.code.trim();
  const changed = code !== previous.code.trim();
  const matches = code ? catalog.filter(b => b.code === code) : [];
  row.bom = matches.length === 1 ? matches[0] : undefined;
  if (changed) {
    row.warehouse = row.bom?.warehouse ?? "";
    row.productId = undefined;
    row.departmentCode = "";
    row.departmentName = "";
    row.sourceLineId = "";
  }
  if (!row.bom) {
    row.details = [];
    if (code) row.error = matches.length ? "当前 BOM 不唯一" : "未找到可用 BOM";
  } else {
    try {
      if (row.bom !== previous.bom || row.qty !== previous.qty || !row.details.length) {
        const used = grid.rows.reduce((n, other) => n + (other.id === id ? 0 : other.details.length), 0);
        row.details = expand(row, row.bom, maxTotal - used);
      }
    } catch (error) {
      row.details = [];
      row.error = error instanceof Error ? error.message : "请核对 BOM";
    }
    if (!row.error && row.start && row.due && row.start > row.due) row.error = "完工日期早于开工日期";
    if (!row.error && row.sourceLineId && !row.bom.sources?.some(s => s.id === row.sourceLineId))
      row.error = "源单行与母件不匹配";
  }
  const rows = grid.rows.slice();
  rows[i] = row;
  return { ...grid, rows };
}
