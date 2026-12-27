import type { TableCoreColumn } from "./TableCore.vue";

export interface ColumnWidth {
  width?: number;
  manualWidth?: boolean;
  /** Live definition, never the viewport-dependent width saved by a drag. */
  defaultWidth?: number;
}

type Resize = { key: string; width: number };

function pixels(column: TableCoreColumn, width = column.width) {
  return Math.max(column.minWidth ?? 48, width ?? column.minWidth ?? 120);
}

/** Each divider depends only on widths up to it and the default space reserved to its right.
 * This keeps the entire prefix still during a drag and after restoring the layout. */
export function columnWidths(columns: TableCoreColumn[], available: number,
  fillColumn: string | undefined, fillLast: boolean, resize?: Resize) {
  const widths = new Map<string, number>();
  const basis = (c: TableCoreColumn) => pixels(c, c.defaultWidth);
  const locked = (c: TableCoreColumn) => c.manualWidth || c.key === resize?.key;
  const target = fillColumn
    ? columns.find(c => c.key === fillColumn) ?? columns.at(-1)
    : fillLast ? columns.filter(c => !c.fixed).at(-1) ?? columns.filter(c => !c.auxiliary).at(-1) : undefined;

  let reserved = columns.reduce((sum, c) => sum + basis(c), 0);
  let total = 0;
  for (const c of columns) {
    reserved -= basis(c);
    let width = resize?.key === c.key ? resize.width : pixels(c);
    if (c === target && !locked(c)) width = Math.max(width, available - total - reserved);
    widths.set(c.key, width);
    total += width;
  }

  // A preferred fill column handles spare space. Edge alignment also applies when the table overflows.
  if (fillLast) {
    // Avoid a clipped header at the settings rail. A change to the next
    // column must not move the preceding divider here either.
    let remaining = available;
    for (const c of columns) {
      if (c.fixed === "left") remaining -= widths.get(c.key)!;
      if (c.fixed === "right") remaining -= basis(c);
    }
    let previous: TableCoreColumn | undefined;
    for (const c of columns) {
      if (c.fixed) continue;
      if (remaining <= 0) break;
      if (basis(c) > remaining && previous && !locked(previous) && remaining <= widths.get(previous.key)!) {
        widths.set(previous.key, widths.get(previous.key)! + remaining);
        total += remaining;
        break;
      }
      remaining -= widths.get(c.key)!;
      previous = c;
    }
  }
  const filler = Math.max(0, available - total);
  return { widths, total: total + filler, filler };
}
