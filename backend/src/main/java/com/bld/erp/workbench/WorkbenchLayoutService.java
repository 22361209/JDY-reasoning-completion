package com.bld.erp.workbench;

import com.bld.erp.system.security.CurrentPermissionService;
import com.bld.erp.system.security.CurrentSessionService;
import com.bld.erp.system.tenant.TenantJdbc;
import com.bld.erp.system.tenant.TenantTransactional;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class WorkbenchLayoutService {
    public record Preferences(List<String> pinnedEntries, Map<String, Boolean> visibleSections, long version,
                              boolean productionReadable, List<String> sectionOrder, List<String> deadlineCardOrder) {}
    public record Change(List<String> pinnedEntries, Map<String, Boolean> visibleSections,
                         Boolean reset, Long expectedVersion, UUID requestId,
                         @JsonInclude(JsonInclude.Include.NON_NULL) List<String> sectionOrder,
                         @JsonInclude(JsonInclude.Include.NON_NULL) List<String> deadlineCardOrder) {
        public Change(List<String> pins, Map<String, Boolean> flags, Boolean reset, Long version, UUID requestId) {
            this(pins, flags, reset, version, requestId, null, null);
        }
    }

    private static final List<String> DEFAULT_ORDER = List.of("pins", "deadlines", "approvals", "recent");
    private static final List<String> PUBLIC_CARDS = List.of("salesOrder", "purchaseOrder");
    private static final Set<String> SECTIONS = Set.of("pins", "metrics", "deadlines", "salesOrder", "productionTask",
        "purchaseOrder", "approvals", "recent", "reports", "sales", "pending", "stock", "photos", "transit");
    // Sparse flags in the existing JSON object. Absent workshop keys are visible by default.
    private static final String WORKSHOP = "productionTask:";
    private static final int MAX_WORKSHOPS = 512;
    private static boolean production(String key) {
        return key.equals("productionTask") || key.startsWith(WORKSHOP);
    }

    private static void validateSections(Map<String, Boolean> flags) {
        if (flags == null || flags.size() > SECTIONS.size() + MAX_WORKSHOPS) throw invalid();
        int hidden = 0;
        for (var entry : flags.entrySet()) {
            var key = entry.getKey();
            if (key == null || entry.getValue() == null) throw invalid();
            if (SECTIONS.contains(key)) continue;
            if (entry.getValue() || ++hidden > MAX_WORKSHOPS) throw invalid();
            validateWorkshop(key);
        }
    }

    private static void validateWorkshop(String key) {
        if (!key.startsWith(WORKSHOP) || key.length() > WORKSHOP.length() + 160) throw invalid();
        // The empty code denotes the unassigned group. Keep punctuation in real codes.
        String code = key.substring(WORKSHOP.length());
        if (code.codePointCount(0, code.length()) > 80 || !code.equals(code.strip())
                || code.codePoints().anyMatch(c -> Character.isISOControl(c)
                    || Character.getType(c) == Character.FORMAT || Character.getType(c) == Character.SURROGATE
                    || c == 0x034F || c == 0x2028 || c == 0x2029)) throw invalid();
    }

    private static void validateOrder(Change body) {
        var order = body.sectionOrder;
        if (order != null && (order.size() != DEFAULT_ORDER.size() || !order.containsAll(DEFAULT_ORDER))) throw invalid();
        var cards = body.deadlineCardOrder;
        if (cards == null) return;
        if (cards.size() > MAX_WORKSHOPS + PUBLIC_CARDS.size()) throw invalid();
        var seen = new HashSet<String>();
        int workshops = 0;
        for (String key : cards) {
            if (key == null || !seen.add(key)) throw invalid();
            if (PUBLIC_CARDS.contains(key)) continue;
            if (++workshops > MAX_WORKSHOPS) throw invalid();
            validateWorkshop(key);
        }
    }

    // Replace only the submitted positions. Other slots can belong to a revoked role,
    // a temporarily disabled workshop, or a layout loaded immediately before regrant.
    private static List<String> mergeCards(List<String> previous, List<String> changes) {
        if (changes == null || changes.isEmpty()) return previous;
        var submitted = new HashSet<>(changes);
        var next = changes.iterator();
        var merged = new ArrayList<String>();
        for (String key : previous) merged.add(submitted.contains(key) ? next.next() : key);
        next.forEachRemaining(merged::add);
        if (merged.stream().filter(WorkbenchLayoutService::production).count() > MAX_WORKSHOPS) throw invalid();
        return merged;
    }

    private static ResponseStatusException invalid() {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, "工作台入口或显示选项无效，请刷新后重试");
    }

    private final ObjectMapper json = new ObjectMapper();
    private final TenantJdbc db;
    private final CurrentSessionService session;
    private final CurrentPermissionService user;

    public WorkbenchLayoutService(TenantJdbc db, CurrentSessionService session, CurrentPermissionService user) {
        this.db = db;
        this.session = session;
        this.user = user;
    }

    private Preferences decode(String value, boolean includeProduction) {
        try {
            // Both V30 tables carry the optional arrays inside visible_sections.
            var root = (ObjectNode) json.readTree(value);
            var flags = (ObjectNode) root.get("visibleSections");
            for (String field : List.of("sectionOrder", "deadlineCardOrder")) {
                if (flags.has(field)) root.set(field, flags.remove(field));
            }
            var saved = json.treeToValue(root, Preferences.class);
            return project(saved.pinnedEntries.stream().filter(key -> WorkbenchEntries.allowed(key, user)).toList(),
                saved.visibleSections, saved.version, includeProduction,
                saved.sectionOrder == null ? DEFAULT_ORDER : saved.sectionOrder,
                saved.deadlineCardOrder == null ? List.of() : saved.deadlineCardOrder);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("工作台偏好格式异常", e);
        }
    }

    private Preferences project(List<String> pins, Map<String, Boolean> flags, long version, boolean readable,
                                List<String> sections, List<String> cards) {
        if (!readable) {
            flags = new HashMap<>(flags);
            flags.keySet().removeIf(WorkbenchLayoutService::production);
            cards = cards.stream().filter(PUBLIC_CARDS::contains).toList();
        }
        return new Preferences(pins, flags, version, readable, sections, cards);
    }

    @TenantTransactional(readOnly = true)
    public Preferences load() {
        return current(session.currentUserId(), user.hasPermission("production.task.read"));
    }

    private Preferences current(String uid, boolean includeProduction) {
        var rows = db.query("""
            SELECT jsonb_build_object('pinnedEntries',pinned_entries,'visibleSections',visible_sections,'version',version)::text
            FROM sys_user_workbench_pref WHERE user_id=?::uuid
            """, (rs, i) -> decode(rs.getString(1), includeProduction), uid);
        return rows.isEmpty() ? new Preferences(WorkbenchEntries.defaults(user), Map.of(), 0, includeProduction, DEFAULT_ORDER, List.of()) : rows.getFirst();
    }

    private byte[] digest(Change request) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(json.writeValueAsBytes(request));
        } catch (NoSuchAlgorithmException | JsonProcessingException error) {
            throw new IllegalStateException("无法生成工作台偏好请求摘要", error);
        }
    }

    private ResponseStatusException conflict() {
        return new ResponseStatusException(HttpStatus.CONFLICT, "请求标识已使用或工作台偏好已更新，请重新加载");
    }

    private Optional<Preferences> receipt(String uid, UUID requestId, byte[] hash) {
        var rows = db.query("""
            SELECT request_digest,
                   jsonb_build_object('pinnedEntries',pinned_entries,'visibleSections',visible_sections,'version',version)::text
            FROM sys_user_workbench_pref_request WHERE user_id=?::uuid AND request_id=?
            """, (rs, i) -> {
                if (!MessageDigest.isEqual(hash, rs.getBytes(1))) throw conflict();
                // Never disclose pins that are no longer visible to the caller.
                return decode(rs.getString(2), user.hasPermission("production.task.read"));
            }, uid, requestId);
        return rows.stream().findFirst();
    }

    @TenantTransactional
    public Preferences save(Change body) {
        if (body.requestId == null || body.expectedVersion == null || body.expectedVersion < 0
                || body.expectedVersion == Long.MAX_VALUE) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "缺少有效的请求标识或偏好版本");
        }
        boolean reset = Boolean.TRUE.equals(body.reset);
        if (reset && (body.pinnedEntries != null || body.visibleSections != null
                || body.sectionOrder != null || body.deadlineCardOrder != null)) throw invalid();
        validateOrder(body);
        if (!reset) validateSections(body.visibleSections);
        var uid = session.currentUserId();
        var hash = digest(new Change(body.pinnedEntries,
            body.visibleSections == null ? null : new TreeMap<>(body.visibleSections), reset, body.expectedVersion, body.requestId,
            body.sectionOrder, body.deadlineCardOrder));
        var replay = receipt(uid, body.requestId, hash);
        if (replay.isPresent()) return replay.get();

        var pins = reset ? WorkbenchEntries.defaults(user) : body.pinnedEntries;
        Map<String, Boolean> flags = reset ? Map.of() : body.visibleSections;
        if (pins == null || pins.size() > 80 || new HashSet<>(pins).size() != pins.size()
                || pins.stream().anyMatch(key -> !WorkbenchEntries.allowed(key, user))) throw invalid();

        var stored = new HashMap<>(flags);
        boolean readable = user.hasPermission("production.task.read");
        boolean specified = flags.keySet().stream().anyMatch(WorkbenchLayoutService::production);
        if (!readable && (specified || (body.deadlineCardOrder != null
                && body.deadlineCardOrder.stream().anyMatch(WorkbenchLayoutService::production)))) throw invalid();
        var prior = body.expectedVersion == 0 || (reset && readable) ? null : current(uid, true);
        var order = reset || prior == null ? DEFAULT_ORDER : prior.sectionOrder;
        if (body.sectionOrder != null) order = body.sectionOrder;
        List<String> previous = prior == null ? List.of() : prior.deadlineCardOrder;
        List<String> cards;
        if (reset) {
            // A reset without production access restores the public cards first.
            cards = new ArrayList<>();
            if (previous.stream().anyMatch(WorkbenchLayoutService::production)) {
                cards.addAll(PUBLIC_CARDS);
                previous.stream().filter(WorkbenchLayoutService::production).forEach(cards::add);
            }
        } else {
            cards = mergeCards(previous, body.deadlineCardOrder);
        }
        // Omission may be a redacted layout from before a regrant. Explicit productionTask=true
        // without workshop keys means show all. A permitted reset also clears the hidden list.
        if (!specified && prior != null) {
            prior.visibleSections.forEach((key, value) -> {
                if (production(key)) stored.put(key, value);
            });
        }
        var entries = json.valueToTree(pins).toString();
        ObjectNode options = json.valueToTree(stored);
        if (!order.equals(DEFAULT_ORDER)) options.set("sectionOrder", json.valueToTree(order));
        if (!cards.isEmpty()) options.set("deadlineCardOrder", json.valueToTree(cards));
        var sections = options.toString();
        long version = body.expectedVersion + 1;
        // Reserve the key before changing preferences. A losing CAS rolls back the receipt too.
        if (db.update("""
            INSERT INTO sys_user_workbench_pref_request(user_id,request_id,request_digest,version,pinned_entries,visible_sections)
            VALUES (?::uuid,?,?,?,?::jsonb,?::jsonb) ON CONFLICT (user_id,request_id) DO NOTHING
            """, uid, body.requestId, hash, version, entries, sections) == 0) {
            return receipt(uid, body.requestId, hash).orElseThrow(this::conflict);
        }
        int inserted = body.expectedVersion == 0 ? db.update("""
            INSERT INTO sys_user_workbench_pref(user_id,pinned_entries,visible_sections,version)
            VALUES (?::uuid,?::jsonb,?::jsonb,1) ON CONFLICT (user_id) DO NOTHING
            """, uid, entries, sections) : 0;
        if (inserted == 0 && db.update("""
            UPDATE sys_user_workbench_pref SET pinned_entries=?::jsonb,visible_sections=?::jsonb,updated_at=now(),
                version=version+1 WHERE user_id=?::uuid AND version=?
            """, entries, sections, uid, body.expectedVersion) != 1) throw conflict();
        return project(pins, stored, version, readable, order, cards);
    }
}
