package com.jdy.erp.system.application;

import java.util.Map;
import java.util.UUID;

import com.jdy.erp.shared.application.OperationLogCommand;
import com.jdy.erp.shared.application.OperationLogService;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AccountSetInitializationService {
    private final JdbcTemplate jdbcTemplate;
    private final AccountSetInventoryActivationService activationService;
    private final OperationLogService operationLogService;

    public AccountSetInitializationService(
        JdbcTemplate jdbcTemplate,
        AccountSetInventoryActivationService activationService,
        OperationLogService operationLogService
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.activationService = activationService;
        this.operationLogService = operationLogService;
    }

    @Transactional
    public Map<String, Object> initializeCurrentAccountSet(boolean clearBusinessData, String expectedAccountSetId) {
        var accountSet = activationService.lockForInitialization(expectedAccountSetId);
        var accountSetId = String.valueOf(accountSet.get("id"));
        com.jdy.erp.system.tenant.TenantSchemaProvisioner.verifyOutsourcing(jdbcTemplate,null);
        if (clearBusinessData) {
            clearBusinessTables();
        }
        jdbcTemplate.update("DELETE FROM document_number_sequence");
        jdbcTemplate.update("""
            UPDATE public.sys_account_set
            SET initialized = TRUE,
                initialized_at = now(),
                updated_at = now(),
                version = version + 1
            WHERE id = ?::uuid
            """, accountSetId);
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
                SELECT id::text AS id, code, name, environment,
                       COALESCE(database_name, '') AS "databaseName", COALESCE(schema_name, '') AS "schemaName",
                       COALESCE(attachment_prefix, '') AS "attachmentPrefix", COALESCE(redis_key_prefix, '') AS "redisKeyPrefix",
                       accounting_period AS "accountingPeriod", business_period AS "businessPeriod", enabled, initialized
                FROM public.sys_account_set WHERE id = ?::uuid
                """, accountSetId),
            "message", clearBusinessData ? "账套已重置，业务数据已清空。" : "所有单据编号规则与流水已重置为系统默认。"
        );
    }

    private void clearBusinessTables() {
        jdbcTemplate.execute("""
            TRUNCATE TABLE
                doc_edit_lock,
                sys_list_filter_preset,
                md_import_batch,
                inv_stock_txn,
                inv_stock_balance,
                inv_stock_opening,
                sales_return_finance_allocation,
                sales_return_line,
                sales_return,
                ar_receipt,
                ar_receivable,
                ap_payment,
                ap_payable,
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
                stock_count_loss,
                outsourcing_surface_process
            RESTART IDENTITY CASCADE
            """);
    }

}
