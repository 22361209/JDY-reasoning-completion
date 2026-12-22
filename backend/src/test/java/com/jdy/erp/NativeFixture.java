package com.jdy.erp;

import com.jdy.erp.system.tenant.*;
import java.util.*;
import static org.assertj.core.api.Assertions.*;

final class NativeFixture {
    static UUID actor(PlatformJdbc db,String username) {
        assertThat(System.getenv("JDY_DB_URL")).isEqualTo("jdbc:postgresql://127.0.0.1:55441/erp_platform");
        UUID id=db.queryForObject("SELECT id FROM sys_user WHERE username=?",UUID.class,username);
        db.update("""
            INSERT INTO sys_user_role(user_id,role_id) SELECT ?,id FROM sys_role WHERE code='ADMIN'
            ON CONFLICT DO NOTHING
            """,id);
        return id;
    }

    static Map<String,Object> create(AccountLifecycle lifecycle, PlatformJdbc db,String user,String code) {
        var actor=actor(db,user);
        var job=lifecycle.create(actor,UUID.randomUUID().toString(),code,code,"TEST","2026-06","2026-06");
        await(lifecycle,job,actor,"SUCCEEDED");
        return db.queryForMap(AccountSetView.SELECT+" FROM sys_account_set a WHERE id=?",job.get("accountSetId"));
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
