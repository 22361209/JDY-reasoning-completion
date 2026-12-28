package com.bld.erp;

import com.bld.erp.system.tenant.*;
import java.util.*;
import static org.assertj.core.api.Assertions.*;

final class NativeFixture {
    static void requirePlatform() {
        requireDatabase(System.getenv("BLD_DB_URL"), "erp_platform");
    }

    static void requireDatabase(String url, String database) {
        assertThat(database).isIn("erp_platform", "outsourcing_baseline");
        requireEndpoint(url, database);
    }

    static String tenantUrl(String database) {
        requirePlatform();
        assertThat(database).matches("erp_t_[0-9a-f]{32}");
        String url = System.getenv("BLD_DB_URL").replace("erp_platform", database);
        requireEndpoint(url, database);
        return url;
    }

    private static void requireEndpoint(String url, String database) {
        String port = System.getenv("DBPT_PG_PORT");
        assertThat(port).matches("[1-9][0-9]{4}");
        assertThat(Integer.parseInt(port)).isBetween(10000, 65535);
        assertThat(url).isIn("jdbc:postgresql://127.0.0.1:" + port + "/" + database,
                             "jdbc:postgresql://localhost:" + port + "/" + database);
    }

    static UUID actor(PlatformJdbc db,String username) {
        NativeFixture.requirePlatform();
        UUID id=db.queryForObject("SELECT id FROM sys_user WHERE username=?",UUID.class,username);
        db.update("""
            INSERT INTO sys_user_role(user_id,role_id) SELECT ?,id FROM sys_role WHERE code='ADMIN'
            ON CONFLICT DO NOTHING
            """,id);
        return id;
    }

    static Map<String,Object> create(AccountLifecycle lifecycle, PlatformJdbc db,String user,String code) {
        var actor=actor(db,user);
        var scope = OwnedTenantCleanup.current();
        var request=UUID.randomUUID().toString();
        boolean clone=FixtureDriver.register(request, db);
        String database=null;
        try {
            var job=lifecycle.create(actor,request,code,code,"TEST","2026-06","2026-06");
            scope.register(job.get("accountSetId"));
            await(lifecycle,job,actor,"SUCCEEDED");
            var created = db.queryForMap(AccountSetView.SELECT+" FROM sys_account_set a WHERE id=?",job.get("accountSetId"));
            scope.remember(created);
            database=created.get("databaseName").toString();
            return created;
        } finally {
            if (clone) FixtureDriver.finish(request, database);
        }
    }

    static void await(AccountLifecycle lifecycle,Map<String,Object> job,UUID actor,String status) {
        for (int i=0;i<1500;i++) {
            job=lifecycle.job((UUID)job.get("jobId"),actor);
            if (!Set.of("PENDING","RUNNING").contains(job.get("status"))) break;
            try { Thread.sleep(20); } catch(InterruptedException e) { throw new AssertionError(e); }
        }
        assertThat(job).containsEntry("status",status);
    }
}
