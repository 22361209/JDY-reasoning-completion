package com.bld.erp.workbench;

import com.bld.erp.system.security.CurrentPermissionService;
import com.bld.erp.system.security.CurrentSessionService;
import com.bld.erp.system.tenant.TenantJdbc;
import com.bld.erp.system.tenant.TenantTransactional;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class WorkbenchLayoutService {
    public record Preferences(List<String> pinnedEntries, Map<String, Boolean> visibleSections, Boolean reset) {}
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
        return new Preferences(WorkbenchEntries.defaults(user), Map.of(), false);
    }

    private Preferences decode(String value) {
        try {
            var saved = json.readValue(value, Preferences.class);
            return new Preferences(saved.pinnedEntries.stream().filter(key -> WorkbenchEntries.allowed(key, user)).toList(),
                saved.visibleSections, false);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("工作台偏好格式异常", e);
        }
    }

    @TenantTransactional(readOnly = true)
    public Preferences load() {
        var rows = db.query("""
            SELECT jsonb_build_object('pinnedEntries',pinned_entries,'visibleSections',visible_sections)::text
            FROM sys_user_workbench_pref WHERE user_id=?::uuid
            """, (rs, i) -> decode(rs.getString(1)), session.currentUserId());
        return rows.isEmpty() ? defaults() : rows.getFirst();
    }

    @TenantTransactional
    public Preferences save(Preferences body) {
        var prefs = Boolean.TRUE.equals(body.reset) ? defaults() : body;
        var pins = prefs.pinnedEntries;
        var flags = prefs.visibleSections;
        if (pins == null || pins.size() > 80 || new HashSet<>(pins).size() != pins.size()
                || pins.stream().anyMatch(key -> !WorkbenchEntries.allowed(key, user))
                || flags == null || !SECTIONS.containsAll(flags.keySet()) || flags.values().stream().anyMatch(Objects::isNull)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "工作台入口或显示选项无效，请刷新后重试");
        }
        db.update("""
            INSERT INTO sys_user_workbench_pref(user_id,pinned_entries,visible_sections)
            VALUES (?::uuid,?::jsonb,?::jsonb)
            ON CONFLICT (user_id) DO UPDATE SET pinned_entries=excluded.pinned_entries,
                visible_sections=excluded.visible_sections,updated_at=now()
            """, session.currentUserId(), json.valueToTree(pins).toString(), json.valueToTree(flags).toString());
        return prefs;
    }
}
