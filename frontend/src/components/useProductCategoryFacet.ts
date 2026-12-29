import { compareCategoryCode } from "../modules/master-data/product/categoryTree";
import { ref } from "vue";
import { fetchMasterCandidates } from "../services/masterCandidateApi";
import { useReadChannel } from "../modules/master-data/useReadChannel";

export interface ProductCategoryFacet {
  id: string;
  code: string;
  name: string;
  parentCode?: string;
  pending?: boolean;
}

export function useProductCategoryFacet() {
  return useProductDictionaryFacet("product-category-list", "分类");
}

export function useProductDictionaryFacet(listKey: "product-category-list" | "product-name-list", label: string) {
  const categories = ref<ProductCategoryFacet[]>([]);
  const categoryMessage = ref("");
  const pinnedCategory = ref<ProductCategoryFacet>();
  const read = useReadChannel(15000);

  function resetCategories() {
    read.cancel();
    pinnedCategory.value = undefined;
    categoryMessage.value = "";
    categories.value = [];
  }

  function loadCategories(selected = "", onInvalid?: () => void, categoryTreeId = "") {
    resetCategories();
    pinnedCategory.value = selected ? { name: selected, id: "", code: "", pending: true } : undefined;
    return read.run(async signal => {
      const items: ProductCategoryFacet[] = [];
      const seen = new Set<string>();
      for (let page = 1; ; page++) {
        signal.throwIfAborted();
        const result = await fetchMasterCandidates(listKey, {
          keyword: "", page, pageSize: 500,
          columnFilters: {
            auditStatus: { operator: "等于", value: "已审核" },
            status: { operator: "等于", value: "启用" },
            ...(categoryTreeId ? { categoryTreeId: {operator:"等于",value:categoryTreeId} } : {})
          }
        },signal);
        if (!result.ok || !result.data) throw Error(result.message || `物料${label}加载失败。`);
        for (const row of result.data.rows) {
          const id = String(row.id ?? "");
          if (!id || seen.has(id)) throw Error(`${label}列表已变化，请刷新。`);
          seen.add(id);
          items.push({id,code:String(row.code),name:String(row.name),parentCode:String(row.parentCode ?? "")});
        }
        if (items.length === result.data.total) return items;
        if (!result.data.rows.length || items.length > result.data.total) throw Error(`${label}列表已变化，请刷新。`);
      }
    }, items => {
      pinnedCategory.value = undefined;
      categories.value = listKey === "product-category-list" ? items.sort(compareCategoryCode) : items;
      if (selected && !items.some(row => row.name === selected)) onInvalid?.();
    }, error => { categoryMessage.value = error instanceof Error ? error.message : `${label}加载失败。`; });
  }

  return { pinnedCategory, resetCategories, categories, loadingCategories:read.loading, categoryMessage, loadCategories };
}
