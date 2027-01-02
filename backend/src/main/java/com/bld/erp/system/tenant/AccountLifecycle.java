package com.bld.erp.system.tenant;

import com.bld.erp.system.application.AccountSetMaintenanceService;
import com.bld.erp.system.application.BackupLocationService;
import com.bld.erp.system.security.PasswordHashService;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.beans.factory.SmartInitializingSingleton;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.http.HttpStatus;

@Service
public class AccountLifecycle implements SmartInitializingSingleton {
    @org.springframework.beans.factory.annotation.Autowired
    private org.springframework.context.ApplicationEventPublisher lifecycleEvents;

    static final String PLATFORM_VERSION = "16";
    static final String TENANT_VERSION = "35";
    private final org.springframework.data.redis.core.StringRedisTemplate redis;
    private final PlatformJdbc db;
    private final MaintenanceChannel ops;
    private final TenantCredentialCipher cipher;
    private final TenantDataSourceRegistry registry;
    private final BackupLocationService locations;
    private final TransactionTemplate transaction;
    private final Set<UUID> owned = ConcurrentHashMap.newKeySet();
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private static final org.slf4j.Logger LOG = org.slf4j.LoggerFactory.getLogger(AccountLifecycle.class);

    public AccountLifecycle(PlatformJdbc db, MaintenanceChannel ops, TenantCredentialCipher cipher,
            TenantDataSourceRegistry registry, BackupLocationService locations,
            org.springframework.data.redis.core.StringRedisTemplate redis,
            @Qualifier("platformTransactionManager") PlatformTransactionManager manager) {
        this.db=db;
        this.redis=redis;
        this.ops=ops;
        this.cipher=cipher;
        this.registry=registry;
        this.locations=locations;
        this.transaction=new TransactionTemplate(manager);
    }

    @jakarta.annotation.PreDestroy
    void close() { executor.close(); }

    private static void check(boolean ok) {
        if (!ok) throw new ResponseStatusException(HttpStatus.CONFLICT,"账套身份、授权或状态不符合要求");
    }

    private static String name(UUID database) { return "erp_t_"+database.toString().replace("-",""); }

    // Before the web server and @Scheduled workers can access an empty platform.
    @Override
    public void afterSingletonsInstantiated() {
        if (!ops.enabled()) return;
        ops.migrate("erp_platform");
        db.queryForObject("SELECT 1", Integer.class);
        recover(null);
        db.update("""
            UPDATE sys_account_set SET status='FAILED',enabled=false
            WHERE status IN ('PROVISIONING','MIGRATING','DRAINING') AND NOT EXISTS (
              SELECT FROM sys_account_set_job j WHERE j.account_set_id=sys_account_set.id
                AND j.status IN ('PENDING','RUNNING','RETRYING'))
            """);
        for (UUID account : db.queryForList("""
             SELECT id FROM sys_account_set WHERE enabled AND status IN ('READY','MIGRATION_FAILED')
             ORDER BY code
             """,UUID.class)) upgrade(account);
        String username=System.getenv().getOrDefault("BLD_BOOTSTRAP_ADMIN", System.getenv("JDY_BOOTSTRAP_ADMIN"));
        if (username!=null && !username.isBlank() && db.queryForObject("SELECT count(*) FROM sys_user",Long.class)==0) {
            String password=System.getenv().getOrDefault("BLD_BOOTSTRAP_PASSWORD", System.getenv("JDY_BOOTSTRAP_PASSWORD"));
            check(username.matches("[A-Za-z][A-Za-z0-9_-]{3,63}") &&
                !Set.of("admin","warehouse","finance").contains(username.toLowerCase(Locale.ROOT))
                && password!=null && password.strip().length()>=20 && password.chars().distinct().count()>=10);
            var actor=UUID.randomUUID();
            transaction.executeWithoutResult(s -> {
                db.update("INSERT INTO sys_user(id,username,display_name,password_hash) VALUES (?,?,?,?)",
                    actor,username,username,new PasswordHashService().encode(password));
                check(db.update("INSERT INTO sys_user_role(user_id,role_id) SELECT ?,id FROM sys_role WHERE code='ADMIN'",actor)==1);
            });
        }
        if (username!=null && !username.isBlank() && db.queryForObject("""
            SELECT count(*)=1 AND (SELECT count(*) FROM sys_user)=1
              AND NOT EXISTS (SELECT FROM sys_account_set a WHERE status<>'FAILED' OR NOT EXISTS (
                SELECT FROM sys_account_set_job j WHERE j.account_set_id=a.id AND j.job_type='CREATE'
                  AND j.request_id LIKE 'bootstrap-'||(SELECT id::text FROM sys_user LIMIT 1)||'%'))
            FROM sys_user WHERE username=? AND enabled
            """,Boolean.class,username)) {
            var actor=db.queryForObject("SELECT id FROM sys_user WHERE username=?",UUID.class,username);
            int failed=db.queryForObject("SELECT count(*) FROM sys_account_set",Integer.class);
            String period=java.time.YearMonth.now().toString();
            var first=create(actor,"bootstrap-"+actor+"-"+failed,failed==0?"FIRST":"FIRST_"+failed,
                "首个账套","正式",period,period,true);
            check("SUCCEEDED".equals(first.get("status")));
        }
    }

    public void requireAdmin(UUID actor) {
        if (!db.queryForObject("""
            SELECT EXISTS(SELECT FROM sys_user u JOIN sys_user_role ur ON u.id=ur.user_id
              JOIN sys_role r ON r.id=ur.role_id WHERE u.id=? AND u.enabled AND r.enabled AND r.code='ADMIN')
            """,Boolean.class,actor)) throw new ResponseStatusException(HttpStatus.FORBIDDEN);
    }

    public int takeover(UUID actor) {
        requireAdmin(actor);
        return recover(actor);
    }

    // Submission and ownership registration share this monitor. Never take over a local queued job.
    private synchronized int recover(UUID actor) {
        return transaction.execute(s -> {
            int count=0;
            for (UUID id : db.queryForList("""
                SELECT id FROM sys_account_set_job WHERE status IN ('PENDING','RUNNING','RETRYING') FOR UPDATE
                """,UUID.class)) {
                if (owned.contains(id)) continue;
                cleanupInterruptedBackup(id);
                db.update("""
                    UPDATE sys_account_set SET status='FAILED',enabled=false WHERE status IN ('PROVISIONING','MIGRATING','DRAINING')
                    AND id=(SELECT account_set_id FROM sys_account_set_job WHERE id=?)
                    """,id);
                db.update("""
                    UPDATE sys_account_set_job SET status='NEEDS_MANUAL_REVIEW',phase='NEEDS_MANUAL_REVIEW',
                      error_summary='实例中断，请核对数据库和任务现场',finished_at=now(),updated_at=now() WHERE id=?
                    """,id);
                db.update("""
                    INSERT INTO sys_platform_operation_log(module_code,action_code,target_type,target_id,success,
                      account_set_id,actor_type,operated_by,actor_username,account_set_code,account_set_name,actor_display_name)
                    SELECT 'SYSTEM','REVIEW_INTERRUPTED_JOB','sys_account_set_job',j.id,true,j.account_set_id,
                      CASE WHEN u.id IS NULL THEN 'SYSTEM' ELSE 'USER' END,u.id,u.username,a.code,a.name,u.display_name
                    FROM sys_account_set_job j JOIN sys_account_set a ON a.id=j.account_set_id LEFT JOIN sys_user u ON u.id=? WHERE j.id=?
                    """,actor,id);
                count++;
            }
            return count;
        });
    }

    void upgrade(UUID account) {
        try {
            var route=route(account);
            identity(route);
            var version=ops.migrate(route.name());
            verifyRuntime(route);
            mirror(route);
            db.update("UPDATE sys_account_set SET migration_version=? WHERE id=? AND migration_version IS DISTINCT FROM ?",version,account,version);
            db.update("UPDATE sys_account_set SET status='READY' WHERE id=? AND status='MIGRATION_FAILED' AND enabled",account);
        } catch (RuntimeException failure) {
            db.update("UPDATE sys_account_set SET status='MIGRATION_FAILED' WHERE id=? AND status='READY'",account);
            LOG.error("账套升级失败 {} {}",account,failure.getClass().getSimpleName());
        }
    }

    private record Route(UUID account,UUID database,String name,String code,String status,long version) {}

    private Route route(UUID id) {
        return db.queryForObject("SELECT * FROM sys_account_set WHERE id=?", (r,i) ->
            new Route(id,r.getObject("database_id",UUID.class),MaintenanceChannel.checked(r.getString("database_name")),
                r.getString("code"),r.getString("status"),r.getLong("route_version")),id);
    }

    private void verifyRuntime(Route r) {
        check(db.queryForObject("""
            SELECT count(*)=1 FROM sys_account_set_db_credential
            WHERE account_set_id=? AND database_id=? AND runtime_username=?
            """,Boolean.class,r.account(),r.database(),r.name()+"_rt"));
        ops.verifyAccess(r.name());
    }

    private TenantJdbc identity(Route r) {
        var tenant=ops.tenant(r.name());
        check(tenant.queryForObject("""
            SELECT current_database()=? AND account_set_id=? AND database_id=? AND account_set_code=?
            FROM tenant_runtime_state WHERE singleton_key
            """,Boolean.class,r.name(),r.account(),r.database(),r.code()));
        return tenant;
    }

    public void prepareDisabledAccount(UUID account, boolean enabling) {
        var r=route(account);
        check("DISABLED".equals(r.status()));
        var tenant = identity(r);
        if (enabling) {
            try {
                var version=ops.migrate(r.name());
                verifyRuntime(r);
                mirror(r);
                check(db.update("""
                    UPDATE sys_account_set SET migration_version=?
                    WHERE id=? AND database_id=? AND status='DISABLED' AND route_version=?
                    """,version,account,r.database(),r.version()) == 1);
            } catch (RuntimeException failure) {
                LOG.error("重新启用前迁移失败 {} {}",account,failure.getClass().getSimpleName());
                throw new ResponseStatusException(HttpStatus.CONFLICT,"账套迁移未完成，仍保持停用，请检查后重试");
            }
        }
        tenant.update("DELETE FROM doc_edit_lock");
        // Disabling a pre-V32 account must remain possible before its next migration.
        if (Boolean.TRUE.equals(tenant.queryForObject("SELECT to_regclass('public.inv_transfer_bill') IS NOT NULL",Boolean.class)))
            tenant.update("UPDATE inv_transfer_bill SET editor=NULL,lease=NULL,expires_at=NULL WHERE lease IS NOT NULL OR editor IS NOT NULL OR expires_at IS NOT NULL");
    }

    private void mirror(Route r) {
        var row=identity(r).queryForMap("SELECT * FROM tenant_runtime_state WHERE singleton_key");
        check(db.update("""
            UPDATE sys_account_set SET initialized=?,initialized_at=?,inventory_opening_locked=?,
             inventory_opening_locked_at=?,inventory_opening_lock_reason=?
            WHERE id=? AND database_id=? AND (NOT inventory_opening_locked OR ?)
            """,row.get("initialized"),row.get("initialized_at"),row.get("inventory_opening_locked"),
            row.get("inventory_opening_locked_at"),row.get("inventory_opening_lock_reason"),r.account(),r.database(),
            row.get("inventory_opening_locked"))==1);
    }

    public Map<String,Object> job(UUID id, UUID actor) {
        var rows=db.queryForList("""
            SELECT id AS "jobId",account_set_id AS "accountSetId",job_type AS "jobType",phase,status,
              error_summary AS "errorSummary",updated_at AS "updatedAt"
            FROM sys_account_set_job WHERE id=? AND payload->>'actor'=?
            """,id,actor.toString());
        if (rows.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND,"任务不存在");
        return rows.getFirst();
    }

    public Map<String,Object> create(UUID actor,String request,String code,String label,String environment,String accounting,String business) {
        return create(actor,request,code,label,environment,accounting,business,false);
    }

    private Map<String,Object> create(UUID actor,String request,String code,String label,String environment,
                                      String accounting,String business,boolean bootstrap) {
        requireAdmin(actor);
        var id=UUID.randomUUID();
        var database=UUID.randomUUID();
        return submit(actor,request,id,"CREATE",null,bootstrap,() -> db.update("""
            INSERT INTO sys_account_set(id,code,name,environment,database_id,database_name,attachment_prefix,
              redis_key_prefix,accounting_period,business_period,enabled)
            VALUES (?,?,?,?,?,?,?,?,?,?,false)
            """,id,code,label,environment,database,name(database),"account-sets/"+id,"tenant:"+id,accounting,business));
    }

    public void disableRoute(UUID id) {
        transaction.executeWithoutResult(tx->{
            guardRemainingAdmin(id);
            registry.beginDrain(id.toString());
        });
        // Never wait for existing tenant leases while holding a platform transaction.
        registry.finishDrain(id.toString());
    }

    private void guardRemainingAdmin(UUID excluded) {
        db.queryForList("SELECT pg_advisory_xact_lock(268)");
        if(!db.queryForObject("""
            SELECT EXISTS(SELECT FROM sys_user u JOIN sys_user_role ur ON ur.user_id=u.id
              JOIN sys_role r ON r.id=ur.role_id AND r.enabled AND r.code='ADMIN'
              JOIN sys_user_account_set g ON g.user_id=u.id AND g.enabled JOIN sys_role ar ON ar.id=g.role_id AND ar.enabled
              JOIN sys_account_set a ON a.id=g.account_set_id AND a.enabled AND a.status='READY'
              WHERE u.enabled AND a.id<>? AND NOT EXISTS(SELECT FROM sys_account_set_job j
                WHERE j.account_set_id=a.id AND j.job_type='ARCHIVE' AND j.status IN ('PENDING','RUNNING','RETRYING')))
            """,Boolean.class,excluded))
            throw new ResponseStatusException(HttpStatus.CONFLICT,"至少保留一名可登录的系统管理员");
    }

    public Map<String,Object> maintain(UUID actor,String request,UUID id,String type,String argument) {
        authorize(actor,id);
        check(Set.of("BACKUP","RESTORE","ARCHIVE","DELETE").contains(type));
        if(!type.equals("DELETE")) requirePortableBackup(identity(route(id)));
        return submit(actor,request,id,type,argument,false,() -> {
            if("ARCHIVE".equals(type)) guardRemainingAdmin(id);
            var r=route(id);
            check(("DELETE".equals(type) ? "ARCHIVED" : "READY").equals(r.status()));
            if (type.equals("DELETE") || type.equals("ARCHIVE")) check(r.code().equals(argument));
            authorize(actor,id);
        });
    }

    public void authorize(UUID actor,UUID account) {
        if (!db.queryForObject("""
            SELECT EXISTS(SELECT FROM sys_user_account_set a JOIN sys_user u ON u.id=a.user_id
              JOIN sys_role r ON r.id=a.role_id AND r.enabled
              JOIN sys_permission p ON p.role_id=a.role_id
              JOIN sys_permission_catalog c ON c.permission_code=p.permission_code AND c.enabled WHERE a.user_id=? AND a.account_set_id=?
              AND p.permission_code='system.account_set.manage' AND p.enabled AND a.enabled AND u.enabled)
            """,Boolean.class,actor,account)) throw new ResponseStatusException(HttpStatus.FORBIDDEN);
    }

    private synchronized Map<String,Object> submit(UUID actor,String request,UUID account,String type,String argument,boolean bootstrap,Runnable prepare) {
        check(ops.enabled() && request!=null && request.matches("[a-zA-Z0-9_-]{8,120}"));
        var existing=db.queryForList("SELECT id FROM sys_account_set_job WHERE request_id=? AND job_type=? AND (?='CREATE' OR account_set_id=?)",
            UUID.class,request,type,type,account);
        if (!existing.isEmpty()) return job(existing.getFirst(),actor);
        UUID id=UUID.randomUUID();
        try {
            transaction.executeWithoutResult(s -> {
                prepare.run();
                db.update("""
                INSERT INTO sys_account_set_job(id,request_id,account_set_id,job_type,phase,payload)
                VALUES (?,?,?,?,'PENDING',jsonb_build_object('actor',?::text))
                """,id,request,account,type,actor);
            });
        } catch (org.springframework.dao.DuplicateKeyException conflict) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,"编码、请求编号重复或存在活动任务");
        }
        owned.add(id);
        try {
            if (bootstrap) {
                try { execute(id,actor,account,type,argument,bootstrap); }
                finally { owned.remove(id); }
                return job(id,actor);
            }
            executor.execute(() -> {
                try { execute(id,actor,account,type,argument,bootstrap); }
                finally { owned.remove(id); }
            });
        } catch (RejectedExecutionException rejected) {
            owned.remove(id);
            throw rejected;
        }
        return job(id,actor);
    }

    private static final class Compensated extends RuntimeException {}

    private void clearKeys(UUID account) {
        String prefix="tenant:"+account+":";
        var options=org.springframework.data.redis.core.ScanOptions.scanOptions().match(prefix+"*").count(200).build();
        try (var cursor=redis.scan(options)) {
            while (cursor.hasNext()) {
                var key=cursor.next();
                check(key.startsWith(prefix));
                redis.unlink(key);
            }
        }
    }

    private void execute(UUID job,UUID actor,UUID account,String type,String argument,boolean bootstrap) {
        try {
            check(db.update("UPDATE sys_account_set_job SET status='RUNNING',started_at=now(),phase=? WHERE id=? AND status='PENDING'",type,job)==1);
            var r=route(account);
            if (type.equals("CREATE")) requireAdmin(actor); else authorize(actor,account);
            switch(type) {
                case "CREATE" -> provision(r,actor,null,bootstrap);
                case "BACKUP" -> backup(r,actor,job);
                case "RESTORE" -> {
                    verifiedBackup(account,argument);
                    guard(identity(r));
                    registry.evictAndClose(account.toString());
                    guard(identity(r));
                    provision(r,actor,argument,false);
                }
                case "ARCHIVE" -> {
                    requirePortableBackup(identity(r));
                    disableRoute(account);
                    verifiedBackup(account,backup(r,actor,job).toString());
                    check(db.update("UPDATE sys_account_set SET status='ARCHIVED' WHERE id=? AND status='DISABLED'",account)==1);
                }
                case "DELETE" -> {
                    check(r.status().equals("ARCHIVED") && r.code().equals(argument) && name(r.database()).equals(r.name()));
                    authorize(actor,account);
                    check(db.queryForObject("""
                        SELECT EXISTS(SELECT FROM sys_account_set a JOIN sys_account_set_db_credential c
                          ON c.account_set_id=a.id AND c.database_id=a.database_id
                          WHERE a.id=? AND a.status='ARCHIVED' AND a.database_id=? AND a.database_name=?
                            AND a.redis_key_prefix=? AND a.attachment_prefix=? AND c.runtime_username=a.database_name||'_rt')
                        """,Boolean.class,account,r.database(),r.name(),"tenant:"+account,"account-sets/"+account));
                    deleteStorage(r,job);
                    transaction.executeWithoutResult(s -> {
                        db.update("DELETE FROM sys_account_set_db_credential WHERE account_set_id=?",account);
                        db.update("UPDATE sys_account_set SET status='DELETED' WHERE id=?",account);
                    });
                }
                default -> throw new IllegalArgumentException();
            }
            finish(job,actor,account,type,true,"DONE");
        } catch(Exception e) {
            LOG.error("账套任务失败 {} {}",job,e.getClass().getSimpleName());
            cleanupInterruptedBackup(job);
            db.update("UPDATE sys_account_set SET status='FAILED' WHERE id=? AND status IN ('PROVISIONING','MIGRATING')",account);
            finish(job,actor,account,type,false,e instanceof Compensated?"COMPENSATED":"NEEDS_MANUAL_REVIEW");
        }
    }

    private void finish(UUID job,UUID actor,UUID account,String type,boolean ok,String phase) {
        transaction.executeWithoutResult(s -> {
            db.update("""
                INSERT INTO sys_platform_operation_log(module_code,action_code,target_type,target_id,success,operated_by,
                  account_set_id,actor_type,actor_username,failure_reason,account_set_code,account_set_name,actor_display_name)
                SELECT 'SYSTEM',?,'sys_account_set',?,?,u.id,?,'USER',u.username,?,a.code,a.name,u.display_name
                FROM sys_user u JOIN sys_account_set a ON a.id=? WHERE u.id=?
                """,type+"_ACCOUNT_SET",account,ok,account,ok?null:"账套任务失败",account,actor);
            db.update("UPDATE sys_account_set_job SET status=?,phase=?,error_summary=?,updated_at=now(),finished_at=now() WHERE id=?",
                ok?"SUCCEEDED":"FAILED",phase,ok?null:"请运维核查任务和数据库身份",job);
        });
    }

    private void deleteStorage(Route r,UUID job) throws java.io.IOException {
        Path images;
        if(db.queryForObject("SELECT EXISTS(SELECT FROM pg_database WHERE datname=?)",Boolean.class,r.name())) {
            var tenant=identity(r);
            if(hasOrderFiles(tenant)) throw new ResponseStatusException(HttpStatus.CONFLICT,
                "账套含订单附件，禁止删除，请先使用 erp-backup.py 完整备份");
            boolean required=hasImages(tenant);
            images=PrivateImageRoot.account(r.account(),required);
            // Persist the validated scope before DROP. A failed filesystem cleanup must not
            // require reconnecting to a removed database, or trust a different image mount.
            check(db.update("""
                UPDATE sys_account_set_job SET payload=payload||jsonb_build_object(
                    'deleteDatabase',?::text,'deleteImages',?::text)
                WHERE id=? AND account_set_id=? AND job_type='DELETE' AND status='RUNNING'
                """,r.database(),images==null?"":images.toString(),job,r.account())==1);
            clearKeys(r.account());
            ops.drop(r.name());
        } else {
            var previous=db.queryForList("""
                SELECT payload->>'deleteImages' FROM sys_account_set_job
                WHERE account_set_id=? AND job_type='DELETE' AND status IN ('FAILED','NEEDS_MANUAL_REVIEW')
                  AND payload->>'deleteDatabase'=?::text ORDER BY started_at DESC LIMIT 1
                """,String.class,r.account(),r.database());
            check(!previous.isEmpty());
            var expected=previous.getFirst();
            if(expected.isEmpty()) return;
            check(PrivateImageRoot.root().resolve(r.account().toString()).toString().equals(expected));
            images=PrivateImageRoot.account(r.account(),false);
        }
        PrivateImageRoot.removeAccount(images);
    }

    private boolean hasOrderFiles(TenantJdbc tenant) {
        return tenant.queryForObject("SELECT to_regclass('sales_order_attachment') IS NOT NULL",Boolean.class)
            && tenant.queryForObject("SELECT EXISTS(SELECT FROM sales_order_attachment)",Boolean.class);
    }

    private boolean hasImages(TenantJdbc tenant) {
        if(hasOrderFiles(tenant)) return true;
        if(!tenant.queryForObject("SELECT to_regclass('quality_file') IS NOT NULL",Boolean.class)) return false;
        return tenant.queryForObject("SELECT EXISTS(SELECT FROM quality_file)",Boolean.class)
            || tenant.queryForObject("SELECT to_regclass('welding_sop_file') IS NOT NULL",Boolean.class)
                && tenant.queryForObject("SELECT EXISTS(SELECT FROM welding_sop_file)",Boolean.class)
            || tenant.queryForObject("SELECT to_regclass('shipment_photo_file') IS NOT NULL",Boolean.class)
                && tenant.queryForObject("SELECT EXISTS(SELECT FROM shipment_photo_file)",Boolean.class);
    }

    private void requirePortableBackup(TenantJdbc tenant) {
        if(hasImages(tenant)) throw new ResponseStatusException(HttpStatus.CONFLICT,
            "账套含质检私图、货照或订单附件，请先使用 erp-backup.py 完成带私有文件 SHA-256 清单的外部完整备份，应用内不支持备份、恢复或归档");
    }

    private void guard(TenantJdbc tenant) {
        requirePortableBackup(tenant);
        check(tenant.queryForObject("""
            SELECT NOT inventory_opening_locked AND first_formal_stock_at IS NULL AND NOT EXISTS(
              SELECT FROM inv_stock_txn WHERE trace_quality IS DISTINCT FROM 'TEST'
              AND (txn_type IS DISTINCT FROM 'OPENING_STOCK' OR source_bill_type IS DISTINCT FROM 'OPENING_STOCK'))
            FROM tenant_runtime_state WHERE singleton_key
            """,Boolean.class));
    }

    private Path directory() {
        return Path.of(locations.settings().get("directory").toString());
    }

    private String attachments(TenantJdbc tenant) {
        return tenant.queryForObject("""
            SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'kind',v.kind,'index',a.idx,
                'name',a.item->>'name','sha256',encode(sha256(decode(split_part(a.item->>'data',',',2),'base64')),'hex'))
                ORDER BY p.id,v.kind,a.idx),'[]')::text
            FROM md_product p CROSS JOIN LATERAL (VALUES ('drawing',p.drawing_file_data),('image',p.image_file_data)) v(kind,raw)
            CROSS JOIN LATERAL jsonb_array_elements(coalesce(nullif(v.raw,''),'[]')::jsonb) WITH ORDINALITY a(item,idx)
            """,String.class);
    }

    private void cleanupInterruptedBackup(UUID job) {
        String value=db.queryForObject("SELECT payload->>'temporary' FROM sys_account_set_job WHERE id=?",String.class,job);
        if (value==null) return;
        try {
            var temporary=directory().resolve(job+".part");
            if (temporary.toString().equals(value) && Files.isRegularFile(temporary,LinkOption.NOFOLLOW_LINKS))
                try (var pinned=new BackupFile(temporary)) { pinned.delete(); }
            var artifact=temporary.resolveSibling(job+".dump");
            if (temporary.toString().equals(value) && Files.isRegularFile(artifact,LinkOption.NOFOLLOW_LINKS)
                    && db.queryForObject("""
                        SELECT payload->>'artifact'=? AND NOT EXISTS (
                            SELECT FROM sys_account_set_backup WHERE artifact_location=? OR id=?)
                        FROM sys_account_set_job WHERE id=?
                        """,Boolean.class,artifact.toString(),artifact.toString(),job,job))
                try (var pinned=new BackupFile(artifact)) { pinned.delete(); }
        } catch (Exception failure) {
            LOG.warn("备份临时文件需人工核查 {}",job);
        }
    }

    private UUID backup(Route r,UUID actor,UUID job) throws Exception {
        identity(r);
        var id=job;
        var file=directory().resolve(id+".dump");
        var temporary=file.resolveSibling(job+".part");
        check(db.update("""
            UPDATE sys_account_set_job SET payload=payload||jsonb_build_object('temporary',?::text,'artifact',?::text)
            WHERE id=? AND status='RUNNING'
            """,temporary.toString(),file.toString(),job)==1);
        String manifest, digest;
        long size;
        try (var pinned=new BackupFile(temporary); var channel=pinned.open(true)) {
            try {
                manifest=ops.dump(r.name(),channel,tenant -> {
                    requirePortableBackup(tenant);
                    return attachments(tenant);
                });
                size=channel.size();
                digest=MaintenanceChannel.sha(channel);
                var source=identity(r);
                requirePortableBackup(source);
                check(size>0 && manifest.equals(attachments(source)));
                try (var read=pinned.open(false)) {
                    check(read.size()==size && MaintenanceChannel.sha(read).equals(digest));
                }
                pinned.publish(file);
            } catch (Exception failure) {
                pinned.delete();
                throw failure;
            }
        }
        db.update("""
            INSERT INTO sys_account_set_backup(id,account_set_id,account_set_code,account_set_name,backup_name,
                created_by,artifact_location,size_bytes,sha256,format_version,attachment_manifest,source_database_id)
            SELECT ?,id,code,name,?,?,?,?,?,'PG16',?::jsonb,database_id FROM sys_account_set WHERE id=?
            """,id,id.toString(),actor,file.toString(),size,digest,manifest,r.account());
        return id;
    }

    public List<Map<String,Object>> backups(UUID account) {
        return db.queryForList("""
            SELECT backup_name AS "backupName",size_bytes AS "sizeBytes",sha256,created_at AS "createdAt",
             restored_at AS "restoredAt" FROM sys_account_set_backup WHERE account_set_id=? ORDER BY created_at DESC
            """,account);
    }

    private Map<String,Object> verifiedBackup(UUID account,String backup) throws Exception {
        var row=db.queryForMap("""
            SELECT artifact_location,sha256,attachment_manifest::text AS manifest,source_database_id
            FROM sys_account_set_backup WHERE account_set_id=? AND id=? AND backup_name=? AND format_version='PG16'
            """,account,UUID.fromString(backup),backup);
        var file=directory().resolve(UUID.fromString(backup)+".dump");
        check(file.toString().equals(row.get("artifact_location")));
        try (var pinned=new BackupFile(file); var channel=pinned.open(false)) {
            check(MaintenanceChannel.sha(channel).equals(row.get("sha256")));
        }
        return row;
    }

    // CREATE only. Claim the empty database before touching any seed rows. A restore or
    // an existing tenant already has a runtime identity and cannot pass this insert.
    static void initializeNewTenant(TenantJdbc tenant, UUID account, UUID database, String code, boolean bootstrap) {
        var manager = new org.springframework.jdbc.datasource.DataSourceTransactionManager(
            Objects.requireNonNull(tenant.getDataSource()));
        new TransactionTemplate(manager).executeWithoutResult(tx -> {
            check(tenant.update("""
                INSERT INTO tenant_runtime_state(account_set_id,database_id,account_set_code)
                SELECT ?,?,? WHERE current_database()=? AND NOT EXISTS (SELECT FROM tenant_runtime_state)
                """, account, database, code, name(database)) == 1);
            if (bootstrap) return;
            tenant.update("DELETE FROM inv_safety_stock_setting");
            tenant.update("DELETE FROM md_product");
            tenant.update("DELETE FROM md_product_name");
            tenant.update("DELETE FROM md_customer");
            tenant.update("DELETE FROM md_supplier");
            tenant.update("DELETE FROM md_product_category");
            tenant.update("DELETE FROM md_warehouse");
            tenant.update("DELETE FROM md_production_department");
            tenant.update("DELETE FROM md_unit");
            // RESTART uses each sequence's own START WITH and rolls back with the deletes.
            tenant.execute("ALTER SEQUENCE md_product_system_no_seq RESTART");
            tenant.execute("ALTER SEQUENCE md_customer_system_no_seq RESTART");
            tenant.execute("ALTER SEQUENCE md_supplier_system_no_seq RESTART");
            tenant.execute("ALTER SEQUENCE md_warehouse_system_no_seq RESTART");
            tenant.execute("ALTER SEQUENCE md_production_department_system_no_seq RESTART");
        });
    }

    private void provision(Route r,UUID actor,String backup,boolean bootstrap) throws Exception {
        UUID account=r.account();
        UUID database=backup==null?r.database():UUID.randomUUID();
        String target=name(database);
        if (backup==null) check(r.status().equals("PROVISIONING") && target.equals(r.name()));
        check(db.update("""
            UPDATE sys_account_set_job SET phase='PROVISIONING',updated_at=now(),
                payload=payload||jsonb_build_object('target',?::text)
            WHERE account_set_id=? AND status='RUNNING'
            """,database,account)==1);
        long oid=ops.create(target);
        db.update("UPDATE sys_account_set_job SET phase='MIGRATING',updated_at=now() WHERE account_set_id=? AND status='RUNNING'",account);
        var tenant=ops.tenant(target);
        final String version;
        if (backup==null) {
            check(db.update("UPDATE sys_account_set SET status='MIGRATING' WHERE id=? AND status='PROVISIONING'",account)==1);
            try {
                version=ops.migrate(target);
            } catch (RuntimeException ex) {
                if (ops.compensate(target,oid)) throw new Compensated();
                throw ex;
            }
            initializeNewTenant(tenant,account,database,r.code(),bootstrap);
        } else {
            var row=verifiedBackup(account,backup);
            try (var pinned=new BackupFile(Path.of(row.get("artifact_location").toString())); var channel=pinned.open(false)) {
                check(MaintenanceChannel.sha(channel).equals(row.get("sha256")));
                ops.restore(target,channel);
            }
            version=ops.migrate(target);
            check(attachments(tenant).equals(row.get("manifest")));
            guard(tenant);
            check(tenant.update("""
                UPDATE tenant_runtime_state SET database_id=? WHERE account_set_id=? AND database_id=? AND account_set_code=?
                """,database,account,row.get("source_database_id"),r.code())==1);
            AccountSetMaintenanceService.reconcileAfterRestore(tenant);
        }
        var secret=ops.grant(target);
        ops.verifyAccess(target);
        var encrypted=cipher.encrypt(secret,database.toString());
        transaction.executeWithoutResult(s -> {
            if (backup!=null) {
                db.update("DELETE FROM sys_session_account_scope WHERE account_set_id=?",account);
                db.update("DELETE FROM sys_account_set_db_credential WHERE account_set_id=?",account);
                db.update("UPDATE sys_account_set_backup SET restored_at=now(),restored_by=? WHERE account_set_id=? AND backup_name=?",
                    actor,account,backup);
            } else {
                check(db.update("""
                    INSERT INTO sys_user_account_set(user_id,account_set_id,role_id)
                    SELECT ?,?,ur.role_id FROM sys_user_role ur JOIN sys_role r ON r.id=ur.role_id
                    JOIN sys_permission p ON p.role_id=r.id JOIN sys_user u ON u.id=ur.user_id
                    WHERE ur.user_id=? AND u.enabled AND r.enabled AND p.enabled AND p.permission_code='system.account_set.manage'
                    ORDER BY (r.code='ADMIN') DESC,r.code LIMIT 1
                    """,actor,account,actor)==1);
            }
            check(db.update("""
                UPDATE sys_account_set SET database_id=?,database_name=?,status='READY',enabled=true,
                  route_version=route_version+1,migration_version=?
                WHERE id=? AND database_id=? AND status=? AND NOT inventory_opening_locked
                """,database,target,version,account,r.database(),backup==null?"MIGRATING":"DISABLED")==1);
            db.update("""
                INSERT INTO sys_account_set_db_credential(account_set_id,database_id,runtime_username,password_ciphertext,key_version)
                VALUES (?,?,?,?,1)
                """,account,database,target+"_rt",encrypted);
            mirror(route(account));
            if(backup!=null) lifecycleEvents.publishEvent(new com.bld.erp.system.tenant.TenantContext.Ready(account.toString()));
        });
    }
}
