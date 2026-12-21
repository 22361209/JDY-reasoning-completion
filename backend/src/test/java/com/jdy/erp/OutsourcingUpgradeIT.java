package com.jdy.erp;

import com.jdy.erp.shared.application.NumberingService;
import com.jdy.erp.shared.application.ValidationService;
import com.jdy.erp.system.tenant.TenantContext;
import com.jdy.erp.system.tenant.TenantDataScopeService;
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
        var ds=new DriverManagerDataSource(url,System.getenv("JDY_DB_USERNAME"),System.getenv("JDY_DB_PASSWORD"));
        var db=new JdbcTemplate(ds);
        assertThat(db.queryForObject("select count(*) from pg_tables where schemaname='public'",Integer.class)).isZero();
        assertThat(Flyway.configure().dataSource(ds).target("131").load().migrate().migrationsExecuted).isEqualTo(129);
        var flyway=Flyway.configure().dataSource(ds).load();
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
        assertThat(db.queryForObject("select prefix||last_number from document_number_sequence where document_type='outsourcingPoolScrap'",String.class))
            .isEqualTo("CUSTOM42");
        TenantContext.setTenant(account);
        try {
            tx.executeWithoutResult(status -> {
                db.execute("set local search_path=legacy");
                assertThat(db.queryForObject("select not pool_posted and not consumption_posted from outsourcing_material_issue,outsourcing_receipt",Boolean.class)).isTrue();
                var scopes=new TenantDataScopeService(null);
                assertThat(db.queryForObject("select count(*) from document_number_sequence where account_set_id=?::uuid and last_number=0 and width=6 and enabled and version=0",
                    Integer.class,scopes.currentScopeId("numbering"))).isEqualTo(2);
                var service=new NumberingService(db,new ValidationService(),scopes,null);
                assertThat(service.nextBillNo("outsourcingMaterialReturn")).isEqualTo("WWTL000001");
                assertThat(service.nextBillNo("outsourcingPoolScrap")).isEqualTo("WWHX000001");
            });
        } finally { TenantContext.clear(); }
    }
}
