import { onBeforeUnmount, ref } from "vue";
import { fetchMasterCandidates } from "../services/masterCandidateApi";
import { categoryStillAvailable, createRequestGuard } from "../modules/master-data/materialNavigation";

export interface ProductCategoryFacet {
  code: string;
  name: string;
  pending?: boolean;
}

export function useProductCategoryFacet() {
  return useProductDictionaryFacet("product-category-list", "类别");
}

export function useProductDictionaryFacet(listKey: "product-category-list" | "product-name-list", label: string) {
  const categories = ref<ProductCategoryFacet[]>([]);
  const loadingCategories = ref(false);
  const categoryMessage = ref("");
  const pinnedCategory = ref<ProductCategoryFacet>();
  const requests = createRequestGuard();

  function resetCategories() {
    requests.invalidate();
    pinnedCategory.value = undefined;
    loadingCategories.value = false;
    categoryMessage.value = "";
    categories.value = [];
  }
  onBeforeUnmount(resetCategories);

  async function loadCategories(selected = "", onInvalid?: () => void) {
    const current = requests.begin();
    pinnedCategory.value = selected ? { name: selected, code: "", pending: true } : undefined;
    loadingCategories.value = true;
    categoryMessage.value = "";
    const result = await fetchMasterCandidates(listKey, {
      keyword: "",
      status: "",
      page: 1,
      pageSize: 500,
      columnFilters: {
        auditStatus: { operator: "等于", value: "已审核" },
        status: { operator: "等于", value: "启用" }
      }
    });
    if (!current()) {
      return;
    }
    loadingCategories.value = false;
    if (!result.ok || !result.data) {
      categories.value = [];
      categoryMessage.value = result.message || `物料${label}加载失败。`;
      return;
    }
    categories.value = result.data.rows.map((row) => ({
      code: String(row.code ?? ""),
      name: String(row.name ?? "")
    })).filter((category) => category.name);
    if (result.data.total > categories.value.length) {
      categoryMessage.value = `当前显示 ${categories.value.length} 个${label}，共 ${result.data.total} 个；未显示的${label}可通过物料关键词继续检索。`;
    }
    if (!selected || !onInvalid) return;
    let exactCode = "";
    const valid = await categoryStillAvailable(selected, categories.value.map(row => row.name), result.data.total, async () => {
      const exact = await fetchMasterCandidates(listKey, {
        keyword: "", status: "", page: 1, pageSize: 1,
        columnFilters: { name: { operator: "等于", value: selected } }
      });
      if (!exact.ok || !exact.data) return undefined;
      const match = exact.data.rows.find(row => row.name === selected);
      exactCode = String(match?.code ?? "");
      return Boolean(match);
    });
    if (!current()) return;
    if (valid !== undefined) {
      pinnedCategory.value = valid && !categories.value.some(row => row.name === selected)
        ? { name: selected, code: exactCode } : undefined;
    }
    if (valid === false) onInvalid();
  }

  return {
    pinnedCategory,
    resetCategories,
    categories,
    loadingCategories,
    categoryMessage,
    loadCategories
  };
}
