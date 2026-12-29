import type { ProductCategoryFacet } from "../../../components/useProductCategoryFacet";

// Compare exact integer strings, including codes exceeding Number.MAX_SAFE_INTEGER.
export function compareCategoryCode(a: {code:string}, b: {code:string}) {
  if (!/^[0-9]+$/.test(a.code) || !/^[0-9]+$/.test(b.code)) return a.code.localeCompare(b.code);
  const left = a.code.replace(/^0+(?=\d)/, ""), right = b.code.replace(/^0+(?=\d)/, "");
  return left.length-right.length || (left < right ? -1 : left > right ? 1 : 0)
    || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0);
}

export function parentOptions(rows: ProductCategoryFacet[], self = "") {
  const byCode = new Map(rows.map(row => [row.code,row]));
  return [...rows].sort(compareCategoryCode).flatMap(row => {
    const path = [];
    const seen = new Set([self]);
    let node: ProductCategoryFacet | undefined = row;
    while (node) {
      if (seen.has(node.code)) return [];
      seen.add(node.code);
      path.push(node.name);
      node = node.parentCode ? byCode.get(node.parentCode) : undefined;
    }
    return [{code:row.code, label:path.reverse().join(" / ")}];
  });
}

// Start a second walk at unvisited nodes to retain rootless cycles.
export function categoryTree(items: ProductCategoryFacet[], closed: ReadonlySet<string>, search: string) {
  items = [...items].sort(compareCategoryCode);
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
