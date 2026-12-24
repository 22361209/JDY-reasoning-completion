package com.jdy.erp.production.application;

import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import com.jdy.erp.system.tenant.TenantJdbc;

/** New writes use the strategy. Never infer an exemption from an old display label. */
public enum ProductionIssuePolicy {
    ISSUE("实领"), COMMON("公用辅料");

    public final String label;
    ProductionIssuePolicy(String label) { this.label=label; }

    public static ProductionIssuePolicy resolve(String strategy, String method) {
        ProductionIssuePolicy value = method == null ? null : switch (method.strip()) {
            case "ISSUE", "实领", "按单领料" -> ISSUE;
            case "COMMON", "公用辅料" -> COMMON;
            default -> throw invalid();
        };
        if (strategy == null) return value == null ? ISSUE : value;
        if (!"ISSUE".equals(strategy) && !"COMMON".equals(strategy)) throw invalid();
        if (value != null && !value.name().equals(strategy)) throw invalid();
        return valueOf(strategy);
    }

    private static ResponseStatusException invalid() {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST,"请明确选择实领或公用辅料，领料方式须一致");
    }

    // Preserve ambiguous historical labels as a distinct comparison value.
    static String display(Object strategy,Object method) {
        try { return resolve((String)strategy,(String)method).label; }
        catch (ResponseStatusException ex) { return "历史领料方式待确认"; }
    }

    static final String NO_MAIN="BOM 无主料，请至少配置一行正用量实领材料";
    static final String UNKNOWN="历史领料方式不明确，请升版确认";
    static final String CHILD="公用辅料不能作为自制展开子件";

    // Resolve pinned and implicit edges once per reachable version, even when stock covers demand.
    static void requireTree(TenantJdbc db,Object id) {
        requireTree(db,new String[]{id.toString()},new String[0]);
    }

    // Every imported parent is checked separately. Stop at dynamic replacements,
    // but always follow pinned versions, even if their product is being upgraded.
    static void requireTree(TenantJdbc db,String[] roots,String[] replacements) {
        var problems=db.queryForList("""
            WITH RECURSIVE tree(id) AS (
                SELECT unnest(?::uuid[]) UNION
                SELECT c.id FROM tree t JOIN prod_bom_line l ON l.bom_id=t.id
                JOIN md_product p ON p.id=l.material_id
                JOIN prod_bom c ON c.product_id=p.id AND (c.id=l.child_bom_id OR
                  (l.child_bom_id IS NULL AND l.child_bom_version_no IS NULL AND l.child_bom_code_snapshot IS NULL
                   AND p.is_produce AND NOT (p.id=ANY(?::uuid[])) AND c.enabled AND c.is_current AND c.audit_status='AUDITED'))
                WHERE l.issue_strategy='ISSUE'
            )
            SELECT CASE
              WHEN NOT coalesce(bool_or(l.issue_strategy='ISSUE' AND coalesce(l.unit_qty,l.qty)>0),false) THEN 1
              WHEN bool_or(l.issue_strategy='COMMON' AND (p.is_produce OR l.child_bom_id IS NOT NULL
                OR l.child_bom_version_no IS NOT NULL OR l.child_bom_code_snapshot IS NOT NULL)) THEN 2
              WHEN bool_or(NOT ((l.issue_strategy='ISSUE' AND l.issue_method IN ('按单领料','实领','ISSUE'))
                OR (l.issue_strategy='COMMON' AND l.issue_method IN ('公用辅料','COMMON')))) THEN 3
              ELSE 0 END
            FROM tree t LEFT JOIN prod_bom_line l ON l.bom_id=t.id
            LEFT JOIN md_product p ON p.id=l.material_id GROUP BY t.id
            """,Integer.class,roots,replacements);
        for (int problem:problems) if (problem!=0)
            throw new ResponseStatusException(HttpStatus.CONFLICT,problem==1?NO_MAIN:problem==2?CHILD:UNKNOWN);
    }
}
