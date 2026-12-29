package com.bld.erp.system.application;

import com.bld.erp.shared.application.OperationLogCommand;
import com.bld.erp.shared.application.OperationLogService;
import com.bld.erp.system.security.*;
import com.bld.erp.system.tenant.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.sql.Timestamp;
import java.time.*;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import static com.bld.erp.system.security.OpenAccess.*;

@Service
public class ApiTokens {
    private static final SecureRandom RANDOM=new SecureRandom();
    private static final ObjectMapper JSON=new ObjectMapper();
    private final PlatformJdbc db;
    private final CurrentPermissionService permissions;
    private final CurrentSessionService sessions;
    private final OperationLogService logs;

    public ApiTokens(PlatformJdbc db, CurrentPermissionService permissions, CurrentSessionService sessions,
                     OperationLogService logs) {
        this.db=db;
        this.permissions=permissions;
        this.sessions=sessions;
        this.logs=logs;
    }

    public record Create(String name, UUID accountSetId, String roleCode, List<String> scopes,
                         boolean allowWriteDraft, Integer rateLimitPerMin, Instant expiresAt) {}
    public record Revoke(UUID id,Long expectedVersion) {}
    public record Issued(UUID id,String token) {
        // Debug formatting of the response must never render the one-time credential.
        @Override public String toString() { return "Issued[id="+id+"]"; }
    }

    private void admin() {
        if (current()!=null || !permissions.platformAdmin()) throw forbidden();
    }

    private static Set<String> parse(String value) {
        try { return Set.copyOf(Arrays.asList(JSON.readValue(value,String[].class))); }
        catch (Exception ex) { throw unauthorized(); }
    }

    @PlatformTransactional(readOnly=true)
    public Map<String,Object> list() {
        admin();
        var rows=db.queryForList("""
            SELECT t.id,t.name,t.token_prefix AS "tokenPrefix",a.name AS "accountName",a.code AS "accountCode",
                r.name AS "roleName",t.scopes,t.allow_write_draft AS "allowWriteDraft",
                t.rate_limit_per_min AS "rateLimitPerMin",t.expires_at AS "expiresAt",
                t.last_used_at AS "lastUsedAt",t.last_used_ip AS "lastUsedIp",t.version,
                CASE WHEN t.revoked_at IS NOT NULL THEN 'REVOKED'
                     WHEN t.expires_at<=now() THEN 'EXPIRED' ELSE 'ACTIVE' END AS status
            FROM sys_api_token t JOIN sys_account_set a ON a.id=t.account_set_id
            JOIN sys_role r ON r.code=t.role_code ORDER BY t.created_at DESC,t.id
            """);
        rows.forEach(row->row.put("scopes",parse((String)row.get("scopes"))));
        return Map.of("items",rows,"labels",LABELS,
            "accounts",db.queryForList("SELECT id,code,name FROM sys_account_set WHERE enabled AND status='READY' ORDER BY code"),
            "roles",db.queryForList("""
                SELECT code,name FROM sys_role WHERE enabled AND code<>'ADMIN' AND builtin_kind IS DISTINCT FROM 'ADMIN'
                ORDER BY name,code
                """));
    }

    @PlatformTransactional
    public Issued create(Create c) {
        admin();
        int rate=c.rateLimitPerMin==null?60:c.rateLimitPerMin;
        if (c.name==null || c.name.isBlank() || c.name.length()>80 || c.name.matches("(?s).*\\p{Cntrl}.*")
                || c.name.contains("bld_live_") || c.scopes==null || c.scopes.isEmpty() || c.scopes.size()>LABELS.size()
                || c.scopes.stream().anyMatch(s->s==null || !LABELS.containsKey(s))
                || new HashSet<>(c.scopes).size()!=c.scopes.size()
                || c.allowWriteDraft!=c.scopes.stream().anyMatch(WRITES::contains)
                || rate<1 || rate>600 || c.expiresAt!=null && !c.expiresAt.isAfter(Instant.now())
                || db.queryForList("""
                    SELECT a.id FROM sys_account_set a,sys_role r WHERE a.id=? AND a.enabled AND a.status='READY'
                    AND r.code=? AND r.enabled AND r.code<>'ADMIN' AND r.builtin_kind IS DISTINCT FROM 'ADMIN'
                    FOR SHARE OF a,r
                    """,c.accountSetId,c.roleCode).isEmpty())
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"请核对名称、账套、权限组、授权范围、限流和有效期");
        var id=UUID.randomUUID();
        var bytes=new byte[32];
        RANDOM.nextBytes(bytes);
        String secret="bld_live_"+HexFormat.of().formatHex(bytes);
        String prefix=secret.substring(0,17);
        db.update("""
            INSERT INTO sys_api_token(id,name,token_prefix,token_hash,account_set_id,role_code,scopes,
                allow_write_draft,rate_limit_per_min,expires_at,created_by)
            VALUES(?,?,?,?,?,?,?,?,?,?,?::uuid)
            """,id,c.name.strip(),prefix,digest(secret),c.accountSetId,c.roleCode,JSON.valueToTree(c.scopes).toString(),
            c.allowWriteDraft,rate,c.expiresAt==null?null:Timestamp.from(c.expiresAt),sessions.currentUserId());
        audit("CREATE",id,prefix);
        return new Issued(id,secret);
    }

    @PlatformTransactional
    public void revoke(Revoke command) {
        admin();
        UUID id=command.id;
        var rows=db.queryForList("""
            UPDATE sys_api_token SET revoked_at=now(),revoked_by=?::uuid,version=version+1
            WHERE id=? AND version=? AND revoked_at IS NULL RETURNING token_prefix
            """,String.class,sessions.currentUserId(),id,command.expectedVersion);
        if (rows.isEmpty()) throw new ResponseStatusException(HttpStatus.CONFLICT,"密钥状态已变化，请刷新");
        audit("REVOKE",id,rows.getFirst());
    }

    private void audit(String action, UUID id, String prefix) {
        logs.logPlatform(OperationLogCommand.success("SYSTEM",action,"sys_api_token",id,prefix,
            OperationLogCommand.ActorMode.CURRENT_USER,null,null,null,null));
    }

    private static ResponseStatusException unauthorized() {
        return new ResponseStatusException(HttpStatus.UNAUTHORIZED,"密钥无效");
    }

    // Row lock serializes minute accounting, last use and revocation across JVMs.
    @PlatformTransactional
    public OpenAccess authenticate(String secret,List<String> accounts,String ip) {
        if (!secret.matches("bld_live_[0-9a-f]{64}")) throw unauthorized();
        String hash=digest(secret);
        var rows=db.queryForList(AccountSetView.SELECT+"""
            ,t.id AS token_id,t.name AS token_name,t.token_prefix,t.token_hash,t.scopes,t.allow_write_draft,
             t.expires_at,r.id AS role_id
            FROM sys_api_token t JOIN sys_account_set a ON a.id=t.account_set_id
            JOIN sys_role r ON r.code=t.role_code
            WHERE t.token_hash=? AND t.revoked_at IS NULL AND (t.expires_at IS NULL OR t.expires_at>clock_timestamp())
            AND a.enabled AND a.status='READY' AND r.enabled AND r.builtin_kind IS DISTINCT FROM 'ADMIN'
            FOR UPDATE OF t
            """,hash);
        if (rows.isEmpty()) throw unauthorized();
        var row=new LinkedHashMap<>(rows.getFirst());
        if (!MessageDigest.isEqual(hash.getBytes(StandardCharsets.US_ASCII),
                row.remove("token_hash").toString().getBytes(StandardCharsets.US_ASCII))) throw unauthorized();
        if (accounts.stream().anyMatch(a->!a.equals(row.get("id")))) throw forbidden();
        UUID id=(UUID)row.get("token_id");
        var expires=(Timestamp)row.get("expires_at");
        if (expires!=null && !expires.toInstant().isAfter(Instant.now())) throw unauthorized();
        if (db.update("""
            UPDATE sys_api_token SET minute_calls=CASE WHEN last_used_at>=date_trunc('minute',statement_timestamp())
                THEN minute_calls+1 ELSE 1 END,last_used_at=statement_timestamp(),last_used_ip=?
            WHERE id=? AND (minute_calls<rate_limit_per_min OR last_used_at<date_trunc('minute',statement_timestamp()))
            """,ip==null?null:ip.substring(0,Math.min(ip.length(),64)),id)==0) throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS,"请求过于频繁");
        var rights=new TreeSet<>(db.queryForList("""
            SELECT p.permission_code FROM sys_permission p JOIN sys_permission_catalog c USING(permission_code)
            WHERE p.role_id=? AND p.enabled AND c.enabled
            """,String.class,row.get("role_id")));
        rights.retainAll(parse((String)row.get("scopes")));
        rights.retainAll(LABELS.keySet());
        boolean write=Boolean.TRUE.equals(row.get("allow_write_draft"));
        if (!write) rights.removeAll(WRITES);
        if (!rights.contains("master.customerMaterialPrice.read")) rights.remove("sales.out.read");
        if (!rights.contains("master.supplierMaterialPrice.read")) rights.remove("purchase.in.read");
        if (!rights.contains("sales.order.read")) rights.remove(SALES);
        if (!rights.contains("purchase.order.read")) rights.remove(PURCHASE);
        return new OpenAccess(id,(String)row.get("token_name"),(String)row.get("token_prefix"),Collections.unmodifiableMap(row),
            Set.copyOf(rights),write && !Collections.disjoint(rights,WRITES),expires==null?null:expires.toInstant());
    }
}
