import { PERMISSIONS } from "../../../shared/standards/permissions/permissionCatalog.generated.ts"
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { useSessionStore } from "../../../stores/session";
import { accountRequest, policyUnavailable, sourceGuide, validatePurchaseSources } from "../../system/business-params/businessParamsApi";
import { initialPurchaseInForm } from "../../../app/documentModel";
import { useDocumentModule } from "../../documents/useDocumentModule";

export function usePurchaseInDocument(options: Parameters<typeof useDocumentModule>[1]) {
  const session = useSessionStore();
  const policy = ref<boolean>();
  const loadError = ref("");
  const document = useDocumentModule({
    validateSources(form, lines) {
      return validatePurchaseSources(form, lines, async () => {
        if (policy.value === undefined) await refresh();
        return policy.value;
      });
    },
    documentType: "purchaseIn",
    saveType: "purchaseIn",
    reloadAfterLifecycle: true,
    outputType: "purchaseIn",
    title: "采购入库单",
    testPrefix: "purchase-in",
    partyKind: "supplier",
    partyLabel: "供应商",
    auditPermission: PERMISSIONS.PURCHASE_IN_AUDIT,
    billPrefix: "CGRK",
    defaultDepartment: "采购部",
    defaultPartyCode: "",
    defaultUnitPrice: null,
    showTaxColumns: true,
    sourceTraceType: "purchaseOrder",
    reversible: true,
    allowDraftDelete: true,
    initialForm: initialPurchaseInForm,
    riskySummaryTitle: "采购入库单",
	    redReverseImpact: "红冲将生成负数采购入库草稿，在原单关联红字单；审核红字单后才回退采购订单已入库数量、重算入库状态。",
    reverseImpact: "反审核将冲销采购入库库存流水，回退采购订单已入库数量，并重算入库状态。"
  }, options);
  let controller: AbortController | undefined;
  async function refresh() {
    controller?.abort();
    if (document.message.value === policyUnavailable) document.message.value = "";
    policy.value = undefined;
    loadError.value = "";
    const account = session.accountSetId.value;
    if (!account || !document.canCreate.value) return;
    controller = new AbortController();
    const signal = controller.signal;
    try {
      const allowed = await accountRequest(account,signal,() => session.accountSetId.value).direct();
      if (!signal.aborted && session.accountSetId.value === account) policy.value = allowed;
    } catch (error) {
      if (!signal.aborted && session.accountSetId.value === account)
        loadError.value = error instanceof Error ? error.message : "无法读取采购入库规则，请重试保存。";
    }
  }
  watch([session.accountSetId,session.masterDataSessionKey,document.canCreate],refresh,{immediate:true,flush:"sync"});
  window.addEventListener("purchase-policy-changed",refresh);
  onBeforeUnmount(() => { controller?.abort(); window.removeEventListener("purchase-policy-changed",refresh); });
  const policyMessage = computed(() => document.isDraft.value && !document.form.redSourceBillNo
    ? (loadError.value && document.message.value !== policyUnavailable ? loadError.value : "")
      || (policy.value === false && document.message.value !== sourceGuide ? sourceGuide : "") : "");
  const canRetryPolicy = computed(() => !!loadError.value && document.canEdit.value);
  return {...document, policyMessage, canRetryPolicy, refreshPolicy: refresh};
}
