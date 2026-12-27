import type { TableCoreColumn } from "./TableCore.vue";

type Resize = { key: string; width: number };

/** Only the rendered width changes during a drag. Never save viewport space as a preference. */
export function columnWidths(columns: TableCoreColumn[], available: number,
  fillColumn: string | undefined, fillLast: boolean, resize?: Resize) {
  const widths = new Map<string, number>();
  let total = 0;
  for (const column of columns) {
    const width = resize?.key === column.key ? resize.width
      : Math.max(column.minWidth ?? 48, column.width ?? column.minWidth ?? 120);
    widths.set(column.key, width);
    total += width;
  }
  const locked = (c: TableCoreColumn) => c.manualWidth || c.key === resize?.key;
  if (fillLast && !fillColumn && total > available) {
    // Keep a partial next header out from under the settings rail. Never move
    // the previous divider to compensate for a column crossing the viewport.
    let remaining = available;
    for (const c of columns) if (c.fixed) remaining -= widths.get(c.key)!;
    let previous: TableCoreColumn | undefined;
    for (const c of columns) {
      if (c.fixed) continue;
      const width = widths.get(c.key)!;
      if (width > remaining) {
        if (previous && !locked(previous) && !locked(c) && remaining > 0 && remaining <= widths.get(previous.key)!) {
          widths.set(previous.key, widths.get(previous.key)! + remaining);
          total += remaining;
        }
        break;
      }
      remaining -= width;
      previous = c;
    }
  }
  const free = Math.max(0, available - total);
  const target = fillColumn
    ? columns.find(c => c.key === fillColumn) ?? columns.at(-1)
    : fillLast ? columns.filter(c => !c.fixed).at(-1) ?? columns.filter(c => !c.auxiliary).at(-1) : undefined;
  // A filler is outside the column model, so it cannot be reordered, counted or saved.
  const stretch = target && !locked(target);
  if (stretch) widths.set(target.key, widths.get(target.key)! + free);
  return { widths, total: total + free, filler: stretch ? 0 : free };
}
