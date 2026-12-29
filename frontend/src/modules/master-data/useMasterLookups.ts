import { onScopeDispose, reactive, ref, shallowRef, watch } from "vue";
import { fetchCasefoldCandidateRows, fetchMasterCandidates } from "../../services/masterCandidateApi";
import { useSessionStore } from "../../stores/session";
import { productFormError } from "./product/validation";
import type { MasterDataField } from "./types";

interface LookupOption {
  categoryId?: string;
  template?: Record<string, unknown>;
  value: string;
  label: string;
  secondary: string;
  searchText: string;
}

interface LookupForm {
  recordId?: string;
  open?: boolean;
  masterType: string;
  canMaintain?: boolean;
  persisted?: boolean;
  copiedWithoutAttachments?: boolean;
  fields: MasterDataField[];
  form: Record<string, string>;
  originalForm: Record<string, string>;
}

interface FormActions {
  updateField(name: string, value: string, categoryId?: string): void;
  isFieldDisabled(field: MasterDataField): boolean;
  isFieldVisible(field: MasterDataField): boolean;
  isFieldRequired(field: MasterDataField): boolean;
  clearInactiveFields(): void;
  canSave(): boolean;
  save(): void;
}

// Keep user intent with the draft, including when its tab is temporarily unmounted.
const touched = new WeakMap<object, Set<string>>();
export function categoryDefaults(row: Record<string, unknown>, manual: ReadonlySet<string>, persisted = false, copy = false) {
  const patch: Record<string,string> = {};
  if (persisted || copy) return patch;
  for (const key of ["catalogVisible","isPurchase","isSale","isInventory","isProduce","isSubcontract","unit","defaultWarehouseCode"]) {
    const source = key === "unit" ? "defaultUnitCode" : key === "defaultWarehouseCode" ? key
      : "default" + key[0].toUpperCase() + key.slice(1);
    if (!manual.has(key) && row[source] != null && row[source] !== "") patch[key] = String(row[source]);
  }
  return patch;
}

export function useMasterLookups(props: LookupForm, actions: FormActions) {
  const { updateField, isFieldDisabled, isFieldVisible, isFieldRequired, clearInactiveFields, canSave, save } = actions;
  function manualUpdate(name: string, value: string, id?: string) {
    invalidateSave();
    if (props.masterType === "product") {
      const fields = touched.get(props.form) ?? new Set<string>();
      fields.add(name);
      touched.set(props.form,fields);
    }
    updateField(name,value,id);
  }
  function nameScope(field: MasterDataField): Record<string,{operator:string;value:string}> {
    return field.lookup?.listKey === "product-name-list" && props.form.categoryId
      ? { categoryId: {operator:"等于",value:props.form.categoryId} } : {};
  }
  const picker = shallowRef<MasterDataField>();
  const blurTimers: Record<string, number> = {};
  const reads = new Map<string, AbortController>();

  function abortRead(name: string) {
    const current = reads.get(name);
    if (!current) return;
    reads.delete(name);
    lookupRequestSeq[name] += 1;
    lookupLoading[name] = false;
    current.abort();
  }

  function startRead(name: string) {
    abortRead(name);
    const controller = new AbortController();
    reads.set(name, controller);
    const timer = setTimeout(() => controller.abort(), 15000);
    const aborted = new Promise<never>((_, reject) => {
      controller.signal.addEventListener("abort", () => {
        clearTimeout(timer);
        reject(new Error("查询超时，请重试。"));
      }, { once: true });
    });
    return {
      signal: controller.signal,
      untilDeadline<T>(request: Promise<T>) { return Promise.race([request, aborted]); },
      finish() {
        clearTimeout(timer);
        if (reads.get(name) === controller) reads.delete(name);
      }
    };
  }

  const lookupOptions = reactive<Record<string, LookupOption[]>>({});
  const lookupTotals = reactive<Record<string, number>>({});
  const lookupLoading = reactive<Record<string, boolean>>({});
  const activeLookupField = ref("");
  const lookupHighlightIndex = ref(0);
  const localError = ref("");
  const lookupRequestSeq: Record<string, number> = {};
  const lookupLoadingRequestSeq: Record<string, number | undefined> = {};
  const lookupValidationSeq: Record<string, number> = {};
  const lookupQueryTimers: Record<string, number | undefined> = {};
  let saveValidationSeq = 0;

  async function queryLookupOptions(
    field: MasterDataField,
    keyword: string,
    options: { showLoading: boolean; updateCache: boolean; exactField?: string }
  ): Promise<{ options: LookupOption[]; total: number; error: string; stale: boolean }> {
    const lookup = field.lookup;
    if (!lookup) {
      return { options: [], total: 0, error: "", stale: false };
    }
    const read = startRead(field.name);
    const requestSeq = (lookupRequestSeq[field.name] ?? 0) + 1;
    lookupRequestSeq[field.name] = requestSeq;
    lookupLoadingRequestSeq[field.name] = requestSeq;
    lookupLoading[field.name] = options.showLoading;
    try {
      const result = await read.untilDeadline(fetchMasterCandidates(lookup.listKey, {
        keyword: options.exactField ? "" : keyword,
        page: 1,
        pageSize: options.exactField ? 2 : lookup.pageSize ?? 24,
        columnFilters: options.exactField ? { ...nameScope(field), [options.exactField]: { operator: "等于", value: keyword } } : nameScope(field)
      }, read.signal));
      if (requestSeq !== lookupRequestSeq[field.name]) {
        return { options: [], total: 0, error: "", stale: true };
      }
      if (read.signal.aborted) throw new Error("查询超时，请重试。");
      if (!result.ok || !result.data) {
        if (options.updateCache) {
          lookupOptions[field.name] = [];
          lookupTotals[field.name] = 0;
        }
        return { options: [], total: 0, error: result.message || `${field.label}资料加载失败。`, stale: false };
      }
      const fetchedOptions = result.data.rows.map((row) => rowToLookupOption(field, row));
      if (options.updateCache) {
        lookupOptions[field.name] = fetchedOptions;
        lookupTotals[field.name] = result.data.total;
      }
      return { options: fetchedOptions, total: result.data.total, error: "", stale: false };
    } catch {
      return { options: [], total: 0, error: read.signal.aborted ? "查询超时，请重试。" : "资料查询失败，请重试。",
        stale: requestSeq !== lookupRequestSeq[field.name] };
    } finally {
      read.finish();
      if (lookupLoadingRequestSeq[field.name] === requestSeq && lookupRequestSeq[field.name] === requestSeq) {
        lookupLoadingRequestSeq[field.name] = undefined;
        lookupLoading[field.name] = false;
      }
    }
  }

  function rowToLookupOption(field: MasterDataField, row: Record<string, unknown>): LookupOption {
    const lookup = field.lookup;
    const valueField = lookup?.valueField ?? "code";
    const displayFields = lookup?.displayFields ?? ["code", "name"];
    const searchFields = lookup?.searchFields ?? [];
    const value = String(row[valueField] ?? "").trim();
    const displayValues = displayFields
      .map((name) => String(row[name] ?? "").trim())
      .filter(Boolean);
    const uniqueDisplays = Array.from(new Set(displayValues));
    const label = uniqueDisplays.filter((item) => item !== value).join(" / ");
    const secondary = searchFields
      .map((name) => String(row[name] ?? "").trim())
      .filter(Boolean)
      .join(" / ");
    return {
      template: lookup?.listKey === "product-category-list" ? row : undefined,
      categoryId: lookup?.listKey === "product-category-list" ? String(row.id ?? "") : undefined,
      value,
      label,
      secondary,
      searchText: normalizeLookupText([value, ...uniqueDisplays, secondary].join(" "))
    };
  }

  function allLookupOptions(field: MasterDataField) {
    const dynamicOptions = lookupOptions[field.name] ?? [];
    if (field.lookup) return dynamicOptions;
    const staticOptions = (field.suggestions ?? []).map((suggestion) => ({
      value: suggestion,
      label: "",
      secondary: "",
      searchText: normalizeLookupText(suggestion)
    }));
    const deduped = new Map<string, LookupOption>();
    staticOptions.forEach((option) => {
      const key = normalizeLookupText(option.value);
      if (option.value && !deduped.has(key)) {
        deduped.set(key, option);
      }
    });
    return Array.from(deduped.values());
  }

  function filteredLookupOptions(field: MasterDataField) {
    const keyword = normalizeLookupText(props.form[field.name] ?? "");
    const options = allLookupOptions(field);
    if (field.lookup) return options.slice(0, 24);
    if (!keyword) {
      return options.slice(0, 24);
    }
    return options.filter((option) => option.searchText.includes(keyword)).slice(0, 24);
  }

  function lookupMessage(field: MasterDataField) {
    if (!field.lookup) return "";
    if (lookupLoading[field.name]) return "正在查询可选资料…";
    const total = lookupTotals[field.name] ?? 0;
    const shown = filteredLookupOptions(field).length;
    return total > shown ? `当前显示 ${shown} 条，共 ${total} 条；请输入更精确的编码或名称。` : "";
  }

  function normalizeLookupText(value: string) {
    return value.trim().toLowerCase();
  }

  function isLookupOpen(field: MasterDataField) {
    return activeLookupField.value === field.name && !isFieldDisabled(field);
  }

  function beginPresetLookup(field: MasterDataField) {
    activeLookupField.value = "";
    lookupValidationSeq[field.name] = (lookupValidationSeq[field.name] ?? 0) + 1;
    saveValidationSeq += 1;
    localError.value = "";
  }

  function openLookup(field: MasterDataField, text = props.form[field.name] ?? "") {
    if (isFieldDisabled(field)) {
      return;
    }
    saveValidationSeq += 1;
    activeLookupField.value = field.name;
    lookupValidationSeq[field.name] = (lookupValidationSeq[field.name] ?? 0) + 1;
    lookupHighlightIndex.value = 0;
    localError.value = "";
    if (field.lookup) scheduleLookupQuery(field, text);
  }

  function handleLookupInput(field: MasterDataField, value: string) {
    if (isFieldDisabled(field)) {
      return;
    }
    manualUpdate(field.name, value);
    openLookup(field, value);
  }

  function scheduleLookupQuery(field: MasterDataField, keyword: string) {
    if (!field.lookup) {
      return;
    }
    abortRead(field.name);
    const pendingTimer = lookupQueryTimers[field.name];
    if (pendingTimer !== undefined) {
      window.clearTimeout(pendingTimer);
    }
    lookupRequestSeq[field.name] = (lookupRequestSeq[field.name] ?? 0) + 1;
    lookupOptions[field.name] = [];
    lookupTotals[field.name] = 0;
    lookupLoading[field.name] = true;
    lookupQueryTimers[field.name] = window.setTimeout(async () => {
      lookupQueryTimers[field.name] = undefined;
      const result = await queryLookupOptions(field, keyword, {
        showLoading: true,
        updateCache: true
      });
      if (result.stale) {
        return;
      }
      if (activeLookupField.value === field.name) {
        lookupHighlightIndex.value = result.options.length > 0 ? 0 : -1;
        if (result.error) {
          localError.value = result.error;
        }
      }
    }, 180);
  }

  function closeLookupLater(field: MasterDataField) {
    if (isFieldDisabled(field)) {
      return;
    }
    cancelLookupQueryTimer(field.name);
    const rawValue = String(props.form[field.name] ?? "");
    const validationSeq = (lookupValidationSeq[field.name] ?? 0) + 1;
    lookupValidationSeq[field.name] = validationSeq;
    clearTimeout(blurTimers[field.name]);
    blurTimers[field.name] = window.setTimeout(async () => {
      if (isFieldDisabled(field) || validationSeq !== lookupValidationSeq[field.name]
        || normalizeLookupText(props.form[field.name] ?? "") !== normalizeLookupText(rawValue)) {
        return;
      }
      // Older records may carry only a department name. Focusing and leaving an
      // unchanged value must not guess its identity or turn it into a new edit.
      if (props.persisted && props.masterType === "product" && field.name === "defaultWorkshop"
        && rawValue === String(props.originalForm[field.name] ?? "")) {
        if (activeLookupField.value === field.name) activeLookupField.value = "";
        return;
      }
      const result = await resolveLookupOptionExactly(field, rawValue);
      if (isFieldDisabled(field) || validationSeq !== lookupValidationSeq[field.name]
        || normalizeLookupText(props.form[field.name] ?? "") !== normalizeLookupText(rawValue)) {
        return;
      }
      if (result.stale) {
        return;
      }
      const resolved = result.option;
      if (resolved) {
        updateField(field.name, resolved.value, resolved.categoryId);
        if (field.name === "category") applyCategoryDefaults(resolved);
        localError.value = "";
      } else if (result.error) {
        localError.value = result.error;
      } else if (isStrictLookup(field) && String(props.form[field.name] ?? "").trim()) {
        localError.value = `${field.label}需要从已维护资料中选择。`;
      }
      if (activeLookupField.value === field.name) {
        activeLookupField.value = "";
      }
    }, 120);
  }

  function moveLookupHighlight(field: MasterDataField, offset: number) {
    const options = filteredLookupOptions(field);
    if (!options.length) {
      lookupHighlightIndex.value = 0;
      return;
    }
    lookupHighlightIndex.value = (lookupHighlightIndex.value + offset + options.length) % options.length;
  }

  function confirmLookupHighlight(field: MasterDataField) {
    const option = filteredLookupOptions(field)[lookupHighlightIndex.value];
    if (option) {
      selectLookupOption(field, option);
      return;
    }
    if (field.lookup) return;
    const resolved = resolveLookupOption(field, props.form[field.name] ?? "");
    if (resolved) {
      selectLookupOption(field, resolved);
    }
  }

  function selectLookupOption(field: MasterDataField, option: LookupOption) {
    if (isFieldDisabled(field)) {
      return;
    }
    lookupValidationSeq[field.name] = (lookupValidationSeq[field.name] ?? 0) + 1;
    saveValidationSeq += 1;
    cancelLookupQueryTimer(field.name);
    manualUpdate(field.name, option.value, option.categoryId);
    if (field.name === "category") applyCategoryDefaults(option);
    activeLookupField.value = "";
    lookupHighlightIndex.value = 0;
    localError.value = "";
  }

  function applyCategoryDefaults(option: LookupOption) {
    if (props.masterType === "product" && option.template && option.categoryId) {
      const defaults = categoryDefaults(option.template,touched.get(props.form) ?? new Set(),
        props.persisted,props.copiedWithoutAttachments);
      for (const [key,value] of Object.entries(defaults)) {
        cancelLookupQueryTimer(key);
        lookupValidationSeq[key] = (lookupValidationSeq[key] ?? 0) + 1;
        updateField(key,value);
      }
    }
  }

  function resolveLookupOption(field: MasterDataField, rawValue: string) {
    const value = normalizeLookupText(rawValue);
    if (!value) {
      return null;
    }
    return allLookupOptions(field).find((option) => lookupOptionMatchesExactly(option, value)) ?? null;
  }

  async function resolveLookupOptionExactly(field: MasterDataField, rawValue: string) {
    const value = normalizeLookupText(rawValue);
    if (!value) {
      return { option: null, error: "", stale: false };
    }
    if (!field.lookup) {
      return { option: resolveLookupOption(field, rawValue), error: "", stale: false };
    }
    if (field.lookup.listKey === "product-category-list" && props.masterType === "product") {
      const id = props.form.categoryId;
      const matches = new Map<string, LookupOption>();
      for (const exactField of id ? ["id"] : ["name", "code"]) {
        const result = await queryLookupOptions(field, id || rawValue.trim(), { showLoading: false, updateCache: false, exactField });
        if (result.stale || result.error) return { option: null, error: result.error, stale: result.stale };
        for (const option of result.options) {
          if (option.categoryId) matches.set(option.categoryId, option);
        }
      }
      const option = matches.values().next().value;
      if (matches.size > 1 || (id && (option?.categoryId !== id || option.value !== rawValue.trim()))) {
        return { option: null, error: "物料分类有歧义或已变更，请从列表重新选择。", stale: false };
      }
      return { option: option ?? null, error: "", stale: false };
    }
    const exactFields = [...new Set([field.lookup.valueField ?? "code",
      ...[...(field.lookup.displayFields ?? ["code", "name"]), ...(field.lookup.searchFields ?? [])]
        .filter(name => name === "code" || name === "name")])];
    for (const exactField of exactFields) {
      const result = await queryLookupOptions(field, rawValue.trim(), { showLoading: false, updateCache: false, exactField });
      if (result.stale) return { option: null, error: "", stale: true };
      if (result.error) return { option: null, error: result.error, stale: false };
      if (result.total > 1) return { option: null, error: `${field.label}存在同名资料，请使用唯一编码。`, stale: false };
      const option = result.options.find((candidate) => lookupOptionMatchesExactly(candidate, value)) ?? null;
      if (option) return { option, error: "", stale: false };
    }
    if (field.lookup.listKey === "product-name-list" && props.form.categoryId)
      return { option: null, error: "物料名称不在当前分类的可选范围，请重新选择或调整该名称的适用分类。", stale: false };
    const read = startRead(field.name);
    const requestSeq = (lookupRequestSeq[field.name] ?? 0) + 1;
    lookupRequestSeq[field.name] = requestSeq;
    lookupLoadingRequestSeq[field.name] = requestSeq;
    lookupLoading[field.name] = true;
    try {
      const rows = await read.untilDeadline(fetchCasefoldCandidateRows(field.lookup.listKey,
        exactFields.map(exactField => ({ field: exactField, value: rawValue.trim() })), "all", read.signal));
      if (read.signal.aborted) throw new Error("查询超时，请重试。");
      if (requestSeq !== lookupRequestSeq[field.name]) return { option: null, error: "", stale: true };
      const option = rows[0] ? rowToLookupOption(field, rows[0]) : null;
      return { option, error: "", stale: false };
    } catch (error) {
      if (requestSeq !== lookupRequestSeq[field.name]) return { option: null, error: "", stale: true };
      return { option: null, error: error instanceof Error ? error.message : `${field.label}资料查询失败。`, stale: false };
    } finally {
      read.finish();
      if (lookupLoadingRequestSeq[field.name] === requestSeq && lookupRequestSeq[field.name] === requestSeq) {
        lookupLoadingRequestSeq[field.name] = undefined;
        lookupLoading[field.name] = false;
      }
    }
  }

  function lookupOptionMatchesExactly(option: LookupOption, normalizedValue: string) {
    const labelParts = option.label.split(" / ").map(normalizeLookupText);
    return normalizeLookupText(option.value) === normalizedValue
      || labelParts.includes(normalizedValue)
      || normalizeLookupText(option.secondary) === normalizedValue;
  }

  function isStrictLookup(field: MasterDataField) {
    if (field.lookup) {
      return field.lookup.strict !== false;
    }
    return Boolean(field.strictSuggestions);
  }

  async function requestSave() {
    if (!canSave()) {
      return;
    }
    localError.value = "";
    clearInactiveFields();
    if (props.masterType === "productCategory" && props.form.code && !/^[0-9]{1,80}$/.test(props.form.code)) {
      localError.value = "分类编码只能填写 1 至 80 位数字。";
      return;
    }
    const missingField = props.fields.find((field) => isFieldVisible(field)
      && !isFieldDisabled(field)
      && isFieldRequired(field)
      && !String(props.form[field.name] ?? "").trim());
    if (missingField) {
      localError.value = `${missingField.label}不能为空。`;
      return;
    }
    for (const field of props.fields) {
      if (!field.nonNegativeInteger || !isFieldVisible(field) || isFieldDisabled(field)) continue;
      const value = String(props.form[field.name] ?? "").trim();
      if (value && (!/^\d+$/.test(value) || Number(value) > 2147483647)) {
        localError.value = `${field.label}必须为非负整数。`;
        return;
      }
    }
    if (props.masterType === "product") {
      localError.value = productFormError(props.form, props.persisted ? props.originalForm : undefined);
      if (localError.value) return;
    }
    const validationSeq = saveValidationSeq + 1;
    saveValidationSeq = validationSeq;
    const strictFields = props.fields.filter((field) => {
      if (field.name === "status" || !isFieldVisible(field) || !isStrictLookup(field)
        || isFieldDisabled(field)) {
        return false;
      }
      const value = String(props.form[field.name] ?? "").trim();
      if (!value) {
        return false;
      }
      if (props.masterType === "product" && (field.name === "name" || field.name === "category")) return true;
      if ((props.masterType !== "product" || props.persisted) && String(props.originalForm[field.name] ?? "") === String(props.form[field.name] ?? "")) {
        return false;
      }
      return true;
    });
    for (const field of strictFields) {
      cancelLookupQueryTimer(field.name);
      lookupValidationSeq[field.name] = (lookupValidationSeq[field.name] ?? 0) + 1;
      const value = String(props.form[field.name] ?? "").trim();
      const result = await resolveLookupOptionExactly(field, value);
      if (validationSeq !== saveValidationSeq) {
        return;
      }
      if (result.stale) {
        return;
      }
      if (result.error) {
        localError.value = result.error;
        activeLookupField.value = field.name;
        return;
      }
      if (!result.option) {
        localError.value = `${field.label}需要从已维护资料中选择。`;
        activeLookupField.value = field.name;
        return;
      }
      updateField(field.name, result.option.value, result.option.categoryId);
      if (field.name==="category" && !props.persisted && !props.copiedWithoutAttachments
          && result.option.template?.defaultCatalogVisible!=null && !touched.get(props.form)?.has("catalogVisible"))
        updateField("catalogVisible",String(result.option.template.defaultCatalogVisible));
    }
    if (canSave() && validationSeq === saveValidationSeq) {
      activeLookupField.value = "";
      save();
    }
  }

  function cancelPendingLookupQueries() {
    const fieldNames = new Set([
      ...Object.keys(lookupQueryTimers),
      ...Object.keys(lookupRequestSeq),
      ...Object.keys(lookupValidationSeq)
    ]);
    fieldNames.forEach((fieldName) => {
      abortRead(fieldName);
      clearTimeout(blurTimers[fieldName]);
      const timer = lookupQueryTimers[fieldName];
      if (timer !== undefined) {
        window.clearTimeout(timer);
        lookupQueryTimers[fieldName] = undefined;
      }
      lookupRequestSeq[fieldName] = (lookupRequestSeq[fieldName] ?? 0) + 1;
      lookupLoadingRequestSeq[fieldName] = undefined;
      lookupValidationSeq[fieldName] = (lookupValidationSeq[fieldName] ?? 0) + 1;
      lookupLoading[fieldName] = false;
    });
    saveValidationSeq += 1;
  }

  function cancelLookupQueryTimer(fieldName: string) {
    abortRead(fieldName);
    const timer = lookupQueryTimers[fieldName];
    if (timer !== undefined) {
      window.clearTimeout(timer);
      lookupQueryTimers[fieldName] = undefined;
      lookupLoading[fieldName] = false;
    }
  }

  function invalidateSave() {
    saveValidationSeq += 1;
  }

  function openPicker(field: MasterDataField) {
    if (!field.lookup || isFieldDisabled(field)) return;
    cancelLookupQueryTimer(field.name);
    beginPresetLookup(field);
    picker.value = field;
  }

  function pickRow(row: Record<string, unknown>) {
    const field = picker.value;
    if (field) selectLookupOption(field, rowToLookupOption(field, row));
    picker.value = undefined;
  }

  const session = useSessionStore();
  watch([() => props.recordId, () => props.form, () => props.open, session.accountSetId,
    session.masterDataSessionKey, () => props.canMaintain], () => {
    cancelPendingLookupQueries();
    picker.value = undefined;
    activeLookupField.value = "";
    localError.value = "";
    for (const name of Object.keys(lookupOptions)) delete lookupOptions[name];
  }, { flush: "sync" });
  onScopeDispose(cancelPendingLookupQueries);

  return {
    manualUpdate, localError, picker, openPicker, pickRow, beginPresetLookup, closeLookupLater, rowToLookupOption,
    selectLookupOption, isLookupOpen, lookupLoading, filteredLookupOptions, lookupMessage, lookupHighlightIndex,
    openLookup, handleLookupInput, moveLookupHighlight, confirmLookupHighlight, requestSave, invalidateSave
  };
}
