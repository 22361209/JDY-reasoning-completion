package com.bld.erp.production.application;

import java.util.*;
import org.springframework.http.HttpStatus;
import com.bld.erp.system.tenant.TenantContext;
import com.bld.erp.system.tenant.TenantJdbc;
import org.springframework.web.server.ResponseStatusException;

public final class BomIntegrity {
    private BomIntegrity() {}

    // Same statement snapshot as the header, ordered rows and stable UTC timestamp representation.
    public static final String REVISION = """
        encode(sha256(convert_to(jsonb_build_array(
            to_jsonb(b) - 'updated_at' - 'created_at', extract(epoch from b.updated_at),
            extract(epoch from b.created_at),
            (select jsonb_agg(CASE WHEN r.issue_strategy='ISSUE' AND r.issue_method IN ('实领','ISSUE')
                THEN to_jsonb(r)||jsonb_build_object('issue_method','按单领料')
                WHEN r.issue_strategy='COMMON' AND r.issue_method='COMMON'
                THEN to_jsonb(r)||jsonb_build_object('issue_method','公用辅料')
                ELSE to_jsonb(r) END order by r.line_no) from prod_bom_line r where r.bom_id=b.id)
        )::text,'UTF8')), 'hex')
        """;

    public static void requireExclusiveScope(TenantJdbc db) {
        TenantContext.requireTenant();
    }

    static void serialize(TenantJdbc db) {
        com.bld.erp.masterdata.application.FitmentWriteLock.acquire(db);
        // A switch can change implicit edges across many products. Serialize graph writers per schema.
        db.queryForList("select pg_advisory_xact_lock(hashtextextended(current_schema() || ':bom', 0))");
    }

    // Acquire before any document or product lock. Reference builders may run concurrently.
    public static void beginReference(TenantJdbc db) {
        com.bld.erp.masterdata.application.FitmentWriteLock.acquire(db);
        requireExclusiveScope(db);
        db.queryForList("select pg_advisory_xact_lock_shared(hashtextextended(current_schema() || ':bom', 0))");
    }

    static void lockParent(TenantJdbc db, String code) {
        db.queryForList("select id from md_product where code=? for update", code);
    }

    static void checkCurrentCode(TenantJdbc db, Map<String,Object> bom) {
        if (Boolean.TRUE.equals(db.queryForObject("""
            select exists(select 1 from prod_bom where code=? and product_id<>?::uuid and enabled and is_current)
            """, Boolean.class, bom.get("code"), bom.get("productId"))))
            throw new ResponseStatusException(HttpStatus.CONFLICT, "该 BOM 编码已由其他母件使用");
    }

    static void validate(TenantJdbc db, String candidate) {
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

        validateGraph(db, candidate, Map.of());
        ProductionIssuePolicy.requireTree(db,candidate);
    }

    record ImportEdge(String child, boolean expandable, int rowNo) {}

    static final class GraphError extends ResponseStatusException {
        final List<String> path;
        final List<Integer> sourceRows;
        final Set<Integer> rows;

        GraphError(ResponseStatusException cause, List<String> path, Set<Integer> rows, List<Integer> sourceRows) {
            super(HttpStatus.CONFLICT, cause.getReason(), cause);
            this.path = path;
            this.sourceRows = sourceRows;
            this.rows = rows;
        }
    }

    static void validateGraph(TenantJdbc db, String candidate, Map<String,List<ImportEdge>> replacements) {
        var current = new HashMap<String,String>();
        var edges = new HashMap<String,List<Edge>>();
        var products = new HashMap<String,String>();
        db.query("""
            select b.id, b.product_id, b.is_current and b.enabled and b.audit_status='AUDITED' as active,
                   l.material_id, l.child_bom_id, m.is_produce
            from prod_bom b left join prod_bom_line l on l.bom_id=b.id and l.issue_strategy='ISSUE'
            left join md_product m on m.id=l.material_id
            where b.id=?::uuid or b.audit_status='AUDITED'
            """, rs -> {
                String id = rs.getString(1), product = rs.getString(2);
                products.put(id, product);
                if (rs.getBoolean(3)) current.put(product, id);
                if (rs.getString(4) != null) {
                    edges.computeIfAbsent(id, k -> new ArrayList<>()).add(new Edge(rs.getString(4), rs.getString(5), rs.getBoolean(6), 0));
                }
            }, candidate);
        if (candidate != null) current.put(products.get(candidate), candidate);
        replacements.forEach((product, children) -> {
            String key = "draft:" + product;
            products.put(key, product);
            current.put(product, key);
            edges.put(key, children.stream().map(child -> new Edge(child.child(), null, child.expandable(), child.rowNo())).toList());
        });
        var active = new HashSet<>(current.values());
        // Recheck affected ancestors too: their total depth/size can increase on implicit switches.
        var parents = new HashMap<String,Set<String>>();
        edges.forEach((id, lines) -> lines.forEach(line -> {
            var child = line.target(current);
            if (child != null) parents.computeIfAbsent(child, k -> new HashSet<>()).add(id);
        }));
        var queue = new ArrayDeque<String>();
        var seen = new HashSet<String>();
        if (candidate != null) queue.add(candidate);
        replacements.keySet().forEach(key -> queue.add(current.get(key)));
        while (!queue.isEmpty()) {
            var id = queue.remove();
            if (!seen.add(id)) continue;
            if (active.contains(id)) {
                var path = new LinkedHashSet<String>();
                var trace = new ArrayList<Edge>();
                var importedPath = new ArrayList<Edge>();
                try {
                    visit(id, current, products, edges, path, new int[2], trace, importedPath);
                } catch (ResponseStatusException failure) {
                    if (candidate != null || failure instanceof GraphError) throw failure;
                    // A size/depth limit applies to the entire expansion, not the last row visited.
                    // A previously expanded imported branch can have unwound before an ancestor crosses 500.
                    var branch = trace.stream().anyMatch(edge -> edge.rowNo() > 0) || importedPath.isEmpty()
                        ? trace : importedPath;
                    var nodes = new ArrayList<String>();
                    nodes.add(products.get(id));
                    branch.forEach(edge -> nodes.add(edge.product()));
                    var sourceRows = branch.stream().map(Edge::rowNo).filter(row -> row > 0).toList();
                    throw new GraphError(failure, nodes, Set.of(), sourceRows);
                }
            }
            queue.addAll(parents.getOrDefault(id, Set.of()));
        }
    }

    private record Edge(String product, String explicit, boolean expandable, int rowNo) {
        String target(Map<String,String> current) { return explicit != null ? explicit : expandable ? current.get(product) : null; }
    }

    private static void visit(String id, Map<String,String> current, Map<String,String> products,
                              Map<String,List<Edge>> edges, Set<String> path, int[] count, List<Edge> trace,
                              List<Edge> importedPath) {
        var product = products.get(id);
        enter(product, path, count);
        for (var edge : edges.getOrDefault(id, List.of())) {
            trace.add(edge);
            if (edge.rowNo() > 0 && trace.size() > importedPath.size()) {
                importedPath.clear();
                importedPath.addAll(trace);
            }
            if (++count[1] > MAX_NODES) throw new ResponseStatusException(HttpStatus.CONFLICT, "BOM 超过500个节点");
            if (path.contains(edge.product())) {
                var nodes = new ArrayList<>(path);
                int start = nodes.indexOf(edge.product());
                var rows = new HashSet<Integer>();
                for (var step : trace.subList(start, trace.size())) {
                    if (step.rowNo() > 0) rows.add(step.rowNo());
                }
                nodes.add(edge.product());
                throw new GraphError(new ResponseStatusException(HttpStatus.CONFLICT, "BOM 存在循环引用"),
                    List.copyOf(nodes.subList(start,nodes.size())), rows, List.of());
            }
            var target = edge.target(current);
            if (target != null) visit(target, current, products, edges, path, count, trace, importedPath);
            trace.removeLast();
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
