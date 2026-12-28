package com.bld.erp;

import com.bld.erp.system.tenant.*;
import java.util.*;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import static org.assertj.core.api.Assertions.*;

@SpringBootTest
class AccountSetModernizationTest {
    @Autowired AccountLifecycle lifecycle;
    @Autowired PlatformJdbc platform;
    @Autowired TenantJdbc tenant;
    @Autowired com.bld.erp.shared.application.NumberingService numbers;
    @Autowired TenantDataSourceRegistry routes;

    @Autowired org.springframework.data.redis.core.StringRedisTemplate redis;
    @org.springframework.test.context.bean.override.mockito.MockitoSpyBean MaintenanceChannel ops;

    @Autowired com.bld.erp.system.api.SystemShellController shell;

    @Autowired TenantReconciliation reconciliation;

    private void assertPartnerPrivileges() {
        assertThat(tenant.queryForObject("""
            SELECT bool_and(has_table_privilege(current_user,t,p))
               AND NOT bool_or(has_table_privilege(current_user,t,'TRUNCATE,REFERENCES,TRIGGER'))
               AND NOT has_table_privilege(current_user,'flyway_schema_history','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
            FROM unnest(array['md_product_partner_code','md_product_partner_price','md_partner_price_audit']) t
            CROSS JOIN unnest(array['SELECT','INSERT','UPDATE','DELETE']) p
            """,Boolean.class)).isTrue();
    }

    @Test void migrationFailureIsIsolatedAndReconciliationIsIdempotent() {
        String user="upgrade_"+UUID.randomUUID();
        platform.update("INSERT INTO sys_user(username,display_name,password_hash) VALUES (?,?,'{disabled}')",user,user);
        var info=NativeFixture.create(lifecycle,platform,user,user);
        var id=UUID.fromString(info.get("id").toString());
        var name=info.get("databaseName").toString();
        org.mockito.Mockito.doThrow(new IllegalStateException()).doCallRealMethod().when(ops).migrate(name);
        lifecycle.afterSingletonsInstantiated();
        assertThat(platform.queryForObject("SELECT status FROM sys_account_set WHERE id=?",String.class,id)).isEqualTo("MIGRATION_FAILED");
        assertThat(platform.queryForObject("SELECT status FROM sys_account_set WHERE code='FIRST'",String.class)).isEqualTo("READY");
        lifecycle.afterSingletonsInstantiated();
        var log=platform.queryForObject("""
            INSERT INTO sys_platform_operation_log(module_code,action_code,target_type,success,actor_type)
            VALUES ('SYSTEM','LINK_EMPLOYEE_ACCOUNT','sys_user_account_set',true,'SYSTEM') RETURNING id
            """,UUID.class);
        try {
            TenantContext.setTenant(info);
            tenant.update("UPDATE tenant_runtime_state SET initialized=true,initialized_at=now()");
            for (int i=0;i<2;i++) {
                platform.update("INSERT INTO employee_audit_pending VALUES (?,?,?::uuid)",log,id,info.get("databaseId"));
                reconciliation.retry();
                TenantContext.setTenant(info);
                assertThat(tenant.queryForObject("SELECT count(*) FROM sys_operation_log WHERE id=?",Integer.class,log)).isOne();
                assertThat(platform.queryForObject("SELECT count(*) FROM employee_audit_pending WHERE log_id=?",Integer.class,log)).isZero();
            }
            assertThat(platform.queryForObject("SELECT initialized FROM sys_account_set WHERE id=?",Boolean.class,id)).isTrue();
        } finally {
            TenantContext.clear();
        }
    }

    @Test void bootstrapLoginAndPublicSession() {
        var request = new org.springframework.mock.web.MockHttpServletRequest();
        org.springframework.web.context.request.RequestContextHolder.setRequestAttributes(
            new org.springframework.web.context.request.ServletRequestAttributes(request));
        try {
            TenantContext.setPlatform();
            org.awaitility.Awaitility.await().atMost(java.time.Duration.ofSeconds(30)).until(() ->
                platform.queryForObject("SELECT EXISTS(SELECT 1 FROM sys_account_set WHERE code='FIRST' AND status='READY')", Boolean.class));
            var session=shell.login(new com.bld.erp.system.api.SystemShellController.LoginRequest(
                System.getenv("BLD_BOOTSTRAP_ADMIN"),System.getenv("BLD_BOOTSTRAP_PASSWORD"),"FIRST"));
            assertThat(session).containsEntry("authenticated",true);
            assertThat(shell.accountSets().toString()+session).doesNotContain("databaseName","schemaName","redisKeyPrefix",
                "attachmentPrefix","databaseId","password_ciphertext");
            shell.logout();
        } finally {
            TenantContext.clear();
            org.springframework.web.context.request.RequestContextHolder.resetRequestAttributes();
        }
    }

    @Test void emptyDatabaseOnlyCompensation() throws java.sql.SQLException {
        String blocker = (String) org.springframework.test.util.ReflectionTestUtils.getField(
            MaintenanceChannel.class, "COMPENSATION_BLOCKER");
        assertThat(platform.queryForList("""
            SELECT backend_type FROM (VALUES (NULL), (''), ('client backend'), ('parallel worker'),
                ('walsender'), ('unknown backend'), ('autovacuum worker')) AS activity(backend_type)
            WHERE %s
            """.formatted(blocker),String.class))
            .containsExactlyInAnyOrder(null, "", "client backend", "parallel worker", "walsender", "unknown backend");
        String user="fault_"+UUID.randomUUID();
        platform.update("INSERT INTO sys_user(username,display_name,password_hash) VALUES (?,?,'{disabled}')",user,user);
        UUID actor=NativeFixture.actor(platform,user);
        org.mockito.Mockito.doThrow(new IllegalStateException()).when(ops).migrate(org.mockito.ArgumentMatchers.startsWith("erp_t_"));
        try (var compensation = new OwnedTenantCleanup.Scope(platform)) {
            var job=lifecycle.create(actor,UUID.randomUUID().toString(),user,user,"TEST","2026-06","2026-06");
            compensation.register(job.get("accountSetId"));
            NativeFixture.await(lifecycle,job,actor,"FAILED");
            assertThat(lifecycle.job((UUID)job.get("jobId"),actor)).containsEntry("phase","COMPENSATED");
            assertThat(platform.queryForObject("""
                SELECT status='FAILED' AND NOT EXISTS(SELECT FROM pg_database WHERE datname=a.database_name)
                  AND NOT EXISTS(SELECT FROM pg_roles WHERE rolname=a.database_name||'_rt')
                  AND NOT EXISTS(SELECT FROM sys_account_set_db_credential WHERE account_set_id=a.id)
                FROM sys_account_set a WHERE id=?
                """,Boolean.class,job.get("accountSetId"))).isTrue();
        }
        // A real client (even idle) or a partially migrated database must both prevent deletion.
        for (boolean client : List.of(true,false)) {
            var held = new java.util.concurrent.atomic.AtomicReference<java.sql.Connection>();
            org.mockito.Mockito.doAnswer(call -> {
                var db=maintenance(call.getArgument(0));
                if (client) held.set(db.getDataSource().getConnection());
                else db.execute("CREATE TABLE partial_migration(id int)");
                throw new IllegalStateException();
            }).when(ops).migrate(org.mockito.ArgumentMatchers.startsWith("erp_t_"));
            try (var scope = new OwnedTenantCleanup.Scope(platform)) {
                try {
                    String code="guard_"+UUID.randomUUID();
                    var job=lifecycle.create(actor,UUID.randomUUID().toString(),code,code,"TEST","2026-06","2026-06");
                    scope.register(job.get("accountSetId"));
                    NativeFixture.await(lifecycle,job,actor,"FAILED");
                    assertThat(lifecycle.job((UUID)job.get("jobId"),actor)).containsEntry("phase","NEEDS_MANUAL_REVIEW");
                    String name=platform.queryForObject("SELECT database_name FROM sys_account_set WHERE id=?",String.class,job.get("accountSetId"));
                    if (client) assertThat(held.get().isValid(2)).isTrue();
                    else assertThat(maintenance(name).queryForObject("SELECT count(*) FROM partial_migration",Integer.class)).isZero();
                } finally {
                    if (held.get()!=null) held.get().close();
                }
            }
        }
    }

    @Test void interruptedJobsReleaseUniqueSlot() {
        var actor=platform.queryForObject("SELECT id FROM sys_user WHERE username=?",UUID.class,System.getenv("BLD_BOOTSTRAP_ADMIN"));
        for (var state : List.of("PENDING","RUNNING")) {
            var job=platform.queryForObject("""
                INSERT INTO sys_account_set_job(id,request_id,account_set_id,job_type,status,phase)
                SELECT gen_random_uuid(),?::text,id,'BACKUP',?,'PENDING' FROM sys_account_set WHERE code='FIRST' RETURNING id
                """,UUID.class,UUID.randomUUID(),state);
            assertThatThrownBy(() -> platform.update("""
                INSERT INTO sys_account_set_job(id,request_id,account_set_id,job_type,phase)
                SELECT gen_random_uuid(),?::text,id,'BACKUP','PENDING' FROM sys_account_set WHERE code='FIRST'
                """,UUID.randomUUID())).isInstanceOf(org.springframework.dao.DuplicateKeyException.class);
            if (state.equals("PENDING")) lifecycle.afterSingletonsInstantiated();
            else assertThat(lifecycle.takeover(actor)).isOne();
            assertThat(platform.queryForObject("SELECT status FROM sys_account_set_job WHERE id=?",String.class,job))
                .isEqualTo("NEEDS_MANUAL_REVIEW");
            assertThat(platform.queryForObject("SELECT count(*) FROM sys_platform_operation_log WHERE target_id=? AND action_code='REVIEW_INTERRUPTED_JOB'",Integer.class,job)).isOne();
        }
    }

    private org.springframework.jdbc.core.JdbcTemplate maintenance(String name) {
        return new org.springframework.jdbc.core.JdbcTemplate(new org.springframework.jdbc.datasource.DriverManagerDataSource(
            NativeFixture.tenantUrl(name),System.getenv("BLD_MAINTENANCE_DB_USERNAME"),System.getenv("BLD_MAINTENANCE_DB_PASSWORD")));
    }

    @Test void archiveMediaAndRetryDelete() throws Exception {
        String user="media_"+UUID.randomUUID(),code="IM"+user.substring(6,14);
        platform.update("INSERT INTO sys_user(username,display_name,password_hash) VALUES (?,?,'{disabled}')",user,user);
        UUID actor=NativeFixture.actor(platform,user);
        var row=NativeFixture.create(lifecycle,platform,user,code);
        UUID id=UUID.fromString(row.get("id").toString());
        String name=row.get("databaseName").toString();
        var db=maintenance(name);
        db.update("INSERT INTO md_customer(code,name,audit_status) VALUES ('R2','客户','AUDITED')");
        db.update("INSERT INTO sales_order(bill_no,customer_id,bill_date) SELECT 'R2',id,current_date FROM md_customer WHERE code='R2'");
        var attachment=UUID.randomUUID();
        db.update("""
            INSERT INTO sales_order_attachment(id,order_id,request_id,file_name,content_type,file_size,storage_key,sha256)
            SELECT ?,id,gen_random_uuid(),'order.pdf','application/pdf',1,?,repeat('a',64) FROM sales_order WHERE bill_no='R2'
            """,attachment,attachment+".pdf");
        for(String action:java.util.List.of("BACKUP","RESTORE","ARCHIVE")) {
            assertThatThrownBy(()->lifecycle.maintain(actor,UUID.randomUUID().toString(),id,action,code))
                .isInstanceOfSatisfying(org.springframework.web.server.ResponseStatusException.class,e->{
                    assertThat(e.getStatusCode().value()).isEqualTo(409);
                    assertThat(e.getReason()).contains("订单附件","erp-backup.py","SHA-256");
                });
        }
        assertThat(lifecycle.backups(id)).isEmpty();
        assertThat(db.queryForObject("SELECT count(*) FROM sales_order_attachment",Integer.class)).isOne();
        lifecycle.disableRoute(id);
        platform.update("UPDATE sys_account_set SET status='ARCHIVED' WHERE id=? AND status='DISABLED'",id);
        NativeFixture.await(lifecycle,lifecycle.maintain(actor,UUID.randomUUID().toString(),id,"DELETE",code),actor,"FAILED");
        assertThat(db.queryForObject("SELECT count(*) FROM sales_order_attachment",Integer.class)).isOne();
        platform.update("UPDATE sys_account_set SET status='READY',enabled=true WHERE id=?",id);
        db.update("DELETE FROM sales_order WHERE bill_no='R2'");
        var drawing=UUID.randomUUID();
        var file=UUID.randomUUID();
        db.update("INSERT INTO quality_drawing(id,product_id,version) SELECT ?,id,1 FROM md_product LIMIT 1",drawing);
        db.update("""
            INSERT INTO quality_file(id,drawing_id,version,kind,ordinal,bytes,mime,sha256)
            VALUES(?,?,1,'PAGE',1,1,'image/png',repeat('a',64))
            """,file,drawing);
        assertThatThrownBy(()->lifecycle.maintain(actor,UUID.randomUUID().toString(),id,"ARCHIVE",code))
            .isInstanceOfSatisfying(org.springframework.web.server.ResponseStatusException.class,e->{
                assertThat(e.getStatusCode().value()).isEqualTo(409);
                assertThat(e.getReason()).contains("erp-backup.py","SHA-256");
            });
        assertThat(platform.queryForObject("SELECT status FROM sys_account_set WHERE id=?",String.class,id)).isEqualTo("READY");
        assertThat(lifecycle.backups(id)).isEmpty();
        // Simulate a tenant archived by the previous version, never create a new DB-only archive.
        lifecycle.disableRoute(id);
        platform.update("UPDATE sys_account_set SET status='ARCHIVED' WHERE id=? AND status='DISABLED'",id);
        var root=Path.of(System.getenv("BLD_PRIVATE_ROOT"));
        var folder=root.resolve(id.toString());
        var nested=Files.createDirectories(folder.resolve(row.get("databaseId").toString()).resolve(file.toString()));
        var image=Files.writeString(nested.resolve("1"),"A");
        var original=Files.getPosixFilePermissions(root);
        try {
            Files.setPosixFilePermissions(root,PosixFilePermissions.fromString("r-x------"));
            NativeFixture.await(lifecycle,lifecycle.maintain(actor,UUID.randomUUID().toString(),id,"DELETE",code),actor,"FAILED");
            assertThat(db.queryForObject("SELECT count(*) FROM quality_file",Integer.class)).isOne();
        } finally {
            Files.setPosixFilePermissions(root,original);
        }
        try {
            Files.setPosixFilePermissions(nested,PosixFilePermissions.fromString("r-x------"));
            NativeFixture.await(lifecycle,lifecycle.maintain(actor,UUID.randomUUID().toString(),id,"DELETE",code),actor,"FAILED");
            assertThat(platform.queryForObject("SELECT count(*) FROM pg_database WHERE datname=?",Integer.class,name)).isZero();
            assertThat(image).exists();
        } finally {
            Files.setPosixFilePermissions(nested,PosixFilePermissions.fromString("rwx------"));
        }
        NativeFixture.await(lifecycle,lifecycle.maintain(actor,UUID.randomUUID().toString(),id,"DELETE",code),actor,"SUCCEEDED");
        assertThat(folder).doesNotExist();
        assertThat(platform.queryForObject("SELECT status FROM sys_account_set WHERE id=?",String.class,id)).isEqualTo("DELETED");
    }

    @Test void nativeLifecycle() throws Exception {
        String user="native_"+UUID.randomUUID();
        platform.update("INSERT INTO sys_user(username,display_name,password_hash) VALUES (?,?,'{disabled}')",user,user);
        UUID actor=NativeFixture.actor(platform,user);
        var code="AC"+UUID.randomUUID().toString().substring(0,10);
        var row=NativeFixture.create(lifecycle,platform,user,code);
        var id=UUID.fromString(row.get("id").toString());
        platform.update("""
            INSERT INTO sys_setting(setting_key,setting_value) VALUES ('backup.default_directory',?)
            ON CONFLICT(setting_key) DO UPDATE SET setting_value=excluded.setting_value
            """,System.getenv("DBPT_WORK"));
        try {
            TenantContext.setTenant(row);
            assertPartnerPrivileges();
            assertThat(numbers.nextBillNo("outsourcingMaterialReturn")).isEqualTo("WWTL000001");
            assertThat(numbers.nextBillNo("outsourcingPoolScrap")).isEqualTo("WWHX000001");
            String before=tenant.queryForObject("select xmin::text from tenant_runtime_state",String.class);
            assertThat(tenant.queryForObject("select current_user",String.class)).isEqualTo(row.get("databaseName")+"_rt");
            var request=UUID.randomUUID().toString();
            tenant.update("""
                INSERT INTO doc_edit_lock(document_type,bill_no,holder_user_id,holder_username,holder_display_name,expires_at)
                VALUES ('salesOrder','OLD',?,?,?,now()+interval '1 hour')
                """,actor,user,user);
            var backup=lifecycle.maintain(actor,request,id,"BACKUP",null);
            NativeFixture.await(lifecycle,backup,actor,"SUCCEEDED");
            assertThat(lifecycle.maintain(actor,request,id,"BACKUP",null).get("jobId")).isEqualTo(backup.get("jobId"));
            assertThat(tenant.queryForObject("select xmin::text from tenant_runtime_state",String.class)).isEqualTo(before);
            String file=lifecycle.backups(id).getFirst().get("backupName").toString();
            tenant.update("UPDATE tenant_runtime_state SET first_formal_stock_at=now()");
            NativeFixture.await(lifecycle,lifecycle.maintain(actor,UUID.randomUUID().toString(),id,"RESTORE",file),actor,"FAILED");
            tenant.update("UPDATE tenant_runtime_state SET first_formal_stock_at=null");
            NativeFixture.await(lifecycle,lifecycle.maintain(actor,UUID.randomUUID().toString(),id,"RESTORE",file),actor,"SUCCEEDED");
            assertThatThrownBy(routes::acquire).isInstanceOf(RuntimeException.class);
            var next=platform.queryForMap(AccountSetView.SELECT+" FROM sys_account_set a WHERE id=?",id);
            OwnedTenantCleanup.current().remember(next);
            assertThat(next.get("databaseId")).isNotEqualTo(row.get("databaseId"));
            TenantContext.setTenant(next);
            assertPartnerPrivileges();
            assertThat(tenant.queryForObject("SELECT count(*) FROM doc_edit_lock",Integer.class)).isZero();
            assertThat(tenant.queryForObject("select current_database()",String.class)).isEqualTo(next.get("databaseName"));
            String key="tenant:"+id+":test";
            redis.opsForValue().set(key,"present");
            redis.opsForValue().set(key+"-other","present");
            String neighbor="tenant:"+UUID.randomUUID()+":test";
            redis.opsForValue().set(neighbor,"keep");
            var root=java.nio.file.Path.of(System.getenv("BLD_PRIVATE_ROOT"));
            var media=root.resolve(id.toString());
            var nested=java.nio.file.Files.createDirectories(media.resolve(next.get("databaseId").toString()));
            var keep=java.nio.file.Files.createTempFile(root,"neighbor-",".jpg");
            java.nio.file.Files.createSymbolicLink(nested.resolve("link"),keep);
            java.nio.file.Files.writeString(nested.resolve("photo"),"fixture");
            SweepBarrier.drain(() -> {
                NativeFixture.await(lifecycle,lifecycle.maintain(actor,UUID.randomUUID().toString(),id,"ARCHIVE",code),actor,"SUCCEEDED");
                // Archive must release its own pool. Only then drain any stale
                // test routes opened by other cached contexts before archive.
                assertThat(LocalPools.summaries(routes)).noneMatch(pool -> pool.startsWith(id + "/"));
                OwnedTenantCleanup.closeAll(platform,id.toString(),new HashSet<>(Set.of(next.get("databaseName").toString())));
            });
            // An already archived database is not migrated on startup. Simulate its pre-V15 catalog.
            maintenance(next.get("databaseName").toString()).execute("ALTER TABLE quality_file RENAME TO legacy_fixture_file");
            NativeFixture.await(lifecycle,lifecycle.maintain(actor,UUID.randomUUID().toString(),id,"DELETE",code),actor,"SUCCEEDED");
            assertThat(platform.queryForObject("select count(*) from pg_database where datname=?",Integer.class,next.get("databaseName"))).isZero();
            assertThat(media).doesNotExist();
            assertThat(keep).exists();
            java.nio.file.Files.delete(keep);
            assertThat(lifecycle.backups(id)).hasSize(2);
            assertThat(redis.hasKey(key)).isFalse();
            assertThat(redis.hasKey(key+"-other")).isFalse();
            assertThat(redis.opsForValue().get(neighbor)).isEqualTo("keep");
            redis.delete(neighbor);
        } finally { TenantContext.clear(); }
    }
}
