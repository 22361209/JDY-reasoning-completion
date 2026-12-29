package com.bld.erp;

import com.bld.erp.system.tenant.TenantContext;
import com.bld.erp.outsourcing.application.OutsourcingDocumentAppService;
import com.bld.erp.system.security.CurrentSessionService;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import static org.assertj.core.api.Assertions.*;

// Explicit integration target. Requires a disposable, empty database.
class OutsourcingBaselineIT {
    @Test void baselineAndHistoricalOpening() {
        var url=System.getenv("DBPT_OUTSOURCING_URL");
        NativeFixture.requireDatabase(url, "outsourcing_baseline");
        var ds=new DriverManagerDataSource(url,System.getenv("BLD_MAINTENANCE_DB_USERNAME"),System.getenv("BLD_MAINTENANCE_DB_PASSWORD"));
        var db=new com.bld.erp.system.tenant.TenantJdbc(ds);
        assertThat(db.queryForObject("select count(*) from pg_tables where schemaname='public'",Integer.class)).isZero();
        var flyway = Flyway.configure().dataSource(ds).locations("classpath:db/tenant/migration").load();
        assertThat(flyway.migrate().migrationsExecuted).isEqualTo(35);
        assertThat(flyway.info().current().getVersion().getVersion()).isEqualTo("35");
        assertThat(flyway.info().applied()).extracting(m -> m.getScript())
            .containsExactly("V1__tenant_baseline.sql","V2__bom_import.sql","V3__product_vehicle_oe.sql","V4__product_fitment_import.sql","V5__partner_material_price.sql","V6__partner_material_import.sql","V7__purchase_modernization.sql","V8__production_modernization.sql","V9__print_template_governance.sql","V10__workspace_product_code_prefix_index.sql","V11__print_layout_v2.sql","V12__tube_sheet_costing.sql","V13__collaboration_tasks_and_urgent_watch.sql","V14__filter_preset_owner_uuid.sql",
                "V15__quality_drawing_balloon_and_daily_inspection.sql","V16__sales_lean_three_doc_and_hardening.sql","V17__sales_catalog_prospect_and_inquiry.sql",
                "V18__system_business_params_and_warehouse_cleanup.sql",
                "V19__multi_plant_in_transit_transfer_and_relay.sql", "V20__production_task_multi_parent_lines.sql",
                "V21__welding_visual_sop.sql", "V22__control_arm_kits.sql", "V23__export_documents.sql", "V24__shipment_photos.sql", "V25__product_category_defaults_and_name_scope.sql",
                "V26__business_params_default_timezone.sql", "V27__sales_order_customer_po_no.sql",
                "V28__sales_order_line_customer_po_no.sql", "V29__doc_print_count_and_sales_attachments.sql",
                "V30__workbench_user_layout.sql", "V31__catalog_visibility_and_export_templates.sql", "V32__two_step_transfer_out_in.sql", "V33__production_routing_guidance.sql", "V34__product_category_numeric_codes.sql",
                "V35__inspection_report_lifecycle.sql");
        assertThat(db.queryForObject("select count(*) from pg_tables where schemaname='public' and tablename<>'flyway_schema_history'",Integer.class)).isEqualTo(157);
        assertThat(flyway.info().current().getVersion().toString()).isEqualTo("35");
        assertThat(flyway.migrate().migrationsExecuted).isZero();
        var tx = new TransactionTemplate(new DataSourceTransactionManager(ds));
        var account = db.queryForMap("""
            select gen_random_uuid() as id, 'fixture' as code, current_database() as "databaseName"
            """);
        db.update("insert into outsourcing_work_order(bill_no,status,supplier_id) select 'OLD','AUDITED',id from md_supplier order by code limit 1");
        db.update("insert into outsourcing_material_issue(bill_no,status,supplier_id,source_work_order_id) select 'OLD','AUDITED',supplier_id,id from outsourcing_work_order");
        db.update("""
            insert into outsourcing_material_issue_line(issue_id,line_no,product_id,qty)
            select i.id,1,p.id,3 from outsourcing_material_issue i,md_product p where p.code='CP-001'
            """);
        db.update("""
            insert into outsourcing_receipt(bill_no,status,supplier_id,source_work_order_id)
            select 'NEW','DRAFT',supplier_id,id from outsourcing_work_order
            """);
        account.put("enabled",true);
        account.put("status","READY");
        account.put("databaseId",java.util.UUID.randomUUID());
        account.put("routeVersion",1);
        db.update("""
            INSERT INTO tenant_runtime_state(database_id,account_set_id,account_set_code,initialized)
            VALUES (?,?,?,true)
            """,account.get("databaseId"),account.get("id"),account.get("code"));
        TenantContext.setTenant(account);
        try {
            tx.executeWithoutResult(status -> {
                assertThat(db.queryForObject("select bool_and(not pool_posted and not consumption_posted) from outsourcing_material_issue,outsourcing_receipt",Boolean.class)).isTrue();
                var user=org.mockito.Mockito.mock(CurrentSessionService.class);
                org.mockito.Mockito.when(user.currentUsername()).thenReturn("outsourcing_baseline");
                var documents=new OutsourcingDocumentAppService(db,null,null,null,null,user,null,null);
                assertThatThrownBy(()->documents.auditReceipt("NEW",0L)).hasMessageContaining("历史发料");
                var material=db.queryForObject("select id from md_product where code='CP-001'",java.util.UUID.class);
                var item=new OutsourcingDocumentAppService.Item(1,null,java.math.BigDecimal.ONE,null,material,null,null,null);
                documents.opening(new OutsourcingDocumentAppService.Opening("OLD",java.util.List.of(item),"历史核对"));
                assertThat(db.queryForObject("select legacy_wip_reconciled and total_opening_qty=1 and qty_balance=1 from outsourcing_work_order,outsourcing_vendor_pool_balance",Boolean.class)).isTrue();
                assertThat(db.queryForObject("select count(*) from inv_stock_txn",Integer.class)).isZero();
                assertThat(db.queryForList("""
                    select prefix from document_number_sequence
                    where last_number=0 and width=6 and enabled and version=0 order by prefix
                    """,String.class)).containsExactly("WWHX","WWTL");
            });
        } finally { TenantContext.clear(); }
    }
}
