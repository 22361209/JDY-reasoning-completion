import type { ProductCategoryFacet } from "../../../components/useProductCategoryFacet";

// Preserve the server sort order. Start a second walk at unvisited nodes to retain rootless cycles.
export function categoryTree(items: ProductCategoryFacet[], closed: ReadonlySet<string>, search: string) {
  const known = new Map(items.map(row => [row.code,row]));
  const children = new Map<string,ProductCategoryFacet[]>();
  const roots: ProductCategoryFacet[] = [];
  for (const row of items) {
    if (row.parentCode && known.has(row.parentCode)) {
      const list = children.get(row.parentCode) ?? [];
      list.push(row);
      children.set(row.parentCode,list);
    } else roots.push(row);
  }
  const query = search.trim().toLowerCase();
  const matches = new Set<string>();
  if (query) for (const item of items) {
    if (!(item.name + " " + item.code).toLowerCase().includes(query)) continue;
    let row: ProductCategoryFacet | undefined = item;
    while (row && !matches.has(row.code)) {
      matches.add(row.code);
      row = row.parentCode ? known.get(row.parentCode) : undefined;
    }
  }
  const seen = new Set<string>();
  const result: {row:ProductCategoryFacet; depth:number; branch:boolean; expanded:boolean}[] = [];
  for (const root of [...roots,...items]) {
    const stack = [{row:root,depth:0,visible:true}];
    while (stack.length) {
      const {row,depth,visible} = stack.pop()!;
      if (seen.has(row.code)) continue;
      seen.add(row.code);
      const subs = (children.get(row.code) ?? []).filter(child=>!seen.has(child.code));
      const expanded = !!query || !closed.has(row.code);
      if (visible && (!query || matches.has(row.code))) result.push({row,depth,branch:!!subs.length,expanded});
      for (const child of subs.reverse()) stack.push({row:child,depth:depth+1,visible:visible && expanded});
    }
  }
  return result;
}
