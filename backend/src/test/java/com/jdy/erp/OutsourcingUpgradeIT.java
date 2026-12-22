package com.jdy.erp;

import com.jdy.erp.shared.application.NumberingService;
import com.jdy.erp.shared.application.ValidationService;
import com.jdy.erp.system.tenant.TenantContext;
import com.jdy.erp.system.tenant.TenantDataScopeService;
import com.jdy.erp.outsourcing.application.OutsourcingDocumentAppService;
import com.jdy.erp.system.security.CurrentSessionService;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import static org.assertj.core.api.Assertions.*;

// Explicit integration target. Requires a disposable, empty database.
class OutsourcingUpgradeIT {
    @Test void upgradeAndIssueNumbers() {
        var url=System.getenv("JDY_DISPOSABLE_UPGRADE_URL");
        assertThat(url).matches("jdbc:postgresql://127[.]0[.]0[.]1:[0-9]{5}/upgrade[0-9]*");
        var ds=new DriverManagerDataSource(url,System.getenv("JDY_MAINTENANCE_DB_USERNAME"),System.getenv("JDY_MAINTENANCE_DB_PASSWORD"));
        var db=new com.jdy.erp.system.tenant.TenantJdbc(ds);
        assertThat(db.queryForObject("select count(*) from pg_tables where schemaname='public'",Integer.class)).isZero();
        assertThat(Flyway.configure().dataSource(ds).target("131").load().migrate().migrationsExecuted).isEqualTo(129);
        var flyway=Flyway.configure().dataSource(ds).target("132").load();
        assertThat(flyway.info().current().getVersion().toString()).isEqualTo("131");
        var tx=new TransactionTemplate(new DataSourceTransactionManager(ds));
        var account=tx.execute(status -> {
            var row=db.queryForMap("""
                insert into sys_account_set(code,name,schema_name,database_name,initialized)
                values ('legacy','legacy','legacy',current_database(),true)
                returning id,code,schema_name as "schemaName",database_name as "databaseName"
                """);
            db.queryForObject("select jdy_sync_tenant_schema('legacy',true)",Integer.class);
            db.execute("set local search_path=legacy");
            db.update("insert into md_supplier(code,name) values ('S','S')");
            db.update("insert into outsourcing_work_order(bill_no,status,supplier_id) select 'OLD','AUDITED',id from md_supplier");
            for (String table:new String[]{"outsourcing_material_issue","outsourcing_receipt"})
                db.update("insert into "+table+"(bill_no,status,supplier_id,source_work_order_id) select 'OLD','AUDITED',supplier_id,id from outsourcing_work_order");
            for (String table:new String[]{"outsourcing_return","outsourcing_scrap"})
                db.update("insert into "+table+"(bill_no,status,supplier_id,source_receipt_id) select 'OLD','DRAFT',supplier_id,id from outsourcing_receipt");
            return row;
        });
        db.update("""
            insert into document_number_sequence(account_set_id,document_type,prefix,last_number)
            select id,'outsourcingPoolScrap','CUSTOM',42 from sys_account_set where code='BLD-TEST'
            """);
        db.update("""
            insert into document_number_sequence(account_set_id,document_type,prefix)
            select id,'salesOrder','wwtl' from sys_account_set where code='BLD-TEST'
            """);
        assertThatThrownBy(flyway::migrate).hasStackTraceContaining("单号前缀冲突");
        assertThat(db.queryForObject("select to_regclass('public.outsourcing_vendor_pool_balance') is null",Boolean.class)).isTrue();
        db.update("update document_number_sequence set prefix='WWTL0',width=5 where document_type='salesOrder' and prefix='wwtl'");
        assertThatThrownBy(flyway::migrate).hasStackTraceContaining("单号前缀冲突");
        assertThat(db.queryForObject("select to_regclass('public.outsourcing_vendor_pool_balance') is null",Boolean.class)).isTrue();
        assertThat(db.queryForObject("select count(*) from document_number_sequence where document_type='outsourcingMaterialReturn'",Integer.class)).isZero();
        db.update("update document_number_sequence set prefix='CUSTOMER',width=6 where document_type='salesOrder' and prefix='WWTL0'");
        assertThat(flyway.migrate().migrationsExecuted).isOne();
        db.update("insert into legacy.md_unit(code,name) values ('PCS','PCS')");
        db.update("insert into legacy.md_product_category(code,name) values ('RAW','RAW')");
        db.update("""
            insert into legacy.md_product(code,name,unit,unit_id,product_category_id)
            select 'Q','Q','PCS',u.id,c.id from legacy.md_unit u,legacy.md_product_category c
            """);
        db.update("""
            insert into legacy.outsourcing_material_issue_line(issue_id,line_no,product_id,qty)
            select i.id,1,p.id,3 from legacy.outsourcing_material_issue i,legacy.md_product p
            """);
        db.update("""
            insert into legacy.outsourcing_receipt(bill_no,status,supplier_id,source_work_order_id)
            select 'NEW','DRAFT',supplier_id,id from legacy.outsourcing_work_order
            """);
        assertThat(Flyway.configure().dataSource(ds).load().migrate().migrationsExecuted).isOne();
        assertThat(db.queryForObject("select prefix||last_number from document_number_sequence where document_type='outsourcingPoolScrap'",String.class))
            .isEqualTo("CUSTOM42");
        db.update("insert into sys_account_set(code,name,schema_name,database_name,initialized) values ('fresh','fresh','fresh',current_database(),true)");
        db.queryForObject("select jdy_sync_tenant_schema('fresh',true)",Integer.class);
        var expected=structure(db,"public");
        assertThat(structure(db,"legacy")).isEqualTo(expected);
        assertThat(structure(db,"fresh")).isEqualTo(expected);
        account.put("enabled",true);
        account.put("status","READY");
        account.put("databaseId",java.util.UUID.randomUUID());
        account.put("routeVersion",1);
        TenantContext.setTenant(account);
        try {
            tx.executeWithoutResult(status -> {
                db.execute("set local search_path=legacy");
                assertThat(db.queryForObject("select bool_and(not pool_posted and not consumption_posted) from outsourcing_material_issue,outsourcing_receipt",Boolean.class)).isTrue();
                var user=org.mockito.Mockito.mock(CurrentSessionService.class);
                org.mockito.Mockito.when(user.currentUsername()).thenReturn("upgrade");
                var documents=new OutsourcingDocumentAppService(db,null,null,null,null,user,null);
                assertThatThrownBy(()->documents.auditReceipt("NEW",0L)).hasMessageContaining("历史发料");
                var material=db.queryForObject("select id from md_product",java.util.UUID.class);
                var item=new OutsourcingDocumentAppService.Item(1,null,java.math.BigDecimal.ONE,null,material,null,null,null);
                documents.opening(new OutsourcingDocumentAppService.Opening("OLD",java.util.List.of(item),"历史核对"));
                assertThat(db.queryForObject("select legacy_wip_reconciled and total_opening_qty=1 and qty_balance=1 from outsourcing_work_order,outsourcing_vendor_pool_balance",Boolean.class)).isTrue();
                assertThat(db.queryForObject("select count(*) from inv_stock_txn",Integer.class)).isZero();
                var scopes=new TenantDataScopeService();
                assertThat(db.queryForObject("select count(*) from document_number_sequence where account_set_id=?::uuid and last_number=0 and width=6 and enabled and version=0",
                    Integer.class,java.util.UUID.nameUUIDFromBytes(("numbering:"+account.get("databaseName")+":legacy").getBytes(java.nio.charset.StandardCharsets.UTF_8)))).isEqualTo(2);
                assertThat(db.queryForList("select prefix from document_number_sequence order by prefix",String.class))
                    .contains("WWTL","WWHX");
            });
        } finally { TenantContext.clear(); }
    }

    private java.util.List<String> structure(JdbcTemplate db,String schema) {
        return db.queryForList("""
            WITH tables AS (
                SELECT oid,relname FROM pg_class WHERE relnamespace=?::regnamespace AND relkind='r'
                    AND starts_with(relname,'outsourcing_')
            ), definitions AS (
                SELECT t.relname,'column' kind,concat_ws(':',a.attnum,a.attname,format_type(a.atttypid,a.atttypmod),
                    a.attnotnull,pg_get_expr(d.adbin,d.adrelid)) body
                FROM tables t JOIN pg_attribute a ON a.attrelid=t.oid AND a.attnum>0 AND NOT a.attisdropped
                LEFT JOIN pg_attrdef d ON d.adrelid=t.oid AND d.adnum=a.attnum
                UNION ALL SELECT relname,'constraint',pg_get_constraintdef(c.oid) FROM tables t JOIN pg_constraint c ON c.conrelid=t.oid
                UNION ALL SELECT relname,'index',indisunique::text||split_part(pg_get_indexdef(indexrelid),' USING ',2)
                    FROM tables t JOIN pg_index i ON i.indrelid=t.oid
                UNION ALL SELECT relname,'trigger',pg_get_triggerdef(g.oid)
                    FROM tables t JOIN pg_trigger g ON g.tgrelid=t.oid AND NOT g.tgisinternal
            ) SELECT relname||':'||kind||':'||replace(body,?||'.','') FROM definitions ORDER BY 1
            """,String.class,schema,schema);
    }
}
