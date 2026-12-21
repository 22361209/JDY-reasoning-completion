import { useProductDictionaryFacet } from "./useProductCategoryFacet";

export function useProductNameFacet() {
  const facet = useProductDictionaryFacet("product-name-list", "名称");
  return {
    names: facet.categories,
    loadingNames: facet.loadingCategories,
    nameMessage: facet.categoryMessage,
    pinnedName: facet.pinnedCategory,
    loadNames: facet.loadCategories,
    resetNames: facet.resetCategories
  };
}
