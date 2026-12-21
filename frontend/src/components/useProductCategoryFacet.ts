import { onBeforeUnmount, ref } from "vue";
import { fetchMasterCandidates } from "../services/masterCandidateApi";
import { categoryStillAvailable, createRequestGuard } from "../modules/master-data/materialNavigation";

export interface ProductCategoryFacet {
  code: string;
  name: string;
}

export function useProductCategoryFacet() {
  const categories = ref<ProductCategoryFacet[]>([]);
  const loadingCategories = ref(false);
  const categoryMessage = ref("");
  const requests = createRequestGuard();

  function resetCategories() {
    requests.invalidate();
    loadingCategories.value = false;
    categoryMessage.value = "";
    categories.value = [];
  }
  onBeforeUnmount(resetCategories);

  async function loadCategories(selected = "", onInvalid?: () => void) {
    const current = requests.begin();
    loadingCategories.value = true;
    categoryMessage.value = "";
    const result = await fetchMasterCandidates("product-category-list", {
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
      categoryMessage.value = result.message || "物料类别加载失败。";
      return;
    }
    categories.value = result.data.rows.map((row) => ({
      code: String(row.code ?? ""),
      name: String(row.name ?? "")
    })).filter((category) => category.name);
    if (result.data.total > categories.value.length) {
      categoryMessage.value = `当前显示 ${categories.value.length} 个类别，共 ${result.data.total} 个；未显示的类别可通过物料关键词继续检索。`;
    }
    if (!selected || !onInvalid) return;
    const valid = await categoryStillAvailable(selected, categories.value.map(row => row.name), result.data.total, async () => {
      const exact = await fetchMasterCandidates("product-category-list", {
        keyword: "", status: "", page: 1, pageSize: 1,
        columnFilters: { name: { operator: "等于", value: selected } }
      });
      if (!exact.ok || !exact.data) return undefined;
      return exact.data.rows.some(row => row.name === selected);
    });
    if (current() && valid === false) onInvalid();
  }

  return {
    resetCategories,
    categories,
    loadingCategories,
    categoryMessage,
    loadCategories
  };
}
