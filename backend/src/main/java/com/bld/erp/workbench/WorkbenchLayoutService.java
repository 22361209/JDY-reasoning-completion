package com.bld.erp.workbench;

import com.bld.erp.system.security.CurrentPermissionService;
import com.bld.erp.system.security.CurrentSessionService;
import com.bld.erp.system.tenant.TenantJdbc;
import com.bld.erp.system.tenant.TenantTransactional;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class WorkbenchLayoutService {
    public record Preferences(List<String> pinnedEntries, Map<String, Boolean> visibleSections, long version) {}
    public record Change(List<String> pinnedEntries, Map<String, Boolean> visibleSections,
                         Boolean reset, Long expectedVersion, UUID requestId) {}
    private static final Set<String> SECTIONS = Set.of("pins", "metrics", "deadlines", "salesOrder", "productionTask",
        "purchaseOrder", "approvals", "recent", "reports", "sales", "pending", "stock", "photos", "transit");
    private final ObjectMapper json = new ObjectMapper();
    private final TenantJdbc db;
    private final CurrentSessionService session;
    private final CurrentPermissionService user;

    public WorkbenchLayoutService(TenantJdbc db, CurrentSessionService session, CurrentPermissionService user) {
        this.db = db;
        this.session = session;
        this.user = user;
    }

    private Preferences defaults() {
        return new Preferences(WorkbenchEntries.defaults(user), Map.of(), 0);
    }

    private Preferences decode(String value) {
        try {
            var saved = json.readValue(value, Preferences.class);
            return new Preferences(saved.pinnedEntries.stream().filter(key -> WorkbenchEntries.allowed(key, user)).toList(),
                saved.visibleSections, saved.version);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("工作台偏好格式异常", e);
        }
    }

    @TenantTransactional(readOnly = true)
    public Preferences load() {
        var rows = db.query("""
            SELECT jsonb_build_object('pinnedEntries',pinned_entries,'visibleSections',visible_sections,'version',version)::text
            FROM sys_user_workbench_pref WHERE user_id=?::uuid
            """, (rs, i) -> decode(rs.getString(1)), session.currentUserId());
        return rows.isEmpty() ? defaults() : rows.getFirst();
    }

    private byte[] digest(Change request) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(json.writeValueAsBytes(request));
        } catch (NoSuchAlgorithmException | JsonProcessingException error) {
            throw new IllegalStateException("无法生成工作台偏好请求摘要", error);
        }
    }

    @TenantTransactional
    public Preferences save(Change body) {
        if (body.requestId == null || body.expectedVersion == null || body.expectedVersion < 0
                || body.expectedVersion == Long.MAX_VALUE) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "缺少有效的请求标识或偏好版本");
        }
        boolean reset = Boolean.TRUE.equals(body.reset);
        var pins = reset ? WorkbenchEntries.defaults(user) : body.pinnedEntries;
        Map<String, Boolean> flags = reset ? Map.of() : body.visibleSections;
        if (pins == null || pins.size() > 80 || new HashSet<>(pins).size() != pins.size()
                || pins.stream().anyMatch(key -> !WorkbenchEntries.allowed(key, user))
                || flags == null || flags.keySet().stream().anyMatch(key -> key == null || !SECTIONS.contains(key))
                || flags.values().stream().anyMatch(Objects::isNull)
                || reset && (body.pinnedEntries != null || body.visibleSections != null)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "工作台入口或显示选项无效，请刷新后重试");
        }
        var uid = session.currentUserId();
        var hash = digest(new Change(body.pinnedEntries, new TreeMap<>(flags), reset, body.expectedVersion, body.requestId));
        var entries = json.valueToTree(pins).toString();
        var sections = json.valueToTree(flags).toString();
        // The unique key serializes first creation. Subsequent writes compare the persisted version,
        // including reset. A retry may acknowledge only the latest matching command.
        int inserted = body.expectedVersion == 0 ? db.update("""
            INSERT INTO sys_user_workbench_pref(user_id,pinned_entries,visible_sections,version,last_request_id,last_request_digest)
            VALUES (?::uuid,?::jsonb,?::jsonb,1,?,?) ON CONFLICT (user_id) DO NOTHING
            """, uid, entries, sections, body.requestId, hash) : 0;
        if (inserted == 1 || db.update("""
            UPDATE sys_user_workbench_pref SET pinned_entries=?::jsonb,visible_sections=?::jsonb,updated_at=now(),
                version=version+1,last_request_id=?,last_request_digest=?
            WHERE user_id=?::uuid AND version=? AND last_request_id IS DISTINCT FROM ?
            """, entries, sections, body.requestId, hash, uid, body.expectedVersion, body.requestId) == 1) {
            return new Preferences(pins, flags, body.expectedVersion + 1);
        }
        var replay = db.query("""
            SELECT jsonb_build_object('pinnedEntries',pinned_entries,'visibleSections',visible_sections,'version',version)::text
            FROM sys_user_workbench_pref WHERE user_id=?::uuid AND version=? AND last_request_id=? AND last_request_digest=?
            """, (rs, i) -> decode(rs.getString(1)), uid, body.expectedVersion + 1, body.requestId, hash);
        if (!replay.isEmpty()) return replay.getFirst();
        throw new ResponseStatusException(HttpStatus.CONFLICT, "工作台偏好已更新，请重新加载");
    }
}
