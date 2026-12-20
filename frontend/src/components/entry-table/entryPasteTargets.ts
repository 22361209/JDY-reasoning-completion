import type { EntryLine } from "./types";

export type EntryPasteTargets = (lines: EntryLine[], count: number) =>
  { ok: true; indexes: number[] } | { ok: false; message: string };

interface PasteContext {
  lines: EntryLine[];
  billNo: string;
  storageKey: string;
  filtered: boolean;
  rowVisible: (line: EntryLine, index: number) => boolean;
}

function visibleTargets(context: PasteContext, startIndex: number) {
  const targets: { index: number; line: EntryLine }[] = [];
  for (let index = startIndex; index < context.lines.length; index++) {
    const line = context.lines[index];
    if (context.rowVisible(line, index)) targets.push({ index, line });
  }
  return targets;
}

/** Check the same original targets after lookup and again after any conflict dialog. */
export function captureEntryPasteTargets(startIndex: number, context: () => PasteContext | null): EntryPasteTargets {
  const initial = context();
  const targets = initial ? visibleTargets(initial, startIndex) : [];
  const changed = { ok: false, message: "单据、可编辑行或筛选范围已变化，本次粘贴已取消。" } as const;
  return (lines, count) => {
    const current = context();
    if (!initial || !current || current.lines !== lines || initial.lines !== lines
      || current.billNo !== initial.billNo || current.storageKey !== initial.storageKey
      || current.filtered !== initial.filtered || targets[0]?.index !== startIndex) return changed;
    const now = visibleTargets(current, startIndex);
    if (now.length !== targets.length || now.some(({ index, line }, offset) =>
      index !== targets[offset].index || line !== targets[offset].line
    )) return changed;
    if (current.filtered && count > targets.length) {
      return {
        ok: false,
        message: `从当前行起仅有 ${targets.length} 条可见分录，无法粘贴 ${count} 行。请减少粘贴行数或清除筛选后重试。`
      };
    }
    // Appending beyond the original document is only allowed with no active filters.
    return { ok: true, indexes: Array.from({ length: count }, (_, i) => targets[i]?.index ?? startIndex + i) };
  };
}
