package com.bld.erp.system.application;

import java.util.Map;
import java.util.UUID;

import com.bld.erp.shared.application.OperationLogCommand;
import com.bld.erp.shared.application.OperationLogService;
import com.bld.erp.system.tenant.TenantJdbc;
import com.bld.erp.system.tenant.TenantTransactional;
import org.springframework.stereotype.Service;

@Service
public class AccountSetInitializationService {
    private final TenantJdbc jdbcTemplate;
    private final AccountSetInventoryActivationService activationService;
    private final OperationLogService operationLogService;

    public AccountSetInitializationService(
        TenantJdbc jdbcTemplate,
        AccountSetInventoryActivationService activationService,
        OperationLogService operationLogService
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.activationService = activationService;
        this.operationLogService = operationLogService;
    }

    @TenantTransactional
    public Map<String, Object> initializeCurrentAccountSet(boolean clearBusinessData, String expectedAccountSetId) {
        var accountSet = activationService.lockForInitialization(expectedAccountSetId);
        var accountSetId = String.valueOf(accountSet.get("id"));
        if (clearBusinessData) {
            clearBusinessTables();
        }
        jdbcTemplate.update("""
            UPDATE tenant_runtime_state
            SET initialized = TRUE,
                initialized_at = now(),
                updated_at = now(),
                version = version + 1
            WHERE account_set_id = ?::uuid
            """, accountSetId);
        activationService.mirrorAfterCommit();
        operationLogService.logCurrent(OperationLogCommand.success(
            "SYSTEM",
            "INITIALIZE_ACCOUNT_SET",
            "sys_account_set",
            UUID.fromString(accountSetId),
            String.valueOf(accountSet.get("code")),
            OperationLogCommand.ActorMode.CURRENT_USER,
            null,
            OperationLogCommand.state(OperationLogCommand.StateField.INITIALIZED, accountSet.get("initialized")),
            OperationLogCommand.state(
                OperationLogCommand.StateField.INITIALIZED, true,
                OperationLogCommand.StateField.CLEARED_BUSINESS_DATA, clearBusinessData
            ),
            null
        ));
        return Map.of(
            "ok", true,
            "accountSet", jdbcTemplate.queryForMap("""
                SELECT account_set_id::text AS id, account_set_code AS code, initialized FROM tenant_runtime_state WHERE account_set_id = ?::uuid
                """, accountSetId),
            "message", clearBusinessData ? "账套已重置，业务数据已清空。" : "初始化完成，编号规则已保留。"
        );
    }

    private void clearBusinessTables() {
        var route=com.bld.erp.system.tenant.TenantContext.requireTenant();
        if (Boolean.TRUE.equals(jdbcTemplate.queryForObject("SELECT EXISTS(SELECT FROM shipment_photo_task)", Boolean.class)))
            throw new org.springframework.web.server.ResponseStatusException(
                org.springframework.http.HttpStatus.CONFLICT,"已有出货货照任务，不能重置账套");
        jdbcTemplate.queryForList("SELECT pg_advisory_xact_lock(331,23)");
        if (Boolean.TRUE.equals(jdbcTemplate.queryForObject("""
            SELECT EXISTS(SELECT FROM sales_export_doc) OR EXISTS(SELECT FROM sales_export_terms)
            """, Boolean.class)))
            throw new org.springframework.web.server.ResponseStatusException(
                org.springframework.http.HttpStatus.CONFLICT, "已有外贸单证或收款绑定，不能重置账套");
        // Keep kit recipes, supplier references and their idempotency keys like other master data.
        if (Boolean.TRUE.equals(jdbcTemplate.queryForObject("SELECT EXISTS(SELECT FROM sales_kit_dispatch)",Boolean.class)))
            throw new org.springframework.web.server.ResponseStatusException(
                org.springframework.http.HttpStatus.CONFLICT,"已有套装发货审核记录，不能重置账套");
        // V21 welding_sop revisions, photos and publication history remain with BOM master data.
        // V32 clears transfer drafts, tickets and receipts under this same account lock.
        if (Boolean.TRUE.equals(jdbcTemplate.queryForObject("""
            SELECT EXISTS(SELECT FROM inv_transfer_bill WHERE status='AUDITED')
                OR EXISTS(SELECT FROM inv_transfer_dispatch_line WHERE state='DISPATCHED_IN_TRANSIT')
                OR EXISTS(SELECT FROM inv_transfer_variance_case WHERE closed_at IS NULL)
            """, Boolean.class))) {
            throw new org.springframework.web.server.ResponseStatusException(
                org.springframework.http.HttpStatus.CONFLICT, "存在未签收或差异未结的在途调拨，不能重置账套");
        }
        // Keep prod_routing, prod_routing_step and prod_product_routing like prod_bom (engineering master data).
        // The V32 owner function truncates inv_transfer_item and inv_transfer_bill together with dispatch facts.
        jdbcTemplate.queryForList("SELECT public.reset_opening_postings(?::uuid,?::uuid)",
            route.accountSetId(),route.databaseId());
        jdbcTemplate.execute("LOCK TABLE sales_order, sales_order_attachment IN ACCESS EXCLUSIVE MODE");
        com.bld.erp.shared.application.PrivateAttachmentStore.removeAfterCommit(
            jdbcTemplate.queryForList("SELECT storage_key FROM sales_order_attachment",String.class));
        jdbcTemplate.execute("""
            TRUNCATE TABLE
                sales_order_attachment_request, sales_order_attachment, document_print_event,
                sys_print_template_revision, sys_print_template,
                doc_edit_lock,
                sys_list_filter_preset, sys_user_workbench_pref_request, sys_user_workbench_pref,
                md_import_batch,
                inv_stock_balance,
                inv_stock_opening,
                cash_transfer_fact,
                cash_transfer,
                sales_return_line,
                sales_return,
                sales_quote_line,
                sales_quote,
                sales_order_line,
                sales_order,
                delivery_notice_line,
                delivery_notice,
                sales_out_line,
                sales_out,
                purchase_plan_line,
                purchase_plan,
                purchase_requisition_line,
                purchase_requisition,
                purchase_order_line,
                purchase_order,
                purchase_in_line,
                purchase_in,
                purchase_return_line,
                purchase_return,
                outsourcing_pool_scrap_line,
                outsourcing_pool_scrap,
                outsourcing_material_return_line,
                outsourcing_material_return,
                outsourcing_receipt_consumption,
                outsourcing_vendor_pool_txn,
                outsourcing_vendor_pool_balance,
                outsourcing_work_order_component,
                outsourcing_work_order_line,
                outsourcing_work_order,
                outsourcing_material_issue_line,
                outsourcing_material_issue,
                outsourcing_receipt_line,
                outsourcing_receipt,
                outsourcing_return_line,
                outsourcing_return,
                outsourcing_scrap_line,
                outsourcing_scrap,
                production_plan_line,
                production_plan,
                production_task_parent_line,
                production_task,
                production_task_material_snapshot,
                production_material_return_line,
                production_material_return,
                production_material_scrap_line,
                production_material_scrap,
                production_material_issue_line,
                production_material_issue,
                production_completion_line,
                production_completion,
                other_stock_in_line,
                other_stock_in,
                other_stock_out_line,
                other_stock_out,
                stock_transfer_line,
                stock_transfer,
                stock_count_line,
                stock_count,
                stock_count_gain_line,
                stock_count_gain,
                stock_count_loss_line,
                stock_count_loss
            """);
    }

}
