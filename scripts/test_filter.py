"""Local-only conservative test selection. The scanner takes no manifest inputs."""
from collections import defaultdict
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
CI = ("CI", "GITHUB_ACTIONS", "GITLAB_CI", "JENKINS_URL", "BUILD_ID", "TF_BUILD")
INFRA = ["infra.architecture", "infra.dbpt", "infra.security", "infra.testbase"]
HIGH = {"acl", "tx", "lock", "migration"}
JAVA = "backend/src/main/java/com/bld/erp/"
TEST = "backend/src/test/java/"
FRONT = "frontend/src/"
SOURCES = ("backend/src/main", "frontend/src")
# These six contracts are required even when a resolved caller is indirect
# (e.g. an SQL grant or a role applied by an interceptor).
FLOWS = {
    "tenant-grants-routing-backup": (["infra.dbpt"], ["infra.security", "F098"]),
    "session-controller-print-import": (["infra.security"], ["F098", "F009", "F008"]),
    "material-unit-oe-price": (["F010", "F020"], ["F008", "F098", "F029"]),
    "bom-plan-snapshot": (["F011"], ["F031", "F071", "F056", "F041", "F029"]),
    "purchase-quota-receipt-tracking": (["F031", "F033"], ["F033", "F034", "F035", "F029", "F041", "F009"]),
    "posting-tax-number-reversal": (["F041", "F098", "F093"], ["F022", "F033", "F071", "F087", "F029", "F056", "F031"]),
}
ID = re.compile(r"(?:F009|[a-z0-9][a-z0-9._-]{1,63})", re.ASCII)


def require(ok, reason):
    if not ok:
        raise RuntimeError(reason)


def read(root, name):
    return json.loads((root / "config" / (name + ".json")).read_text())


def arguments(args, env, drill=False):
    require(not any(key in env for key in ("JDY_TEST_FILTER", "BLD_TEST_FILTER", "TEST_FILTER")), "filter environment injection")
    if not args or (drill and args == ["--drill"]):
        return None
    require(len(args) == 2 and args[0] == "--test-filter" and ID.fullmatch(args[1]),
            "No test arguments accepted except --test-filter ID")
    require(not any(key in env for key in CI), "CI forbids test selection")
    return args[1]


def fail(error):
    print(json.dumps({"fallback_to_full": True, "reason": str(error)}, ensure_ascii=False), file=sys.stderr)
    raise SystemExit(2)


DIRECTORIES = {
    "backend/src/main/java/com/bld/erp/shipmentphoto/": "F022",
    "frontend/src/features/shipment-photo/": "F022",
    "backend/src/main/java/com/bld/erp/workbench/": "F001",
    "frontend/src/modules/workbench/": "F001",
    "backend/src/main/java/com/bld/erp/quality/": "F005",
    "frontend/src/modules/quality/": "F005",
    "backend/src/main/resources/fonts/": "F098",
    "backend/src/main/resources/quality-render.py": "F005",
    "backend/src/main/java/com/bld/erp/collaboration/": "F005",
    "frontend/src/modules/production/routing/": "F108",
    "backend/src/main/java/com/bld/erp/production/api/RoutingController.java": "F108",
    "backend/src/main/java/com/bld/erp/production/application/RoutingService.java": "F108",
    "frontend/src/modules/master-data/costing/": "F107",
    "backend/src/main/java/com/bld/erp/masterdata/costing/": "F107",
    "frontend/src/modules/print/": "F009",
    "frontend/src/modules/master-data/import/": "F008",
    "backend/src/main/java/com/bld/erp/config/": "infra.dbpt",
    "backend/src/main/java/com/bld/erp/finance/": "F087",
    "backend/src/main/java/com/bld/erp/inventory/": "F041",
    "backend/src/main/java/com/bld/erp/masterdata/": "F010",
    "backend/src/main/java/com/bld/erp/outsourcing/": "F071",
    "backend/src/main/java/com/bld/erp/production/": "F056",
    "backend/src/main/java/com/bld/erp/purchase/": "F033",
    "backend/src/main/java/com/bld/erp/reports/": "F029",
    "backend/src/main/java/com/bld/erp/sales/": "F022",
    "backend/src/main/java/com/bld/erp/shared/": "F098",
    "backend/src/main/java/com/bld/erp/open/": "infra.security",
    "backend/src/main/java/com/bld/erp/system/": "infra.security",
    "backend/src/main/java/com/bld/erp/system/tenant/": "infra.dbpt",
    "backend/src/main/resources/db/": "infra.dbpt",
    "backend/src/main/resources/master-data-import/": "F008",
    "frontend/src/app/": "F098",
    "frontend/src/components/": "F098",
    "frontend/src/modules/collaboration/": "F005",
    "frontend/src/modules/documents/": "F098",
    "frontend/src/modules/finance/": "F087",
    "frontend/src/modules/inventory/": "F041",
    "frontend/src/modules/master-data/": "F010",
    "frontend/src/modules/metadata/": "F098",
    "frontend/src/modules/outsourcing/": "F071",
    "frontend/src/modules/production/": "F056",
    "frontend/src/modules/purchase/": "F033",
    "frontend/src/modules/reports/": "F029",
    "frontend/src/modules/sales/": "F022",
    "frontend/src/modules/entry/": "F098",
    "frontend/src/modules/workspace/": "F098",
    "frontend/src/modules/mobile/": "F098",
    "frontend/src/modules/shell/": "F098",
    "frontend/src/modules/changelog/": "F098",
    "frontend/src/modules/system/business-params/": "F101",
    "frontend/src/modules/system/": "infra.security",
    "frontend/src/services/": "F098",
    "frontend/src/stores/": "F098",
    "frontend/src/styles/": "F098",
    "frontend/src/shared/ui-constitution/": "F098",
    "frontend/src/shared/standards/status/": "F098",
    "frontend/src/shared/standards/permissions/": "infra.security",
}
EXCEPTIONS = {
    "backend/src/main/java/com/bld/erp/BldErpApplication.java": "infra.dbpt",
    "backend/src/main/java/com/bld/erp/config/SecurityConfig.java": "infra.security",
    "backend/src/main/java/com/bld/erp/inventory/application/InventoryMovementReportQuerySpec.java": "F029",
    "backend/src/main/java/com/bld/erp/masterdata/api/CustomerMaterialPriceController.java": "F020",
    "backend/src/main/java/com/bld/erp/masterdata/api/MasterDataImportController.java": "F008",
    "backend/src/main/java/com/bld/erp/masterdata/api/MasterDataImportExceptionHandler.java": "F008",
    "backend/src/main/java/com/bld/erp/masterdata/api/SupplierMaterialPriceController.java": "F020",
    "backend/src/main/java/com/bld/erp/masterdata/application/CustomerMaterialPriceService.java": "F020",
    "backend/src/main/java/com/bld/erp/masterdata/application/MasterDataImportDefinitionRegistry.java": "F008",
    "backend/src/main/java/com/bld/erp/masterdata/application/MasterDataImportService.java": "F008",
    "backend/src/main/java/com/bld/erp/masterdata/application/MasterDataImportWorkbookService.java": "F008",
    "backend/src/main/java/com/bld/erp/masterdata/application/PartnerAdjustment.java": "F020",
    "backend/src/main/java/com/bld/erp/masterdata/application/PartnerMappingRepository.java": "F020",
    "backend/src/main/java/com/bld/erp/masterdata/application/PartnerPriceAuditQuery.java": "F020",
    "backend/src/main/java/com/bld/erp/masterdata/application/PartnerPriceImportService.java": "F020",
    "backend/src/main/java/com/bld/erp/masterdata/application/PartnerPriceResolver.java": "F020",
    "backend/src/main/java/com/bld/erp/masterdata/application/PartnerPriceRules.java": "F020",
    "backend/src/main/java/com/bld/erp/masterdata/application/PartnerPriceWriter.java": "F020",
    "backend/src/main/java/com/bld/erp/masterdata/application/PartnerWriteLock.java": "F020",
    "backend/src/main/java/com/bld/erp/masterdata/application/SupplierMaterialPriceService.java": "F020",
    "backend/src/main/java/com/bld/erp/production/api/BomQueryController.java": "F011",
    "backend/src/main/java/com/bld/erp/production/application/BomCsv.java": "F011",
    "backend/src/main/java/com/bld/erp/production/application/BomDiffService.java": "F011",
    "backend/src/main/java/com/bld/erp/production/application/BomImportService.java": "F011",
    "backend/src/main/java/com/bld/erp/production/application/BomIntegrity.java": "F011",
    "backend/src/main/java/com/bld/erp/production/application/BomQuantityPolicy.java": "F011",
    "backend/src/main/java/com/bld/erp/production/application/BomQueryService.java": "F011",
    "backend/src/main/java/com/bld/erp/production/application/MaterialScrapReportQuerySpec.java": "F029",
    "backend/src/main/java/com/bld/erp/purchase/api/PurchaseInController.java": "F034",
    "backend/src/main/java/com/bld/erp/purchase/api/PurchasePlanController.java": "F031",
    "backend/src/main/java/com/bld/erp/purchase/api/PurchaseRequisitionController.java": "F031",
    "backend/src/main/java/com/bld/erp/purchase/api/PurchaseReturnController.java": "F035",
    "backend/src/main/java/com/bld/erp/purchase/application/PurchaseInAppService.java": "F034",
    "backend/src/main/java/com/bld/erp/purchase/application/PurchasePlanAppService.java": "F031",
    "backend/src/main/java/com/bld/erp/purchase/application/PurchaseReceiptQuantityQuery.java": "F034",
    "backend/src/main/java/com/bld/erp/purchase/application/PurchaseReceiptQuantityService.java": "F034",
    "backend/src/main/java/com/bld/erp/purchase/application/PurchaseRequisitionAppService.java": "F031",
    "backend/src/main/java/com/bld/erp/purchase/application/PurchaseReturnAppService.java": "F035",
    "backend/src/main/java/com/bld/erp/reports/application/CommercialPrint.java": "F009",
    "backend/src/main/java/com/bld/erp/reports/application/PrintRegistry.java": "F009",
    "backend/src/main/java/com/bld/erp/reports/application/PrintLayoutValidator.java": "F009",
    "backend/src/main/java/com/bld/erp/reports/api/DocumentOutputController.java": "F009",
    "backend/src/main/java/com/bld/erp/sales/application/SalesReportQuerySpec.java": "F029",
    "backend/src/main/java/com/bld/erp/shared/api/WorkspaceAssistController.java": "F098",
    "backend/src/main/java/com/bld/erp/shared/application/WorkspaceAssistQueryService.java": "F098",
    "frontend/src/services/workspaceApi.ts": "F098",
    "backend/src/main/java/com/bld/erp/shared/api/DocumentLockController.java": "infra.security",
    "backend/src/main/java/com/bld/erp/shared/api/DocumentLockGuardInterceptor.java": "infra.security",
    "backend/src/main/java/com/bld/erp/shared/api/NumberingController.java": "F093",
    "backend/src/main/java/com/bld/erp/shared/api/PurchaseJsonAdvice.java": "infra.security",
    "backend/src/main/java/com/bld/erp/shared/api/ResponseStatusExceptionHandler.java": "infra.security",
    "backend/src/main/java/com/bld/erp/shared/application/CsvSafety.java": "infra.security",
    "backend/src/main/java/com/bld/erp/shared/application/DocumentLockService.java": "infra.security",
    "backend/src/main/java/com/bld/erp/shared/application/DocumentPermissionPolicy.java": "infra.security",
    "backend/src/main/java/com/bld/erp/shared/application/InventoryPostingHook.java": "F041",
    "backend/src/main/java/com/bld/erp/shared/application/QuantityTolerance.java": "F101",
    "backend/src/main/java/com/bld/erp/system/application/BusinessParamsService.java": "F101",
    "backend/src/main/java/com/bld/erp/system/api/BusinessParamsController.java": "F101",
    "backend/src/main/java/com/bld/erp/shared/application/NumberingService.java": "F093",
    "backend/src/main/java/com/bld/erp/shared/application/ProductSnapshotService.java": "F010",
    "backend/src/main/java/com/bld/erp/shared/application/PurchaseAudit.java": "F033",
    "backend/src/main/java/com/bld/erp/shared/application/PurchaseOrderPlanSource.java": "F033",
    "backend/src/main/java/com/bld/erp/shared/application/PurchasePlanRetired.java": "F031",
    "backend/src/main/java/com/bld/erp/shared/application/PurchaseWriteCoordinator.java": "F033",
    "backend/src/main/java/com/bld/erp/system/application/list/PurchaseOrderTrackingQuery.java": "F033",
    "backend/src/main/java/com/bld/erp/system/application/list/ReportListSql.java": "F029",
    "backend/src/main/java/com/bld/erp/system/application/list/SalesOrderListQueryAdapter.java": "F022",
    "backend/src/main/resources/application-local.yml": "infra.dbpt",
    "backend/src/main/resources/application-prod.yml": "infra.dbpt",
    "backend/src/main/resources/application.yml": "infra.dbpt",
    "frontend/src/app/partnerCandidates.ts": "F010",
    "frontend/src/components/BomEntryTable.vue": "F011",
    "frontend/src/components/PartnerCandidateModal.vue": "F010",
    "frontend/src/components/ProductCategorySidebar.vue": "F010",
    "frontend/src/components/ProductPresetSidebar.vue": "F010",
    "frontend/src/components/ProductionPlanEntryTable.vue": "F056",
    "frontend/src/components/report/ReportQueryPage.vue": "F029",
    "frontend/src/components/report/useReportQuery.ts": "F029",
    "frontend/src/env.d.ts": "F098",
    "frontend/src/main.ts": "F098",
    "frontend/src/modules/README.md": "F098",
    "frontend/src/modules/catalog.ts": "F098",
    "frontend/src/modules/master-data/partner-price/CustomerMaterialPricePage.vue": "F020",
    "frontend/src/modules/master-data/partner-price/PartnerPriceAdjustmentDialog.vue": "F020",
    "frontend/src/modules/master-data/partner-price/PartnerPriceAuditDrawer.vue": "F020",
    "frontend/src/modules/master-data/partner-price/PartnerPriceCompareTab.vue": "F020",
    "frontend/src/modules/master-data/partner-price/PartnerPriceGrid.vue": "F020",
    "frontend/src/modules/master-data/partner-price/PartnerPricePage.vue": "F020",
    "frontend/src/modules/master-data/partner-price/SupplierMaterialPricePage.vue": "F020",
    "frontend/src/modules/metadata/bills/sales.ts": "F022",
    "frontend/src/modules/production/bom/BomForm.vue": "F011",
    "frontend/src/modules/production/bom/BomWeightReference.vue": "F011",
    "frontend/src/modules/production/bom/BomQueryPage.vue": "F011",
    "frontend/src/modules/production/bom/bomDecimal.ts": "F011",
    "frontend/src/modules/production/bom/bomQuery.ts": "F011",
    "frontend/src/modules/purchase/purchase-in/PurchaseInForm.vue": "F034",
    "frontend/src/modules/purchase/purchase-in/usePurchaseInDocument.ts": "F034",
    "frontend/src/modules/purchase/purchase-plan/PurchasePlanForm.vue": "F031",
    "frontend/src/modules/purchase/purchase-requisition/PurchasePlanningEntryTable.vue": "F031",
    "frontend/src/modules/purchase/purchase-requisition/PurchaseRequisitionForm.vue": "F031",
    "frontend/src/modules/purchase/purchase-requisition/RequisitionConversion.vue": "F031",
    "frontend/src/modules/purchase/purchase-return/PurchaseReturnForm.vue": "F035",
    "frontend/src/modules/purchase/purchase-return/PurchaseReturnReplenishmentDialog.vue": "F035",
    "frontend/src/modules/purchase/purchase-return/usePurchaseReturnDocument.ts": "F035",
    "frontend/src/modules/system/numbering/NumberingRuleSettingsPage.vue": "F093",
    "frontend/src/services/masterDataImportApi.ts": "F008",
    "frontend/src/services/numberingApi.ts": "F093",
    "frontend/src/services/openingStockApi.ts": "F041",
    "frontend/src/services/outsourcingApi.ts": "F071",
    "frontend/src/services/partnerMaterialPriceApi.ts": "F020",
    "frontend/src/services/productFitmentApi.ts": "F010",
    "frontend/src/services/productionApi.ts": "F056",
    "frontend/src/services/productionResponse.ts": "F056",
    "frontend/src/services/productionRetry.ts": "F056",
    "frontend/src/services/purchaseInApi.ts": "F034",
    "frontend/src/services/purchaseOrderApi.ts": "F033",
    "frontend/src/services/purchasePlanningApi.ts": "F031",
    "frontend/src/services/purchaseReturnReplenishmentApi.ts": "F035",
    "frontend/src/services/reportApi.ts": "F029",
    "frontend/src/services/salesOrderApi.ts": "F022",
    "frontend/src/services/salesQuoteApi.ts": "F022",
    "frontend/src/services/salesReturnApi.ts": "F022",
    "frontend/src/services/systemApi.ts": "infra.security",
    "frontend/src/services/tradeOutput.ts": "F009",
    "frontend/src/composables/useOutputTask.ts": "F098",
    "frontend/src/stores/session.ts": "infra.security",
}
TABLE_OWNER = {
    "quality_drawing": "F005",
    "quality_spec": "F005",
    "quality_inspection": "F005",
    "quality_file": "F005",
    "quality_measurement": "F005",
    "quality_receipt": "F005",
    "sales_packing_report": "F022",
    "sales_catalog_profile": "F022",
    "export_template": "F022",
    "catalog_write_receipt": "F022",
    "sales_prospect": "F022",
    "sales_inquiry_record": "F022",
    "collab_task": "F005",
    "urgent_watch": "F005",
    "collab_event": "F005",
    "md_cost_audit": "F107",
    "md_cost_card": "F107",
    "md_cost_grade": "F107",
    "md_cost_operation": "F107",
    "md_cost_revision": "F107",
    "md_cost_rule": "F107",

    "cash_transfer": "F087",
    "cash_transfer_fact": "F087",
    "delivery_notice": "F022",
    "delivery_notice_line": "F022",
    "doc_edit_lock": "infra.security",
    "document_number_sequence": "F093",
    "employee_creation_pending": "infra.security",
    "employee_audit_pending": "infra.security",
    "inv_safety_stock_setting": "F041",
    "inv_stock_balance": "F041",
    "inv_stock_opening": "F041",
    "inv_stock_txn": "F041",
    "inv_transfer_journal": "F041",
    "inv_transfer_variance_action": "F041",
    "inv_transfer_variance_case": "F041",
    "inv_transfer_scan_ticket": "F041",
    "inv_transfer_dispatch_line": "F041",
    "inv_transfer_dispatch": "F041",
    "inv_transfer_bill": "F041",
    "inv_transfer_item": "F041",
    "md_customer": "F010",
    "md_employee": "F010",
    "md_financial_account": "F010",
    "md_import_batch": "F008",
    "md_partner_price_audit": "F020",
    "md_product": "F010",
    "md_product_category": "F010",
    "md_product_name": "F010",
    "md_product_name_category": "F010",
    "md_product_oe": "F010",
    "md_product_partner_code": "F020",
    "md_product_partner_price": "F020",
    "md_product_vehicle": "F010",
    "md_production_department": "F010",
    "md_supplier": "F010",
    "md_unit": "F010",
    "md_vehicle_model": "F010",
    "md_warehouse": "F010",
    "other_stock_in": "F041",
    "other_stock_in_line": "F041",
    "other_stock_out": "F041",
    "other_stock_out_line": "F041",
    "outsourcing_material_issue": "F071",
    "outsourcing_material_issue_line": "F071",
    "outsourcing_material_return": "F071",
    "outsourcing_material_return_line": "F071",
    "outsourcing_pool_scrap": "F071",
    "outsourcing_pool_scrap_line": "F071",
    "outsourcing_receipt": "F071",
    "outsourcing_receipt_consumption": "F071",
    "outsourcing_receipt_line": "F071",
    "outsourcing_return": "F071",
    "outsourcing_return_line": "F071",
    "outsourcing_scrap": "F071",
    "outsourcing_scrap_line": "F071",
    "outsourcing_vendor_pool_balance": "F071",
    "outsourcing_vendor_pool_txn": "F071",
    "outsourcing_work_order": "F071",
    "outsourcing_work_order_component": "F071",
    "outsourcing_work_order_line": "F071",
    "prod_routing": "F108",
    "prod_routing_step": "F108",
    "prod_product_routing": "F108",
    "prod_bom": "F011",
    "prod_bom_line": "F011",
    "production_completion": "F056",
    "production_completion_line": "F056",
    "production_material_issue": "F056",
    "production_material_issue_line": "F056",
    "production_material_return": "F056",
    "production_material_return_line": "F056",
    "production_material_scrap": "F056",
    "production_material_scrap_line": "F056",
    "production_plan": "F056",
    "production_plan_line": "F056",
    "sales_export_consignee": "F022",
    "shipment_photo_task": "F022",
    "shipment_photo_file": "F022",
    "shipment_photo_slot": "F022",
    "shipment_photo_receipt": "F022",
    "sales_export_doc": "F022",
    "sales_export_doc_line": "F022",
    "sales_export_receipt": "F022",
    "sales_export_terms": "F022",
    "sales_kit": "F022",
    "sales_kit_revision": "F022",
    "sales_kit_part": "F022",
    "sales_kit_offer": "F022",
    "sales_kit_receipt": "F022",
    "sales_kit_dispatch": "F022",
    "sales_kit_dispatch_line": "F022",
    "welding_sop": "F056",
    "welding_sop_file": "F056",
    "welding_sop_step": "F056",
    "welding_sop_revision": "F056",
    "welding_sop_version": "F056",
    "production_task": "F056",
    "production_task_parent_line": "F056",
    "production_task_parent_balance": "F056",
    "production_relay_alert_edge": "F056",
    "production_relay_station": "F056",
    "production_task_material_snapshot": "F056",
    "purchase_in": "F034",
    "purchase_in_line": "F034",
    "purchase_order": "F033",
    "purchase_order_line": "F033",
    "purchase_plan": "F031",
    "purchase_plan_line": "F031",
    "purchase_requisition": "F031",
    "purchase_requisition_line": "F031",
    "purchase_return": "F035",
    "purchase_return_line": "F035",
    "retired_route": "infra.dbpt",
    "sales_order": "F022",
    "sales_order_line": "F022",
    "sales_out": "F022",
    "sales_out_line": "F022",
    "sales_quote": "F022",
    "sales_quote_line": "F022",
    "sales_return": "F022",
    "sales_return_line": "F022",
    "stock_count": "F041",
    "stock_count_gain": "F041",
    "stock_count_gain_line": "F041",
    "stock_count_line": "F041",
    "stock_count_loss": "F041",
    "stock_count_loss_line": "F041",
    "stock_transfer": "F041",
    "stock_transfer_line": "F041",
    "sys_account_set": "infra.dbpt",
    "sys_account_set_backup": "infra.dbpt",
    "sys_account_set_db_credential": "infra.dbpt",
    "sys_account_set_job": "infra.dbpt",
    "sys_list_filter_preset": "infra.security",
    "sys_notification_outbox": "infra.security",
    "sys_operation_log": "infra.security",
    "sys_password_reset_request": "infra.security",
    "sys_api_token": "infra.security",
    "sys_permission": "infra.security",
    "sys_permission_catalog": "infra.security",
    "sys_platform_operation_log": "infra.security",
    "document_print_event": "F009",
    "sales_order_attachment": "F022",
    "sales_order_attachment_request": "F022",
    "sys_print_template": "F009",
    "sys_print_template_revision": "F009",
    "sys_role": "infra.security",
    "sys_session_account_scope": "infra.security",
    "sys_business_params": "F101",
    "sys_setting": "infra.security",
    "sys_user": "infra.security",
    "sys_user_workbench_pref": "F001",
    "sys_user_workbench_pref_request": "F001",
    "sys_user_account_set": "infra.security",
    "sys_department": "infra.security",
    "sys_username_reservation": "infra.security",
    "sys_user_role": "infra.security",
    "tenant_runtime_state": "infra.dbpt",
}


def owner(path):
    if path in EXCEPTIONS:
        return EXCEPTIONS[path]
    matches = [prefix for prefix in DIRECTORIES if path.startswith(prefix)]
    require(matches, "Unowned or renamed path " + path)
    return DIRECTORIES[max(matches, key=len)]


def files(root, folders):
    for folder in folders:
        for file in sorted((root / folder).rglob("*")):
            require(not file.is_symlink(), f"UNKNOWN symlink {file}")
            if file.is_file() and file.name != ".DS_Store":
                yield file.relative_to(root).as_posix(), file


# Static evidence is keyed by the referencing path and contract, not just
# module pairs. A new caller of an already registered pair must also fail.
JAVA_REF = re.compile(r"\bcom\.bld\.erp\.[\w.*]+")
SQL_NAME = r'(?:public\.)?"?([a-z_]\w*)'
CREATE = re.compile(r'(?i)\bcreate\s+(?:table|view)\s+(?:if\s+not\s+exists\s+)?' + SQL_NAME)
SQL_READ = re.compile(r'(?i)\b(?:from|join|references)\s+' + SQL_NAME)
SQL_WRITE = re.compile(
    r'(?i)\b(?:insert\s+into|alter\s+table(?:\s+if\s+exists)?|delete\s+from|merge\s+into'
    r'|update(?=\s+(?:only\s+)?(?:public\.)?"?\w+"?\s+(?:(?:as\s+)?\w+\s+)?set\b))'
    r'\s+(?:only\s+)?' + SQL_NAME)
TRUNCATE = re.compile(r'(?i)\btruncate(?!\s+on\b)(?:\s+table)?\s+'
                      r'((?:public\.)?"?\w+"?(?:\s*,\s*(?:public\.)?"?\w+"?)*)')


def truncated_tables(sql):
    for tables in TRUNCATE.findall(sql):
        for name in tables.split(","):
            yield name.strip().split(".")[-1].strip('"')


def sql_writes(sql):
    yield from SQL_WRITE.findall(sql)
    yield from truncated_tables(sql)


TS_REF = re.compile(r"""\b(?:from\s+|import\s+|(?:import|require)\s*\(\s*)["'\x60]([^"'\x60\n]+)["'\x60]""")
ROUTE = re.compile(r"""/api/(?:\$\{[^}]*\}|[a-zA-Z0-9_./-])+""")
DYNAMIC_SQL = re.compile(r"""(?ix)
    \b(?:from|join|into|update|references|table|truncate)\s+[(\s\\"]*
    (?:\w+\.)?\w*(?:%[0-9$]*s|["']\s*\+|\$\{|"\s*\)\s*\.append\s*\()
    | \bformat\s*\([^;]*?%(?:\d+\$)?[IL]
    | \.formatted\s*\(
""")
DYNAMIC_WEB = re.compile(r"""\b(?:fetch|import|require|new\s+Request)\s*\(\s*(?!["'\x60\s]|\))|\b(?:fetch|import|require|new\s+Request)\s*\(\s*\x60[^\x60]*?\$\{|\bfetch\s*\(\s*(?:"[^"]*"|'[^']*'|\x60[^\x60]*\x60)\s*\+|/api/[^\s"'\x60]*?(?:\$\{|["'\x60]\s*\+)""")
DYNAMIC_JAVA = re.compile(r"\b(?:Class\.forName|loadClass|Proxy\.newProxyInstance|(?<=\.)invoke|get(?:Declared)?Method|getBean|ServiceLoader\.load)\s*\(")


# Dynamic SQL and URL builders are consumers of contract families, not
# producers of every other contract read by the same controller.
TRADE = {"F022", "F031", "F033", "F034", "F035", "F020"}
PRODUCTION = {"F056", "F011", "F041", "F071", "F022", "F010", "F031", "F033"}
DATA = TRADE | PRODUCTION | {"F087", "F098", "F093", "F008", "infra.security", "infra.dbpt"}


def dynamic_inputs(path):
    name = Path(path).stem
    if path.startswith(FRONT):
        if name == "outputPipeline":
            return DATA | {"F009", "F029"}
        if name in {"listApi", "documentApi", "tradeOutput"}:
            return DATA | ({"F009", "F029"} if name == "listApi" else {"F009"})
        if name == "systemApi":
            return {"infra.security", "infra.dbpt"}
        if "purchase" in name.lower() or name in {"OrderTracking", "LegacyPurchaseCleanup"}:
            return TRADE | {"F041", "F056", "F010"}
        if name.startswith("sales"):
            return TRADE | {"F010", "F041"}
        if name.startswith("production") or name in {"bomQuery", "VendorPool"} or "outsourcing" in name.lower():
            return PRODUCTION
        if name in {"masterDataImportApi", "productFitmentApi", "partnerMaterialPriceApi"}:
            return {"F008", "F010", "F011", "F020"}
        return {owner(path), "infra.security"}
    if name in {"TenantRoutingDataSource", "TenantContextInterceptor"}:
        return {"infra.dbpt", "infra.security"}
    if name == "MasterDataController":
        return DATA
    if "/masterdata/" in path:
        return {"F010", "F020", "F008", "F011", "infra.security"}
    if "/production/" in path or "/outsourcing/" in path:
        return PRODUCTION
    if "/purchase/" in path or name.startswith("Purchase"):
        return TRADE | {"F010", "F041", "F056", "infra.security"}
    if name == "MaintenanceChannel":
        return {"infra.security", "infra.dbpt", "F041"}
    if name.startswith("OperationLog"):
        return {"infra.security", "infra.dbpt"}
    if name == "SalesPriceMemoryService":
        return {"F022", "F020", "F010"}
    return DATA


# Preserve strings (including URLs and Java text blocks) when stripping comments.
LEX = re.compile(r'''(""".*?"""|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\x60(?:\\.|[^\x60\\])*\x60)|//[^\n]*|/\*.*?\*/|<!--.*?-->''', re.S)


SQL_LEX = re.compile(r"('(?:''|[^'])*')|--[^\n]*|/\*.*?\*/", re.S)
WEB_LEX = re.compile(LEX.pattern + r"|(?:(?<=[=(:,!&|;?\[])|(?<=\breturn)|(?<==>))\s*/(?![/*])(?:\\.|\[(?:\\.|[^\]\\])*\]|[^/\\\n])+/[dgimsuvy]*", re.S)


def normalized(text, suffix=".java"):
    lexer = SQL_LEX if suffix == ".sql" else WEB_LEX if suffix in {".ts", ".vue"} else LEX
    clean = lexer.sub(lambda m: m[1] or " ", text)
    return "\n".join(line.strip() for line in clean.splitlines() if line.strip())


def masked(source):
    return LEX.sub(lambda m: " " * len(m[0]), source)


MAPPING = re.compile(r"@(?:Request|Get|Post|Put|Patch|Delete)Mapping\b(?:\s*\(([^)]*)\))?")


def controller_routes(src):
    if not re.search(r"@(?:Rest)?Controller\b", src):
        return
    split = re.search(r"\bclass\s+\w+", masked(src))

    def paths(mapping):
        if not mapping:
            return [""]
        value = re.search(r'(?:^\s*|\b(?:path|value)\s*=\s*)(\{(?:[^"]|"[^"]*")*?\}|"[^"]*")', mapping[1] or "")
        return re.findall(r'"([^"]*)"', value[1]) if value else [""]

    for prefix in paths(MAPPING.search(src[:split.start()])):
        if prefix:
            yield prefix.rstrip("/")
        for method in MAPPING.finditer(src[split.end():]):
            for suffix in paths(method):
                route = (prefix.rstrip("/") + "/" + suffix.lstrip("/")).rstrip("/")
                yield re.sub(r"\{[^}]*\}", "{}", route)


def route_owner(route, path):
    # ProductionController also hosts BOM operations alongside task writes.
    if route == "/api/production/routings" or route.startswith("/api/production/routings/"):
        return "F108"
    if route == "/api/production/boms" or route.startswith("/api/production/boms/"):
        return "F011"
    return owner(path)


def resolve_route(raw, routes):
    route = re.sub(r"\$\{[^}]*\}", "{}", raw).rstrip("/")
    # Query suffixes are not path parameters. Dynamic segments can bind
    # either a literal action or a controller path variable.
    if route in routes and "{}" not in route:
        return routes[route]
    variants = {route}
    if re.search(r"(?<=[\w.])\$\{", raw):
        variants.add(re.sub(r"(?<=[\w.])\{\}$", "", route))
    targets = set()
    for candidate in variants:
        parts = candidate.split("/")
        for key, paths in routes.items():
            segments = key.split("/")
            if len(parts) != len(segments) and not (len(parts) < len(segments) and raw.endswith("/")):
                continue
            if all(a == b or "{}" in (a, b) for a, b in zip(parts, segments)):
                targets.update(paths)
    return targets


def local_sites(path, source, patterns):
    counts = defaultdict(int)
    boundaries = masked(source)
    for pattern in patterns:
        for match in pattern.finditer(source):
            start = max(boundaries.rfind(ch, 0, match.start()) for ch in ";{}") + 1
            end = re.search(r"[;{}]", boundaries[match.end():])
            stop = match.end() + end.start() if end else len(source)
            statement = " ".join(source[start:stop].split())
            if pattern is DYNAMIC_JAVA and (not boundaries[match.start()].strip()
                                            or re.match(r"getMethod\(\s*\)", source[match.start():])):
                # Servlet HTTP verb and HandlerMethod accessors have no name argument.
                continue
            if pattern is DYNAMIC_SQL:
                if "REVOKE " in statement.upper():
                    continue
                if match[0].startswith(".formatted") and not re.search(r"(?i)\b(select|from|update|join|into|truncate|delete|with)\b", statement):
                    continue
            expression = " ".join(source[match.start():stop].split())
            digest = sha256(f"{path}\n{statement}\n{expression}".encode()).hexdigest()
            counts[digest] += 1
            yield expression, digest, counts[digest]


def extract(root):
    paths = dict(files(root, SOURCES))
    owners = {p: owner(p) for p in paths}
    sources = {p: normalized(f.read_text(), f.suffix) for p, f in paths.items() if f.suffix in {".java", ".sql", ".ts", ".vue"}}
    same_pkg_classes = defaultdict(dict)
    classes, packages, routes = {}, {}, defaultdict(set)
    tables = {t.lower() for p, src in sources.items() if p.endswith(".sql") for t in CREATE.findall(src)}
    require(tables == TABLE_OWNER.keys(), f"UNKNOWN migration tables {sorted(tables ^ TABLE_OWNER.keys())}")
    for path, src in sources.items():
        if not path.endswith(".java"):
            continue
        pkg = re.search(r"\bpackage\s+([\w.]+)\s*;", masked(src))[1]
        packages[path] = pkg
        name = Path(path).stem
        same_pkg_classes[pkg][name] = path
        classes[pkg + "." + name] = path
        for route in controller_routes(src):
            routes[route].add(path)
    writers, readers = defaultdict(set), defaultdict(set)
    refs = defaultdict(set)
    sites = []
    callers = defaultdict(set)
    for path, source in sources.items():
        consumer = "reader." + owners[path]

        def add(cap, contract):
            if cap != owners[path]:
                refs[cap, consumer].add((path, contract))

        if path.endswith(".java"):
            body = re.sub(r"(?m)^\s*package\s+[\w.]+\s*;", "", masked(source))
            tokens = set(re.findall(r"\b[A-Za-z_]\w*\b", re.sub(r"\bimport\s+[^;]+;", "", body)))
            for short, target in same_pkg_classes[packages[path]].items():
                if target != path and short in tokens:
                    callers[target].add(path)
                    add(owners[target], "java:" + packages[path] + "." + short)
            if re.search(r"@(?:Rest)?ControllerAdvice\b|(?:implements|extends)\s+[^{};]*?\b(?:TransactionExecutionListener|AsyncHandlerInterceptor|HandlerInterceptor|OncePerRequestFilter|WebMvcConfigurer|Filter|GenericFilterBean)\b", body):
                for controller in set().union(*routes.values()) - {path}:
                    callers[path].add(controller)
                    if owners[path] != owners[controller]:
                        refs[owners[path], "reader." + owners[controller]].add((controller, "mvc:" + path))
            for ref in JAVA_REF.findall(body):
                target = ref.rstrip(".")
                while target not in classes and "." in target:
                    target = target.rsplit(".", 1)[0]
                if target in classes:
                    callers[classes[target]].add(path)
                    add(owners[classes[target]], "java:" + ref)
                elif ref.endswith(".*") or any(n.startswith(ref + ".") for n in classes):
                    matches = [p for name, p in classes.items() if name.startswith(ref.rstrip("*").rstrip(".") + ".")]
                    require(matches, f"UNKNOWN Java package {path} {ref}")
                    for match in matches:
                        if ref.endswith(".*") and not re.search(r"\b" + re.escape(Path(match).stem) + r"\b", body):
                            continue
                        callers[match].add(path)
                        add(owners[match], "java:" + ref)
                else:
                    raise RuntimeError(f"UNKNOWN Java reference {path} {ref}")
        if path.endswith((".java", ".sql")):
            sql = source.replace('\\"', '"') if path.endswith(".java") else source
            for name in map(str.lower, SQL_READ.findall(re.sub(r"(?i)\bdelete\s+from\b", "", sql))):
                if name in tables:
                    readers[name].add(path)
                    add(TABLE_OWNER[name], "sql:" + name)
            for name in map(str.lower, sql_writes(sql)):
                require(name in tables, f"UNKNOWN SQL write {path} {name}")
                writers[name].add(path)
                add(TABLE_OWNER[name], "sql-write:" + name)
            # Account initialization must account for every table, even
            # when the clearing service and table have the same owner.
            for name in map(str.lower, truncated_tables(sql)):
                refs[TABLE_OWNER[name], consumer].add((path, "sql-write:" + name))
            dynamic = [DYNAMIC_SQL, DYNAMIC_JAVA]
        else:
            for ref in TS_REF.findall(source):
                if "${" in ref or ref in {"vue", "pinia", "vue-router", "@noble/hashes/sha2.js"} or ref.startswith(("@vue/", "pdfjs-dist")):
                    continue
                base = root / FRONT / ref[2:] if ref.startswith("@/") else paths[path].parent / ref
                target = os.path.relpath(base, root)
                resolved = next((target + suffix for suffix in ("", ".ts", ".vue", "/index.ts")
                                 if target + suffix in owners), None)
                require(resolved, f"UNKNOWN TS import {path} {ref}")
                callers[resolved].add(path)
                add(owners[resolved], "ts:" + ref)
            dynamic = [DYNAMIC_WEB]
            for match in ROUTE.finditer(source):
                route = match[0]
                targets = resolve_route(route, routes)
                if not targets and Path(path).name == "documentApi.ts" and route in {
                        "/api/production/material-issues", "/api/production/material-scraps", "/api/production/product-ins"}:
                    # Document base paths are extended by action and bill number.
                    targets = resolve_route(route + "/", routes)
                require(targets, f"UNKNOWN api:{route} {path}")
                for target in targets:
                    callers[target].add(path)
                    add(route_owner(route, target), "api:" + route)
        for expression, digest, occurrence in local_sites(path, source, dynamic):
            upstream = sorted(dynamic_inputs(path) - {owners[path]})
            require(upstream, "UNKNOWN dynamic input " + path)
            for cap in upstream:
                add(cap, "dynamic:" + digest)
            sites.append(dict(path=path, expression=expression, sha256=digest, occurrence=occurrence,
                              producers=upstream, consumers=[consumer],
                              edges=[edge_id(cap, consumer) for cap in upstream]))
    for table, writes in writers.items():
        for writer in writes:
            for reader in readers[table] - {writer}:
                # A deployment migration precedes runtime DML. Its reads
                # cannot observe a write made later by an application call.
                if reader.endswith(".sql") and writer.endswith(".java"):
                    continue
                callers[writer].add(reader)
                if owners[writer] != owners[reader]:
                    refs[owners[writer], "reader." + owners[reader]].add((reader, f"sql-after-write:{table}:{writer}"))
    for flow, (producers, consumers) in FLOWS.items():
        for a in producers:
            for b in consumers:
                if a != b:
                    refs[a, b].update((p, "flow:" + flow) for p, cap in owners.items() if cap == b)
    route_index = {r: sorted({route_owner(r, p) for p in paths}) for r, paths in sorted(routes.items())}
    return owners, refs, sites, {p: sorted(v) for p, v in callers.items()}, TABLE_OWNER, route_index


def edge_id(a, b):
    return (a + "-to-" + b).lower()


def snapshot(root, folders):
    result = {}
    for path, file in files(root, folders):
        result[path] = sha256(file.read_bytes()).hexdigest()
    return result


def cases(data):
    for suite in data["classes"]:
        for item in suite["cases"]:
            yield suite["fqcn"], item


LAYERS = ("pure", "spring", "pg", "chrome")


def at_least(item, layer):
    return LAYERS.index(item["layer"]) >= LAYERS.index(layer)


def scope(root, name):
    doc = read(root, name)
    rows = doc.get("features") if isinstance(doc, dict) else None
    require(isinstance(rows, list) and rows, "Invalid features " + name)
    ids = set()
    for row in rows:
        require(isinstance(row, dict) and isinstance(row.get("id"), str)
                and re.fullmatch(r"F[0-9]{3}", row["id"]), "Invalid feature ID " + name)
        if not {row.get("decision"), row.get("state")} & {"later", "deferred", "exclude", "optional"}:
            ids.add(row["id"])
    return ids


def tags(data, graph, root):
    valid = scope(root, "effective-feature-scope") & scope(root, "feature-delivery-status")
    require(valid, "Empty feature intersection")
    require(data.get("infraCapabilities") == INFRA, "Invalid infrastructure whitelist")
    valid.update(INFRA)
    edges = {e["edgeId"] for e in graph["edges"]}
    for name, item in cases(data):
        key = item["caseId"]
        require(isinstance(item.get("capability"), str) and item["capability"] in valid, "Unknown capability " + key)
        require(isinstance(item.get("layer"), str) and item["layer"] in LAYERS, "Invalid layer " + key)
        risk = item.get("risk")
        require(isinstance(risk, list) and risk and all(isinstance(r, str) for r in risk) and len(set(risk)) == len(risk)
                and set(risk) <= HIGH | {"precision", "basic"}
                and ("basic" not in risk or (risk == ["basic"] and item["layer"] == "pure")),
                "Invalid risk " + key)
        links = item.get("edges")
        require(isinstance(links, list) and all(isinstance(e, str) for e in links) and len(set(links)) == len(links) and set(links) <= edges,
                "Unknown edge " + key)
        if not links:
            require(isinstance(item.get("leafReason"), str) and item["leafReason"].strip(), "Missing leafReason " + key)
        else:
            require("leafReason" not in item, "Unexpected leafReason " + key)


def flows(data):
    result = {name: {"edges": sorted(edge_id(a, b) for a in src for b in dst if a != b)}
              for name, (src, dst) in FLOWS.items()}
    result["tenant-grants-routing-backup"]["downstreamTestIds"] = sorted(
        item["caseId"] for _, item in cases(data) if at_least(item, "pg"))
    return result


def test_sources(root):
    return {path[len(TEST):-5].replace("/", "."): normalized(file.read_text())
            for path, file in files(root, [TEST]) if path.endswith(".java")}


def ancestors(name, sources):
    require(name in sources, "Missing test source " + name)
    visited = set()
    while name in sources:
        require(name not in visited, "Cyclic test inheritance " + name)
        visited.add(name)
        yield sources[name]
        source = masked(sources[name])
        package, _, simple = name.rpartition(".")
        declaration = re.search(r"\bclass\s+" + re.escape(simple) +
                                r"\b(?:\s*<[^{};]*?>)?\s+extends\s+([\w.]+)", source)
        if not declaration:
            break
        parent = declaration[1]
        if "." in parent:
            name = parent
            continue
        imports = re.findall(r"\bimport\s+([\w.]+)\s*;", source)
        explicit = [n for n in imports if n.endswith("." + parent)]
        local = package + "." + parent if package else parent
        if explicit or local in sources:
            name = explicit[0] if explicit else local
            continue
        candidates = {p + "." + parent for p in re.findall(r"\bimport\s+([\w.]+)\.\*\s*;", source)}
        candidates.intersection_update(sources)
        require(len(candidates) <= 1, "Ambiguous test superclass " + parent)
        if not candidates:
            break
        name = candidates.pop()


def java_body(source):
    code = re.sub(r"\bimport\s+[^;]+;", " ", masked(source))
    return re.sub(r"\b[\w.]+\s*\.\s*class\b", " ", code)


def helper_types(source, package, sources):
    code = masked(source)
    imports = re.findall(r"\bimport\s+([\w.]+)\s*;", code)
    stars = re.findall(r"\bimport\s+([\w.]+)\.\*\s*;", code)
    code = java_body(source)
    for ref in set(re.findall(r"\b(?:[a-z_]\w*\.)*[A-Z]\w*\b", code)):
        if "." in ref:
            if ref in sources:
                yield ref
            continue
        explicit = {n for n in imports if n.endswith("." + ref)}
        local = package + "." + ref if package else ref
        options = explicit or ({local} if local in sources else
                               {p + "." + ref for p in stars} & sources.keys())
        require(len(options) <= 1, "Ambiguous test helper " + ref)
        yield from options & sources.keys()


def subject_sources(name, sources, suites):
    """Traverse fixtures and delegates, without merging executable siblings."""
    lineage = set(ancestors(name, sources))
    by_source = {src: fqcn for fqcn, src in sources.items()}
    pending, visited = [name], set()
    while pending:
        current = pending.pop()
        for source in ancestors(current, sources):
            fqcn = by_source[source]
            if fqcn in visited or (fqcn != name and fqcn in suites):
                continue
            visited.add(fqcn)
            if (source not in lineage and re.search(r"\babstract\s+class\b", masked(source))
                    and required_layer(source) != "pure"):
                continue
            yield fqcn, source
            pending.extend(ref for ref in helper_types(source, fqcn.rpartition(".")[0], sources)
                           if ref not in visited and ref not in suites)


def implementations(classes, production):
    """Map project interfaces to their directly declared implementations."""
    result = defaultdict(set)
    for name, path in classes.items():
        source = production[path]
        body = masked(source)
        if re.search(r"\binterface\s+" + re.escape(Path(path).stem) + r"\b", body):
            result.setdefault(path, set())
        declaration = re.search(r"\b(?:class|record|enum)\s+" + re.escape(Path(path).stem)
                                + r"\b[^{]*?\bimplements\s+([^{]+)", body)
        if declaration:
            header = re.sub(r"<[^<>]*>", "", declaration[1])
            for ref in helper_types(source, name.rpartition(".")[0], classes):
                if re.search(r"\b" + re.escape(ref.split(".")[-1]) + r"\b", header):
                    result[classes[ref]].add(path)
    return result


def controller_calls(source, classes, implementations):
    """Follow call receivers and project interfaces, including those passed as arguments."""
    package = re.search(r"\bpackage\s+([\w.]+)\s*;", masked(source))
    body = java_body(source)
    receivers = set(re.findall(r"\b(\w+)\s*\.\s*\w+\s*\(", body))
    types = {t for t, field in re.findall(r"\b([A-Z]\w*)\s+(\w+)\b", body) if field in receivers}
    targets = set()
    for ref in helper_types(source, package[1] if package else "", classes):
        path = classes[ref]
        if ref.split(".")[-1] in receivers | types or path in implementations:
            targets.add(path)
            targets.update(implementations.get(path, ()))
    return targets


def test_routes(source):
    """Match Java string literals and concatenations, including local URL aliases."""
    source = normalized(source)
    aliases = defaultdict(set)
    operand = re.compile(r'\s*\+\s*("(?:\\.|[^"\\])*"|[\w.]+(?:\([^()]*\))?(?:\[[^\]]+\])?|\([^()]+\))')
    for token in LEX.finditer(source):
        if not token[1] or not token[1].startswith('"/api/'):
            continue
        prefix = token[1][1:-1]
        assignment = re.search(r"\b(\w+)\s*=\s*$", source[max(0, token.start()-100):token.start()])
        if assignment:
            aliases[assignment[1]].add(prefix)
    for token in re.finditer(LEX.pattern + r"|\b[A-Za-z_]\w*(?=\s*\+)", source, re.S):
        if token[1]:
            if not token[1].startswith('"/api/'):
                continue
            prefixes = [token[1][1:-1]]
        else:
            prefixes = aliases.get(token[0], ())
        for prefix in prefixes:
            pos = token.end()
            while part := operand.match(source, pos):
                prefix += part[1][1:-1] if part[1].startswith('"') else "{*}"
                pos = part.end()
            route = re.split(r"[?#]", prefix)[0].rstrip("/")
            if route.startswith("/api/"):
                yield re.sub(r"%[sd]|\{[^}]*\}", "{*}", route)


def test_subjects(root, data, owners, sources=None, trace=None):
    files_by_name, routes = defaultdict(set), defaultdict(set)
    classes, controllers, production = {}, {}, {}
    for path in owners:
        if path.endswith(".java"):
            files_by_name[Path(path).stem].add(path)
            if (root / path).is_file():
                src = production[path] = normalized((root / path).read_text())
                package = re.search(r"\bpackage\s+([\w.]+)\s*;", masked(src))
                classes[(package[1] + "." if package else "") + Path(path).stem] = path
                for route in controller_routes(src):
                    controllers[path] = src
                    routes[tuple(route.split("/"))].add(path)
    impl = implementations(classes, production)
    calls = {p: controller_calls(src, classes, impl) for p, src in controllers.items()}
    if sources is None:
        sources = test_sources(root)
    result = defaultdict(set)
    suites = {entry["fqcn"] for entry in data["classes"]}
    for name in sorted(suites):
        for current, source in subject_sources(name, sources, suites):
            if trace is not None:
                trace[name].setdefault(current, set())
            body = source if current == name else java_body(source)
            for token in set(re.findall(r"\b[A-Z]\w+\b", body)):
                for path in files_by_name[token]:
                    result[path].add(name)
            for route in set(test_routes(source)):
                parts = route.split("/")
                for pattern, paths in routes.items():
                    if len(pattern) == len(parts) and all(
                            a and (a == b or a == "{*}" or b == "{}") for a, b in zip(parts[1:], pattern[1:])):
                        for path in paths:
                            result[path].add(name)
                            for target in calls[path]:
                                result[target].add(name)
                            if trace is not None:
                                trace[name][current].add((route, path))
    return {path: sorted(tests) for path, tests in sorted(result.items())}


def downstream(data, consumer, paths, subjects):
    # Reader edges cover the consuming integration capability and the actual
    # Java subjects. A pure test of a different class in that package is not
    # evidence for a reader (e.g. a PDF query is not a quantity policy).
    tests = {name for path in paths for name in subjects.get(path, [])}
    cap = consumer.removeprefix("reader.")
    return sorted(c["caseId"] for name, c in cases(data)
                  if name in tests or (c["capability"] == cap and
                                       (consumer == cap or at_least(c, "spring"))))


def required_layer(source):
    code = masked(normalized(source))
    if re.search(r"@(?:[\w.]+\.)?(?:SpringBootTest|JdbcTest)\b"
                 r"|new\s+(?:[\w.]+\.)?DriverManagerDataSource\b", code):
        return "pg"
    return "spring" if re.search(r"@(?:[\w.]+\.)?WebMvcTest\b", code) else "pure"


def validate(root, data, graph):
    tags(data, graph, root)
    tests = snapshot(root, [TEST])
    for path in sorted(tests.keys() | graph["testSources"].keys()):
        require(tests.get(path) == graph["testSources"].get(path), "Unregistered test source or method drift: " + path)
    declared = graph["ownership"]
    drift = dict(files(root, SOURCES)).keys() ^ declared.keys()
    if drift:
        raise RuntimeError("Unowned or renamed path " + min(drift))
    owners, refs, sites, callers, tables, routes = extract(root)
    for path in sorted(owners.keys() | declared.keys()):
        require(owners.get(path) == declared.get(path), "Unowned or renamed path " + path)
    require(tables == graph["tables"] and routes == graph["routes"], "UNKNOWN contract index drift")
    index = {c["caseId"]: c for _, c in cases(data)}
    members = defaultdict(set)
    for key, item in index.items():
        members[item["capability"]].add(key)
    sources = test_sources(root)
    for entry in data["classes"]:
        path = TEST + entry["fqcn"].replace(".", "/") + ".java"
        require(path in tests, "Missing test source " + path)
        required = max((required_layer(src) for src in ancestors(entry["fqcn"], sources)), key=LAYERS.index)
        require(all(at_least(case, required) for case in entry["cases"]), required.upper() + " layer required " + path)
    subjects = test_subjects(root, data, owners, sources)
    require(subjects == graph["testSubjects"], "UNKNOWN test subject drift")
    registered = {}
    links = defaultdict(set)
    for edge in graph["edges"]:
        a, b = edge["producer"], edge["consumer"]
        key = edge_id(a, b)
        require(key == edge["edgeId"] and (a, b) not in registered and a != b, "UNKNOWN invalid edge " + key)
        registered[a, b] = edge
        require(members[a] and sorted(members[a]) == edge["upstreamTestIds"], "Invalid producers " + key)
        expected = downstream(data, b, edge["sourcePaths"], subjects)
        require(expected and expected == edge["downstreamTestIds"], "Invalid consumers " + key)
        for test in members[a] | set(expected):
            links[test].add(key)
    for key, item in index.items():
        require(links[key] == set(item["edges"]), "Incomplete edge tags " + key)
    # Check literal contracts before dynamic fingerprints:
    # report a new literal dependency even if this file has dynamic queries too.
    missing = []
    for pair, evidence in refs.items():
        edge = registered.get(pair, {})
        recorded = set(map(tuple, edge.get("contractFields", [])))
        for path, contract in sorted(evidence - recorded):
            if not contract.startswith("dynamic:"):
                missing.append((contract.startswith("sql-after-write:"), path, contract))
    if missing:
        _, path, contract = min(missing)
        raise RuntimeError(f"Unregistered dependency {path} {contract}")
    require(graph["coreFlows"] == flows(data), "Incomplete core flows")
    edge_ids = {edge["edgeId"] for edge in registered.values()}
    for flow in graph["coreFlows"].values():
        require(set(flow["edges"]) <= edge_ids, "Missing core edge")
    expected = graph["dynamicSites"]
    for i in range(max(len(expected), len(sites))):
        live = sites[i] if i < len(sites) else None
        old = expected[i] if i < len(expected) else None
        if live and old and live["sha256"] == old["sha256"]:
            require(live["edges"] == old["edges"], "UNKNOWN dynamic edge " + live["path"])
            require(live["occurrence"] == old["occurrence"], "UNKNOWN dynamic occurrence " + live["path"])
        if live != old:
            point = live or old
            raise RuntimeError(f"UNKNOWN dynamic site drift {point['path']}:{point['sha256']}")
        require(set(live["edges"]) <= edge_ids, "UNKNOWN dynamic edge orphan " + live["path"])
    for pair, edge in registered.items():
        evidence = refs.get(pair, set())
        require(evidence and sorted(map(list, evidence)) == edge["contractFields"]
                and sorted({p for p, _ in evidence}) == edge["sourcePaths"], "UNKNOWN stale edge " + edge["edgeId"])
    # Only inter-capability contracts need registration. Keep local propagation
    # live so a new same-capability call cannot silently lose downstream tests.
    def external(mapping):
        return {(p, q) for p, targets in mapping.items() for q in targets if owners[p] != owners[q]}
    require(external(callers) == external(graph["callers"]), "UNKNOWN caller drift")
    graph["callers"] = callers
    require(set(refs) == set(registered), "UNKNOWN missing edge")
    mvc = {c for evidence in refs.values() for _, c in evidence if c.startswith("mvc:")}
    return len(owners), len(refs), len(sites), len(tables), len(routes), len(mvc)


def select(data, graph, key):
    filters = graph["filters"]
    for name, seeds in filters.items():
        require(ID.fullmatch(name) and isinstance(seeds, list) and seeds
                and all(isinstance(x, str) for x in seeds), "Empty or invalid filter " + name)
    require(key in filters, "Unknown filter " + key)
    rows = list(cases(data))
    caps = set(filters[key])
    require(caps <= {c["capability"] for _, c in rows}, "Unknown filter capability")
    selected = set()
    # Reach contracts and individual call sites forward only. A changed
    # consumer file propagates to callers of THAT file, not its whole module.
    reached = set(caps)
    callers = graph.get("callers", {})
    owners = graph.get("ownership", {})
    paths = set()
    while True:
        before = len(reached), len(paths)
        paths.update(path for path, cap in owners.items() if cap in reached)
        for edge in graph["edges"]:
            if edge["producer"] in reached:
                reached.add(edge["consumer"])
                # Include global advice reached through another capability.
                if edge["consumer"] == "reader.infra.security" and any(
                        contract.startswith("java:") and path.endswith(
                            ("Advice.java", "Interceptor.java", "ResponseStatusExceptionHandler.java"))
                        for path, contract in edge["contractFields"]):
                    reached.add("infra.security")
                paths.update(edge.get("sourcePaths", []))
        for path in list(paths):
            paths.update(callers.get(path, []))
        if before == (len(reached), len(paths)):
            break
    covered = {owners[path] for path in paths}
    selected.update(name for name, c in rows if c["capability"] in reached
                    or (c["capability"] in covered and at_least(c, "spring")))
    for path in paths:
        selected.update(graph.get("testSubjects", {}).get(path, []))
    direct = {test for edge in graph["edges"] if edge["producer"] in reached
              for side in ("upstreamTestIds", "downstreamTestIds") for test in edge.get(side, [])}
    selected.update(name for name, c in rows if c.get("caseId") in direct)
    # A suite selected for coverage is not itself a change. Never feed its
    # unrelated methods or risk tags back into the producer graph.
    if reached & {"infra.dbpt", "infra.security"}:
        selected.update(name for name, c in rows if at_least(c, "pg"))
    if reached & {"F098", "F041", "F093"}:
        selected.update(name for name, c in rows if {"tx", "lock"}.intersection(c["risk"]))
    require(selected, "Empty selection")
    # Platform post-checks still require a real Spring bootstrap for pure-only
    # filters. This infrastructure prerequisite is not a changed capability.
    selected.add("com.bld.erp.BldErpApplicationTests")
    return selected


def preflight(args, env, root=ROOT, drill=False):
    key = arguments(args, env, drill)
    if __package__:
        from . import test_catalog
    else:
        import test_catalog
    test_catalog.load_catalog(root / "config/test-catalog.json", root=root)
    data, graph = read(root, "test-catalog"), read(root, "test-edges")
    counts = validate(root, data, graph)
    require(isinstance(graph["filters"], dict) and graph["filters"], "Missing filter whitelist")
    for name in graph["filters"]:
        select(data, graph, name)
    return select(data, graph, key) if key else None, counts


def guard(args, env, root=ROOT, drill=False):
    try:
        return preflight(args, env, root, drill)
    except (RuntimeError, ValueError, OSError, KeyError, TypeError, AttributeError) as error:
        fail(error)


if __name__ == "__main__":
    selected, counts = guard(sys.argv[1:], os.environ)
    print(json.dumps(dict(paths=counts[0], edges=counts[1], dynamicSites=counts[2], tables=counts[3], routes=counts[4], mvc=counts[5], unowned=0,
                          unregistered=0, selected=sorted(selected) if selected else "full")))
