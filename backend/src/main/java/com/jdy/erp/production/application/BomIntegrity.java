package com.jdy.erp.production.application;

import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.server.ResponseStatusException;

public final class BomIntegrity {
    private BomIntegrity() {}

    // Same statement snapshot as the header, ordered rows and stable UTC timestamp representation.
    public static final String REVISION = """
        encode(sha256(convert_to(jsonb_build_array(
            to_jsonb(b) - 'updated_at' - 'created_at', extract(epoch from b.updated_at),
            extract(epoch from b.created_at),
            (select jsonb_agg(to_jsonb(r) order by r.line_no) from prod_bom_line r where r.bom_id=b.id)
        )::text,'UTF8')), 'hex')
        """;

    public static void requireExclusiveScope(JdbcTemplate db) {
        if (!com.jdy.erp.system.tenant.TenantDataScopeService.hasExclusiveSchema(db)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "当前账套未独占业务空间，无法访问 BOM");
        }
    }

    static void serialize(JdbcTemplate db) {
        // A switch can change implicit edges across many products. Serialize graph writers per schema.
        db.queryForList("select pg_advisory_xact_lock(hashtextextended(current_schema() || ':bom', 0))");
    }

    // Acquire before any document or product lock. Reference builders may run concurrently.
    public static void beginReference(JdbcTemplate db) {
        requireExclusiveScope(db);
        db.queryForList("select pg_advisory_xact_lock_shared(hashtextextended(current_schema() || ':bom', 0))");
    }

    static void lockParent(JdbcTemplate db, String code) {
        db.queryForList("select id from md_product where code=? for update", code);
    }

    static void checkCurrentCode(JdbcTemplate db, Map<String,Object> bom) {
        if (Boolean.TRUE.equals(db.queryForObject("""
            select exists(select 1 from prod_bom where code=? and product_id<>?::uuid and enabled and is_current)
            """, Boolean.class, bom.get("code"), bom.get("productId"))))
            throw new ResponseStatusException(HttpStatus.CONFLICT, "该 BOM 编码已由其他母件使用");
    }

    static void validate(JdbcTemplate db, String candidate) {
        // Explicit references are pinned. Never silently move them to a same-code successor.
        var invalid = db.queryForList("""
            select l.line_no from prod_bom_line l left join prod_bom child on child.id=l.child_bom_id
             where l.bom_id=?::uuid and l.child_bom_id is not null
               and (child.id is null or child.product_id<>l.material_id or child.audit_status<>'AUDITED'
                    or not child.enabled or not child.is_current
                    or child.version_no is distinct from l.child_bom_version_no)
             order by l.line_no limit 1
            """, Integer.class, candidate);
        if (!invalid.isEmpty()) throw new ResponseStatusException(HttpStatus.CONFLICT,
            "第 " + invalid.getFirst() + " 行子件 BOM 版本失效，请重新选择");

        var current = new HashMap<String,String>();
        var edges = new HashMap<String,List<Edge>>();
        var products = new HashMap<String,String>();
        db.query("""
            select b.id, b.product_id, b.is_current and b.enabled and b.audit_status='AUDITED' as active,
                   l.material_id, l.child_bom_id, m.is_produce
            from prod_bom b left join prod_bom_line l on l.bom_id=b.id
            left join md_product m on m.id=l.material_id
            where b.id=?::uuid or b.audit_status='AUDITED'
            """, rs -> {
                String id = rs.getString(1), product = rs.getString(2);
                products.put(id, product);
                if (rs.getBoolean(3)) current.put(product, id);
                if (rs.getBoolean(6) || rs.getString(5) != null || product.equals(rs.getString(4))) {
                    edges.computeIfAbsent(id, k -> new ArrayList<>()).add(new Edge(rs.getString(4), rs.getString(5)));
                }
            }, candidate);
        current.put(products.get(candidate), candidate);
        // Recheck affected ancestors too: their total depth/size can increase on implicit switches.
        var parents = new HashMap<String,Set<String>>();
        edges.forEach((id, lines) -> lines.forEach(line -> {
            var child = line.target(current);
            if (child != null) parents.computeIfAbsent(child, k -> new HashSet<>()).add(id);
        }));
        var queue = new ArrayDeque<String>();
        var seen = new HashSet<String>();
        queue.add(candidate);
        while (!queue.isEmpty()) {
            var id = queue.remove();
            if (!seen.add(id)) continue;
            if (current.containsValue(id)) visit(id, current, products, edges, new HashSet<>(), new int[1]);
            queue.addAll(parents.getOrDefault(id, Set.of()));
        }
    }

    private record Edge(String product, String explicit) {
        String target(Map<String,String> current) { return explicit == null ? current.get(product) : explicit; }
    }

    private static void visit(String id, Map<String,String> current, Map<String,String> products,
                              Map<String,List<Edge>> edges, Set<String> path, int[] count) {
        var product = products.get(id);
        enter(product, path, count);
        for (var edge : edges.getOrDefault(id, List.of())) {
            if (path.contains(edge.product())) throw new ResponseStatusException(HttpStatus.CONFLICT, "BOM 存在循环引用");
            var target = edge.target(current);
            if (target != null) visit(target, current, products, edges, path, count);
        }
        path.remove(product);
    }

    static final int MAX_NODES = 500;

    static void enter(String product, Set<String> path, int[] count) {
        enter(product, path, count, 0);
    }

    static void enter(String product, Set<String> path, int[] count, int offset) {
        if (path.size() - offset >= 20 || ++count[0] > MAX_NODES)
            throw new ResponseStatusException(HttpStatus.CONFLICT, "BOM 超过20层或500个节点");
        if (!path.add(product)) throw new ResponseStatusException(HttpStatus.CONFLICT, "BOM 存在循环引用");
    }
}
