package com.jdy.erp.system.application;

import java.util.Map;
import java.util.UUID;

import com.jdy.erp.shared.application.OperationLogCommand;
import com.jdy.erp.shared.application.OperationLogService;
import com.jdy.erp.system.tenant.TenantJdbc;
import com.jdy.erp.system.tenant.TenantTransactional;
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
        // lockForInitialization has already excluded formal facts. Keep append-only guards active.
        jdbcTemplate.update("""
            DELETE FROM inv_stock_txn
            WHERE trace_quality='TEST' OR (txn_type='OPENING_STOCK' AND source_bill_type='OPENING_STOCK')
            """);
        jdbcTemplate.execute("""
            TRUNCATE TABLE
                doc_edit_lock,
                sys_list_filter_preset,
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
