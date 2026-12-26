import { computed, onBeforeUnmount, ref, watch } from "vue";
import { useSessionStore } from "../../../stores/session";
import { accountRequest } from "../../system/business-params/businessParamsApi";
import { initialPurchaseInForm } from "../../../app/documentModel";
import { useDocumentModule } from "../../documents/useDocumentModule";

export function usePurchaseInDocument(options: Parameters<typeof useDocumentModule>[1]) {
  const session = useSessionStore();
  const policy = ref<boolean>();
  const loadError = ref("");
  const guide = "本账套须通过「选源单」选择采购订单，每行均需关联订单。";
  const document = useDocumentModule({
    validateSources(form, lines) {
      if (form.redSourceBillNo) return "";
      if (policy.value === undefined) return loadError.value || "正在读取采购入库规则，请稍候。";
      if (!policy.value && lines.some(line => !(line.sourceOrderNo?.trim() || form.sourceOrderNo?.trim()) || !line.sourceLineNo))
        return guide;
      return "";
    },
    documentType: "purchaseIn",
    saveType: "purchaseIn",
    reloadAfterLifecycle: true,
    outputType: "purchaseIn",
    title: "采购入库单",
    testPrefix: "purchase-in",
    partyKind: "supplier",
    partyLabel: "供应商",
    auditPermission: "purchase.in.audit",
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
        loadError.value = error instanceof Error ? error.message : "无法读取采购入库规则，请重新打开。";
    }
  }
  watch([session.accountSetId,session.masterDataSessionKey,document.canCreate],refresh,{immediate:true,flush:"sync"});
  window.addEventListener("purchase-policy-changed",refresh);
  onBeforeUnmount(() => { controller?.abort(); window.removeEventListener("purchase-policy-changed",refresh); });
  const policyMessage = computed(() => document.isDraft.value && !document.form.redSourceBillNo
    ? loadError.value || (policy.value === false ? guide : "") : "");
  return {...document, policyMessage};
}
